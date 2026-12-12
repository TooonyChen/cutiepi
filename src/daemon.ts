// The long-running process: one front session bound to one user channel,
// the background sessions it delegates to, and the memory that outlives both.

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { Bus } from "./bus.ts";
import type { ClientMessage, ServerMessage, TaskView, UserChannel } from "./channel.ts";
import { type Config, dataPaths } from "./config.ts";
import { FRONT_SYSTEM_PROMPT, FRONT_TOOLS } from "./front-prompt.ts";
import { type Handoff, HandoffStore, writeHandoff } from "./handoff.ts";
import { Ledger } from "./ledger.ts";
import { createZgIndex, type HistoryIndex } from "./history-index.ts";
import { createMemoryTools } from "./memory-tools.ts";
import { createModel } from "./model.ts";
import { Notes } from "./notes.ts";
import { createPeerTools, PEER_PROTOCOL_NOTE } from "./peer-tools.ts";
import { requestLogExtension } from "./request-log.ts";
import { buildFrontPrompt, rotationReason } from "./rotation.ts";
import { createSession, type SessionFactoryDeps } from "./session-factory.ts";
import { loadState, saveState } from "./state.ts";
import { Supervisor } from "./supervisor.ts";
import { loadTranscript, recentTurns } from "./transcript.ts";
import { ensureChannelToken, startWsChannel } from "./ws-channel.ts";

export interface Daemon {
	readonly port: number;
	/** These change when the front session is rotated. */
	readonly frontSessionId: string;
	readonly frontSessionFile: string | undefined;
	readonly ledger: Ledger;
	readonly supervisor: Supervisor;
	readonly notes: Notes;
	readonly handoffs: HandoffStore;
	readonly index: HistoryIndex;
	/**
	 * Replaces the front session with a fresh one now, regardless of the rotation policy.
	 * Returns the handoff that was written, or undefined when rotating was not possible.
	 */
	rotate(reason: string): Promise<Handoff | undefined>;
	stop(): Promise<void>;
}

/** The session currently bound to the user channel. That binding is its only special property. */
interface Front {
	session: AgentSession;
	startedAt: Date;
	/** User messages this session has received. */
	userTurns: number;
	detachFromBus: () => void;
	unbindFromChannel: () => void;
}

/** After a failed rotation, wait this long before trying again. */
const ROTATION_RETRY_MS = 10 * 60 * 1000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function taskViews(ledger: Ledger): TaskView[] {
	return ledger.list().map((task) => ({
		id: task.id,
		status: task.status,
		brief: task.brief,
		...(task.failure ? { failure: task.failure } : {}),
		tokens: task.tokens.input + task.tokens.output,
	}));
}

export async function startDaemon(config: Config, log: (line: string) => void = () => {}): Promise<Daemon> {
	const paths = dataPaths(config.dataDir);
	mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
	mkdirSync(paths.piAgentDir, { recursive: true });

	const model = await createModel(config.model, paths.piAgentDir);
	const factoryDeps: SessionFactoryDeps = { model, piAgentDir: paths.piAgentDir, sessionsDir: paths.sessionsDir };
	const requestLog = (label: string) =>
		config.logRequests ? [requestLogExtension(join(paths.logsDir, "requests.jsonl"), label)] : [];

	const ledger = new Ledger(paths.ledgerFile);
	const notes = new Notes(paths.notesDir);
	const handoffs = new HandoffStore(paths.handoffsDir);
	const index = createZgIndex({ dir: paths.searchDir, sessionsDir: paths.sessionsDir, handoffs, embedding: config.searchModel });
	/** Indexing embeds new text, which takes seconds. It runs in the background and replies do not wait for it. */
	const refreshIndex = () => {
		index.refresh().catch((error: unknown) => log(`search index not updated: ${error instanceof Error ? error.message : String(error)}`));
	};
	// Recall needs an index only once there is a handoff to recall from.
	if (handoffs.list().length > 0) refreshIndex();
	const bus = new Bus();
	const supervisor: Supervisor = new Supervisor({
		ledger,
		bus,
		limits: config.limits,
		resultsDir: paths.resultsDir,
		// Background sessions keep Pi's default coding prompt and tools, and get the same peer tools.
		spawn: async (taskId) => {
			const peer = createPeerTools(supervisor);
			const session = await createSession(factoryDeps, {
				cwd: config.workspaceDir,
				appendSystemPrompt: PEER_PROTOCOL_NOTE,
				contextFiles: true,
				extensions: [peer.extension, ...requestLog(taskId)],
			});
			return { session, sendMessage: peer.sendMessage };
		},
	});

	let lastActivityAt = new Date();
	let channel: UserChannel | undefined;

	/**
	 * Creates a front session. It starts with the durable notes, the handoff of the session
	 * it replaces, and that session's last few raw turns. `resumeFile` continues an existing
	 * transcript instead of starting an empty one.
	 */
	async function createFront(resumeFile: string | undefined, previousFile: string | undefined): Promise<Front> {
		const previous = previousFile && existsSync(previousFile) ? loadTranscript(previousFile) : undefined;
		const latest = previous ? handoffs.forSession(previous.sessionId) : undefined;
		const systemPrompt = buildFrontPrompt({
			base: FRONT_SYSTEM_PROMPT,
			notes: notes.read(),
			handoffs: handoffs.list(),
			latest,
			recent: previous && latest ? recentTurns(previous, config.rotation.recentTurns) : [],
		});

		const peer = createPeerTools(supervisor);
		const session = await createSession(factoryDeps, {
			cwd: paths.frontCwd,
			systemPrompt,
			tools: FRONT_TOOLS,
			contextFiles: false,
			// We rotate the front session ourselves, so Pi must not summarise it behind our back.
			compaction: false,
			...(resumeFile ? { resumeFile } : {}),
			extensions: [
				peer.extension,
				createMemoryTools({ notes, index, sessionsDir: paths.sessionsDir, seededFromSession: latest?.session, log }),
				...requestLog("front"),
			],
		});

		const resumed = session.sessionFile && existsSync(session.sessionFile) ? loadTranscript(session.sessionFile) : undefined;
		return {
			session,
			startedAt: resumed?.startedAt ? new Date(resumed.startedAt) : new Date(),
			userTurns: resumed?.messages.filter((m) => m.role === "user").length ?? 0,
			detachFromBus: supervisor.attach({ session, sendMessage: peer.sendMessage }),
			unbindFromChannel: () => {},
		};
	}

	/** Forwards what the front session says to the user channel. Nothing else writes to it. */
	function bindToChannel(target: Front, to: UserChannel): void {
		target.unbindFromChannel = target.session.subscribe((event) => {
			if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
				to.send({ type: "assistant_delta", text: event.assistantMessageEvent.delta });
				return;
			}
			if (event.type === "agent_settled") lastActivityAt = new Date();
			if (event.type !== "message_end" || event.message.role !== "assistant") return;
			lastActivityAt = new Date();
			const message = event.message;
			if (message.stopReason === "error") {
				to.send({ type: "error", message: message.errorMessage ?? "the model request failed" });
				return;
			}
			const text = message.content
				.filter((block) => block.type === "text")
				.map((block) => block.text)
				.join("");
			if (text) to.send({ type: "assistant_message", text });
		});
	}

	const state = loadState(paths.stateFile);
	let front = await createFront(state.frontSessionFile, state.previousFrontSessionFile);
	const persistFront = (previousFile: string | undefined) => {
		saveState(paths.stateFile, {
			...(front.session.sessionFile ? { frontSessionFile: front.session.sessionFile } : {}),
			...(previousFile ? { previousFrontSessionFile: previousFile } : {}),
		});
	};
	persistFront(state.previousFrontSessionFile);

	// Background sessions do not survive a restart. Close what was running, and let the
	// front session find out on its next turn instead of waking it for each one.
	for (const task of ledger.list()) {
		if (task.status !== "running") continue;
		const failure = "the daemon restarted while the task was running";
		ledger.finish(task.id, { status: "failed", failure });
		bus.send(
			{
				type: "result",
				taskId: task.id,
				from: task.assignee,
				to: task.requester,
				status: "failed",
				summary: `The task failed: ${failure}.`,
				resultPath: task.resultPath,
			},
			{ wake: false },
		);
	}

	// ---------- the user channel ----------

	/** User messages that arrived while the front session was being replaced. */
	const held: string[] = [];
	let rotating = false;

	const sendToFront = (text: string, respond: (message: ServerMessage) => void) => {
		lastActivityAt = new Date();
		front.userTurns++;
		// A message that arrives while the session is replying is queued behind the
		// current turn. Templates and slash commands are a Pi CLI feature, not ours.
		front.session.prompt(text, { expandPromptTemplates: false, streamingBehavior: "steer" }).catch((error: unknown) => {
			respond({ type: "error", message: errorText(error) });
		});
	};

	// `rotate` is declared further down. It is only called once a client message arrives.
	const onClientMessage = (message: ClientMessage, respond: (message: ServerMessage) => void) => {
		switch (message.type) {
			case "user_message":
				if (rotating) held.push(message.text);
				else sendToFront(message.text, respond);
				break;
			case "list_tasks":
				respond({ type: "tasks", tasks: taskViews(ledger) });
				break;
			case "cancel_task":
				supervisor.kill(message.taskId, "cancelled by the user").then(
					(killed) => respond({ type: "notice", text: killed ? `Task ${message.taskId} stopped.` : `Task ${message.taskId} is not running.` }),
					(error: unknown) => respond({ type: "error", message: errorText(error) }),
				);
				break;
			case "new_session":
				rotate("requested by the user").then(
					(handoff) =>
						respond({
							type: "notice",
							text: handoff
								? `Started a new session. The last one is saved as: ${handoff.title}`
								: "No new session: this one is busy, has running tasks, or has nothing to save yet.",
						}),
					(error: unknown) => respond({ type: "error", message: `Could not start a new session: ${errorText(error)}` }),
				);
				break;
		}
	};

	const userChannel = startWsChannel(
		{ host: config.host, port: config.port, token: ensureChannelToken(paths.channelTokenFile) },
		{ greeting: () => ({ type: "ready", sessionId: front.session.sessionId }), onClientMessage },
	);
	channel = userChannel;
	bindToChannel(front, userChannel);

	// ---------- context rotation ----------

	/** One model call with no tools and no transcript, used to write handoffs. */
	async function complete(systemPrompt: string, userText: string): Promise<string> {
		const session = await createSession(factoryDeps, {
			cwd: paths.frontCwd,
			systemPrompt,
			tools: [],
			contextFiles: false,
			persist: false,
			extensions: requestLog("handoff"),
		});
		try {
			await session.prompt(userText, { expandPromptTemplates: false });
			const last = session.messages[session.messages.length - 1];
			if (last?.role === "assistant" && last.stopReason === "error") {
				throw new Error(last.errorMessage ?? "the model request failed");
			}
			return session.getLastAssistantText() ?? "";
		} finally {
			session.dispose();
		}
	}

	const runningFrontTasks = () =>
		ledger.requestedBy(front.session.sessionId).filter((task) => task.status === "running").length;

	async function rotate(reason: string): Promise<Handoff | undefined> {
		// Results of running tasks are addressed to this session, and a turn in flight
		// belongs to an exchange with the user. Neither may be cut off.
		if (rotating || front.session.isStreaming || runningFrontTasks() > 0) return undefined;
		const old = front;
		const oldFile = old.session.sessionFile;
		if (!oldFile || !existsSync(oldFile)) return undefined;

		rotating = true;
		try {
			// Always from the raw transcript of this period, never from an earlier handoff.
			const handoff = await writeHandoff(loadTranscript(oldFile), complete);
			if (!handoff) return undefined;
			handoffs.save(handoff);
			refreshIndex();

			const next = await createFront(undefined, oldFile);
			old.unbindFromChannel();
			old.detachFromBus();
			front = next;
			bindToChannel(front, userChannel);
			persistFront(oldFile);
			old.session.dispose();
			log(`front session rotated (${reason}): ${old.session.sessionId} -> ${next.session.sessionId}`);
			return handoff;
		} finally {
			rotating = false;
			// Whichever session is the front now gets what the user said in the meantime.
			for (const text of held.splice(0)) sendToFront(text, (message) => channel?.send(message));
		}
	}

	let nextAutomaticAttempt = 0;
	const rotationTimer =
		config.rotation.checkIntervalMs > 0
			? setInterval(() => {
					if (rotating || Date.now() < nextAutomaticAttempt) return;
					const reason = rotationReason(config.rotation, {
						now: new Date(),
						contextTokens: front.session.getContextUsage()?.tokens ?? null,
						frontBusy: front.session.isStreaming,
						runningTasks: runningFrontTasks(),
						lastActivityAt,
						sessionStartedAt: front.startedAt,
						userTurns: front.userTurns,
					});
					if (!reason) return;
					rotate(reason).catch((error: unknown) => {
						// The old session stays in place. Do not hammer a failing model.
						nextAutomaticAttempt = Date.now() + ROTATION_RETRY_MS;
						log(`rotation failed (${reason}): ${errorText(error)}`);
					});
				}, config.rotation.checkIntervalMs)
			: undefined;

	return {
		port: userChannel.port,
		get frontSessionId() {
			return front.session.sessionId;
		},
		get frontSessionFile() {
			return front.session.sessionFile;
		},
		ledger,
		supervisor,
		notes,
		handoffs,
		index,
		rotate,
		async stop() {
			if (rotationTimer) clearInterval(rotationTimer);
			await index.idle();
			front.unbindFromChannel();
			await userChannel.stop();
			front.detachFromBus();
			await supervisor.stop();
			await front.session.abort();
			front.session.dispose();
		},
	};
}
