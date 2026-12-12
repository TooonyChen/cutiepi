// The long-running process: one front session bound to one user channel,
// plus the background sessions it delegates to.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { Bus } from "./bus.ts";
import type { ClientMessage, ServerMessage, TaskView, UserChannel } from "./channel.ts";
import { type Config, dataPaths } from "./config.ts";
import { FRONT_SYSTEM_PROMPT, FRONT_TOOLS } from "./front-prompt.ts";
import { Ledger } from "./ledger.ts";
import { createModel } from "./model.ts";
import { createPeerTools, PEER_PROTOCOL_NOTE } from "./peer-tools.ts";
import { requestLogExtension } from "./request-log.ts";
import { createSession, type SessionFactoryDeps } from "./session-factory.ts";
import { loadState, saveState } from "./state.ts";
import { Supervisor } from "./supervisor.ts";
import { ensureChannelToken, startWsChannel } from "./ws-channel.ts";

export interface Daemon {
	readonly port: number;
	readonly frontSessionId: string;
	readonly frontSessionFile: string | undefined;
	readonly ledger: Ledger;
	readonly supervisor: Supervisor;
	stop(): Promise<void>;
}

/** Forwards what the front session says to the user channel. Nothing else writes to it. */
function bindFrontToChannel(front: AgentSession, channel: UserChannel): () => void {
	return front.subscribe((event) => {
		if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
			channel.send({ type: "assistant_delta", text: event.assistantMessageEvent.delta });
			return;
		}
		if (event.type !== "message_end" || event.message.role !== "assistant") return;
		const message = event.message;
		if (message.stopReason === "error") {
			channel.send({ type: "error", message: message.errorMessage ?? "the model request failed" });
			return;
		}
		const text = message.content
			.filter((block) => block.type === "text")
			.map((block) => block.text)
			.join("");
		if (text) channel.send({ type: "assistant_message", text });
	});
}

function taskViews(ledger: Ledger): TaskView[] {
	return ledger.list().map((task) => ({
		id: task.id,
		status: task.status,
		brief: task.brief,
		...(task.failure ? { failure: task.failure } : {}),
		tokens: task.tokens.input + task.tokens.output,
	}));
}

export async function startDaemon(config: Config): Promise<Daemon> {
	const paths = dataPaths(config.dataDir);
	mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
	mkdirSync(paths.piAgentDir, { recursive: true });

	const model = await createModel(config.model, paths.piAgentDir);
	const factoryDeps: SessionFactoryDeps = { model, piAgentDir: paths.piAgentDir, sessionsDir: paths.sessionsDir };
	const requestLog = (label: string) =>
		config.logRequests ? [requestLogExtension(join(paths.logsDir, "requests.jsonl"), label)] : [];

	const ledger = new Ledger(paths.ledgerFile);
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

	const state = loadState(paths.stateFile);
	const frontPeer = createPeerTools(supervisor);
	const front = await createSession(factoryDeps, {
		cwd: paths.frontCwd,
		systemPrompt: FRONT_SYSTEM_PROMPT,
		tools: FRONT_TOOLS,
		contextFiles: false,
		...(state.frontSessionFile ? { resumeFile: state.frontSessionFile } : {}),
		extensions: [frontPeer.extension, ...requestLog("front")],
	});
	if (front.sessionFile) saveState(paths.stateFile, { frontSessionFile: front.sessionFile });
	const detachFront = supervisor.attach({ session: front, sendMessage: frontPeer.sendMessage });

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

	const onClientMessage = (message: ClientMessage, respond: (message: ServerMessage) => void) => {
		switch (message.type) {
			case "user_message":
				// A message that arrives while the session is replying is queued behind the
				// current turn. Templates and slash commands are a Pi CLI feature, not ours.
				front.prompt(message.text, { expandPromptTemplates: false, streamingBehavior: "steer" }).catch((error: unknown) => {
					respond({ type: "error", message: error instanceof Error ? error.message : String(error) });
				});
				break;
			case "list_tasks":
				respond({ type: "tasks", tasks: taskViews(ledger) });
				break;
			case "cancel_task":
				supervisor.kill(message.taskId, "cancelled by the user").then(
					(killed) => respond({ type: "notice", text: killed ? `Task ${message.taskId} stopped.` : `Task ${message.taskId} is not running.` }),
					(error: unknown) => respond({ type: "error", message: error instanceof Error ? error.message : String(error) }),
				);
				break;
		}
	};

	const channel = startWsChannel(
		{ host: config.host, port: config.port, token: ensureChannelToken(paths.channelTokenFile) },
		{ greeting: () => ({ type: "ready", sessionId: front.sessionId }), onClientMessage },
	);
	const unbind = bindFrontToChannel(front, channel);

	return {
		port: channel.port,
		frontSessionId: front.sessionId,
		frontSessionFile: front.sessionFile,
		ledger,
		supervisor,
		async stop() {
			unbind();
			await channel.stop();
			detachFront();
			await supervisor.stop();
			await front.abort();
			front.dispose();
		},
	};
}
