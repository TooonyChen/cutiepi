// The runtime that supervises background sessions. Timeouts, token budgets and
// the cap on live sessions are enforced here, by code. No agent decides
// whether another agent lives.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { type Bus, carriesPersonWords, type Endpoint, renderAnswer } from "./bus.ts";
import type { Ledger, Task, TaskOutcome } from "./ledger.ts";
import type { PeerOps, SendPeerMessage } from "./peer-tools.ts";
import {
	messageWhileWaiting,
	REOPENED_BY_REQUESTER_NOTICE,
	REOPENED_NOTICE,
	REPORT_REMINDER,
	TALK_REFUSAL_REASONS,
	type TalkResult,
	UNREAD_MESSAGES,
	UNREAD_PERSON_MESSAGE,
	UNREAD_REQUESTER_MESSAGE,
} from "./task-talk.ts";
import {
	DELEGATE_WITHOUT_TASK,
	notYourSubtask,
	parentEndedMeanwhile,
	STOP_REASON_CHARS,
	STOP_WITHOUT_SUBTASKS,
	SUBTASK_STARTING,
	stopNeedsPerson,
	stoppedByParent,
	stoppedWithParent,
	subtaskCapRefusal,
	subtaskDepthRefusal,
	subtasksRunning,
	UNREAD_SUBTASK_RESULT,
} from "./subtasks.ts";
import { discardTaskArtifacts, prepareTaskExports, snapshotTaskArtifacts } from "./task-artifacts.ts";
import { sessionEntryCount } from "./transcript.ts";

/** Tokens one model call spent, as the supervisor counts them. */
export interface Usage {
	input: number;
	output: number;
	cacheRead?: number;
	cacheWrite?: number;
}

export interface Limits {
	maxLiveSessions: number;
	taskTimeoutMs: number;
	askTimeoutMs: number;
	/** Input plus output tokens a single task may spend. */
	taskTokenBudget: number;
}

/** How a detached session ended. `refused`: it never started, for `reason`. */
export type DetachedOutcome =
	| { ended: "finished"; tokens: number }
	| { ended: "timed_out" | "over_budget"; tokens: number }
	| { ended: "failed"; error: string; tokens: number }
	| { ended: "refused"; reason: "live_sessions_full" | "shutting_down"; tokens: number };

export interface PeerSession {
	session: AgentSession;
	sendMessage: SendPeerMessage;
}

interface Worker {
	taskId: string;
	session: AgentSession;
	sendMessage: SendPeerMessage;
	timeout: ReturnType<typeof setTimeout>;
	unsubscribe: () => void;
	unregister: () => void;
	/** Set once the session has been reminded to call report. */
	nudged: boolean;
	disposed: boolean;
	/** Messages of the requester delivered to the session and not read by it yet. */
	unreadMessages: number;
	/** Results of the task's subtasks delivered to the session and not read by it yet. */
	unreadResults: number;
	/** True until the task prompt of a new task has entered the session: that first user message is the brief, not the person. */
	awaitingPrompt: boolean;
	/**
	 * Whether the session's latest input is the person's own words, which the runtime carried: a
	 * direct message from the person, a requester's message with the runtime's <person_message>,
	 * or an answer to its question that holds the person's words. Any other input after it (a
	 * peer message, a runtime notice) clears it. The rule of the front session's turn (M15).
	 */
	personWords: boolean;
	/**
	 * Tokens the task and its subtasks had spent before this opening, and the task alone. The
	 * budget applies to each opening, and a subtask's spending counts against its parent's.
	 */
	spentBefore: { tree: number; own: number };
	/** Settles once the session has been removed from the runtime. */
	retired: Promise<void>;
	markRetired: () => void;
}

interface PendingQuestion {
	taskId: string;
	settle(outcome: { answer: string } | { error: Error }): void;
}

/** How many tasks of earlier front sessions the tasks tool lists for the front session of now. */
const INHERITED_TASKS_SHOWN = 20;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Who writes to a task: the person from its view, or its requester with the message tool. */
type Writer = { by: "person"; text: string } | { by: "requester"; callerId: string; text: string; personMessage?: string | undefined };

export class Supervisor implements PeerOps {
	private readonly workers = new Map<string, Worker>();
	private readonly pending = new Map<string, PendingQuestion>();
	/** Sessions being created right now. They count against the cap before they exist. */
	private starting = 0;
	/**
	 * Subtasks being started or reopened right now, by parent task: their session is being created,
	 * so the ledger does not show them as running yet. The parent cannot report meanwhile.
	 */
	private readonly startingUnder = new Map<string, number>();
	private stopped = false;

	constructor(
		private readonly deps: {
			ledger: Ledger;
			bus: Bus;
			limits: Limits;
			resultsDir: string;
			/**
			 * Creates a background session. The supervisor never creates the front session.
			 * `resumeFile` continues the session of a task that is reopened. `place.subtask` is true
			 * for a subtask, whose session gets no tool that starts or writes to a task.
			 */
			spawn: (taskId: string, resumeFile?: string, place?: { subtask: boolean }) => Promise<PeerSession>;
			/** Every event of every background session, with the task it works on. */
			onSessionEvent?: (taskId: string, event: AgentSessionEvent) => void;
			/** The actual waiting question changed, independently of what is in the ledger. */
			onPendingQuestionChanged?: (taskId: string) => void;
			/**
			 * The reference data a new task starts with: the durable notes, and the person's latest
			 * message when it belongs with this delegation. Asked once per delegated task, never for a
			 * reopened one, whose session already has them.
			 */
			taskReference?: (callerId: string, origin: string | undefined) => { notes?: string; personMessage?: string };
			/**
			 * The person's latest message of the main conversation, when the caller is the front session
			 * and its current turn was started by that message. Attached to the caller's reply and
			 * message, so the background session gets the person's words and not a claim about them.
			 */
			personMessage?: (callerId: string) => string | undefined;
			/** Where the result of a reopened task goes when its requester is no longer live. */
			fallbackRequester?: () => string;
			log?: (line: string) => void;
		},
	) {
		mkdirSync(deps.resultsDir, { recursive: true });
	}

	/** Gives a session an inbox on the bus. Returns a function that removes it. */
	attach(peer: PeerSession): () => void {
		const endpoint: Endpoint = {
			deliver: (message, text, { wake }) => {
				switch (message.type) {
					case "task":
						peer.session.prompt(text, { expandPromptTemplates: false }).catch((error: unknown) => {
							void this.fail(message.taskId, `the session could not start the task: ${errorText(error)}`);
						});
						break;
					case "question":
						peer.sendMessage({ customType: "peer.question", content: text }, { deliverAs: "steer", triggerTurn: wake });
						break;
					case "result":
						// Without a wake the message is stored in the transcript and read on the next turn.
						peer.sendMessage(
							{ customType: "peer.result", content: text, ...("followup" in message && message.presentation ? { details: message.presentation } : {}) },
							{ deliverAs: "followUp", triggerTurn: wake },
						);
						break;
					case "message":
						// Read after the step running now, before the next model call; on an idle session it starts a turn.
						peer.sendMessage({ customType: "peer.message", content: text }, { deliverAs: "steer", triggerTurn: wake });
						break;
				}
			},
		};
		return this.deps.bus.register(peer.session.sessionId, endpoint);
	}

	/** Counts a subtask that is being started or reopened under `parentId`. Returns a function that ends the count, once. */
	private holdParent(parentId: string | undefined): () => void {
		if (!parentId) return () => {};
		this.startingUnder.set(parentId, (this.startingUnder.get(parentId) ?? 0) + 1);
		let held = true;
		return () => {
			if (!held) return;
			held = false;
			const left = (this.startingUnder.get(parentId) ?? 1) - 1;
			if (left > 0) this.startingUnder.set(parentId, left);
			else this.startingUnder.delete(parentId);
		};
	}

	private pendingFor(taskId: string): [string, PendingQuestion] | undefined {
		for (const entry of this.pending) if (entry[1].taskId === taskId) return entry;
		return undefined;
	}

	/** The same active question that the serialized answer/continue guard checks. */
	pendingQuestionId(taskId: string): string | undefined {
		return this.pendingFor(taskId)?.[0];
	}

	get liveSessions(): number {
		return this.workers.size;
	}

	/** Background sessions that run or are being created, task sessions and detached ones alike: what the cap counts. */
	private occupied(): number {
		return this.workers.size + this.starting + this.detached.size;
	}

	// ---------- sessions the runtime runs for itself ----------

	/** Detached sessions running now: follow-up checks. They have no task and count against the cap. */
	private readonly detached = new Set<AgentSession>();

	/** How many detached sessions run now. */
	get detachedSessions(): number {
		return this.detached.size;
	}

	/**
	 * Runs one session outside the ledger, for the runtime's own purposes: a follow-up check. It
	 * takes a place under the cap on live sessions like any background session, and has its own
	 * time limit and token budget; the session is stopped when it passes either. It has no
	 * requester and sends nothing on the bus: the caller reads what it handed in.
	 */
	async runDetached(spec: {
		label: string;
		/** `charge` counts tokens spent outside the session's own model calls (a web search's call) against its budget. */
		spawn: (charge: (usage: Usage) => void) => Promise<AgentSession>;
		prompt: string;
		timeoutMs: number;
		tokenBudget: number;
	}): Promise<DetachedOutcome> {
		if (this.stopped) return { ended: "refused", reason: "shutting_down", tokens: 0 };
		if (this.occupied() >= this.deps.limits.maxLiveSessions) return { ended: "refused", reason: "live_sessions_full", tokens: 0 };
		// The place is taken before the first await, as in delegate.
		this.starting++;
		/** Set once the session exists, so a charge during its creation can still stop it. */
		let current: AgentSession | undefined;
		let tokens = 0;
		let stoppedFor: "timed_out" | "over_budget" | undefined;
		const stop = (why: "timed_out" | "over_budget") => {
			if (stoppedFor) return;
			stoppedFor = why;
			this.deps.log?.(`${spec.label}: stopped, ${why === "timed_out" ? `it ran past ${Math.round(spec.timeoutMs / 1000)} seconds` : `it spent ${tokens} tokens, past its budget of ${spec.tokenBudget}`}`);
			current?.abort().catch(() => undefined);
		};
		const charge = (usage: Usage) => {
			tokens += usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) + usage.output;
			if (tokens > spec.tokenBudget) stop("over_budget");
		};
		let session: AgentSession;
		try {
			session = await spec.spawn(charge);
			current = session;
		} catch (error) {
			return { ended: "failed", error: `the session could not be created: ${errorText(error)}`, tokens: 0 };
		} finally {
			this.starting--;
		}
		if (this.stopped) {
			session.dispose();
			return { ended: "refused", reason: "shutting_down", tokens: 0 };
		}
		this.detached.add(session);
		const unsubscribe = session.subscribe((event) => {
			if (event.type !== "message_end" || event.message.role !== "assistant") return;
			charge(event.message.usage);
		});
		const timer = setTimeout(() => stop("timed_out"), spec.timeoutMs);
		this.stopDetached.set(session, () => session.abort().catch(() => undefined));
		try {
			await session.prompt(spec.prompt, { expandPromptTemplates: false });
			if (stoppedFor) return { ended: stoppedFor, tokens };
			if (this.stopped) return { ended: "refused", reason: "shutting_down", tokens };
			const last = session.messages[session.messages.length - 1];
			if (last?.role === "assistant" && last.stopReason === "error") return { ended: "failed", error: `the model request failed: ${last.errorMessage ?? "unknown error"}`, tokens };
			return { ended: "finished", tokens };
		} catch (error) {
			return stoppedFor ? { ended: stoppedFor, tokens } : { ended: "failed", error: errorText(error), tokens };
		} finally {
			clearTimeout(timer);
			unsubscribe();
			this.stopDetached.delete(session);
			this.detached.delete(session);
			session.dispose();
		}
	}

	/** How to stop each detached session at shutdown. */
	private readonly stopDetached = new Map<AgentSession, () => void>();

	// ---------- operations behind the peer tools ----------

	/**
	 * `origin` names the trigger that started the task, when it was not the caller's own idea.
	 * `toolCallId` is the delegate call that asked for it. A background session that delegates
	 * starts a subtask of its own task; a session that works on a subtask is refused.
	 */
	async delegate(callerId: string, brief: string, options: { origin?: string; toolCallId?: string } = {}): Promise<{ taskId: string }> {
		const { ledger, bus, limits } = this.deps;
		const { origin, toolCallId } = options;
		if (this.stopped) throw new Error("The assistant is shutting down. No new tasks can be started.");
		// One level, by construction: the session of a subtask is not offered delegate, and is refused here anyway.
		const own = this.ownTask(callerId);
		if (own === null) throw new Error(DELEGATE_WITHOUT_TASK);
		if (own?.parent) throw new Error(subtaskDepthRefusal(own.id, own.parent));
		if (!brief.trim()) throw new Error("The brief is empty.");
		const live = this.occupied();
		if (live >= limits.maxLiveSessions) {
			throw new Error(
				own ? subtaskCapRefusal(live) : `${live} background sessions are already running, which is the limit. Wait for one to finish, then delegate again.`,
			);
		}

		// Several delegate calls can arrive in one model turn and run concurrently,
		// so the slot is taken before the first await.
		this.starting++;
		// The parent cannot report while its subtask is being created: report would not see it yet.
		const release = this.holdParent(own?.id);
		try {
			const taskId = ledger.allocateTaskId();
			const resultPath = join(this.deps.resultsDir, `${taskId}.md`);
			let exportPath: string | undefined;
			try {
				exportPath = prepareTaskExports(this.deps.resultsDir, taskId);
			} catch (error) {
				// Downloads are optional. A text-only result still works with the standard result path.
				this.deps.log?.(`task ${taskId} export directory unavailable: ${errorText(error)}`);
			}
			const peer = await this.deps.spawn(taskId, undefined, { subtask: own !== undefined }).catch((error: unknown) => {
				throw new Error(`The background session could not be created: ${errorText(error)}`);
			});
			// The parent may have closed while the session was being created (cancelled, timed out, failed).
			// No subtask outlives its parent, so this one is never started.
			if (own && ledger.get(own.id)?.status !== "running") {
				peer.session.dispose();
				throw new Error(parentEndedMeanwhile(own.id));
			}
			const assignee = peer.session.sessionId;
			ledger.createTask({
				id: taskId,
				requester: callerId,
				assignee,
				brief,
				resultPath,
				...(peer.session.sessionFile ? { transcript: peer.session.sessionFile } : {}),
				...(origin ? { origin } : {}),
				...(own ? { parent: own.id, ...(toolCallId ? { callId: toolCallId } : {}) } : {}),
			});

			this.startWorker(taskId, peer, { tree: 0, own: 0 });
			const reference = this.deps.taskReference?.(callerId, origin) ?? {};
			// The person's words are attached only to what the front session sends; a subtask's prompt never carries them.
			if (own) delete reference.personMessage;
			bus.send({ type: "task", taskId, from: callerId, to: assignee, brief, resultPath, ...(exportPath ? { exportPath } : {}), ...reference });
			return { taskId };
		} finally {
			this.starting--;
			release();
		}
	}

	/**
	 * The task the caller works on: undefined when the caller is not a background session (the
	 * front session), null when it is one but works on no running task.
	 */
	private ownTask(callerId: string): Task | null | undefined {
		const { ledger } = this.deps;
		const running = ledger.runningTaskOf(callerId);
		if (running) return running;
		return ledger.list().some((task) => task.assignee === callerId) ? null : undefined;
	}

	/**
	 * The person's latest message, to attach to what the caller sends. Only ever for the front
	 * session: the runtime carries the person's words to the tasks it started, never further down.
	 */
	private personWordsFor(callerId: string): string | undefined {
		return this.ownTask(callerId) === undefined ? this.deps.personMessage?.(callerId) : undefined;
	}

	/** Puts a session to work on a task: its limits, its inbox, and what is watched of it. */
	private startWorker(taskId: string, peer: PeerSession, spentBefore: Worker["spentBefore"]): Worker {
		const { limits } = this.deps;
		let markRetired = () => {};
		const retired = new Promise<void>((resolve) => {
			markRetired = resolve;
		});
		const worker: Worker = {
			taskId,
			session: peer.session,
			sendMessage: peer.sendMessage,
			timeout: setTimeout(() => {
				void this.kill(taskId, `timed out after ${Math.round(limits.taskTimeoutMs / 1000)} seconds`);
			}, limits.taskTimeoutMs),
			unsubscribe: () => {},
			unregister: this.attach(peer),
			nudged: false,
			disposed: false,
			unreadMessages: 0,
			unreadResults: 0,
			awaitingPrompt: !this.deps.ledger.get(taskId)?.events?.some((event) => event.kind === "reopened"),
			personWords: false,
			spentBefore,
			retired,
			markRetired,
		};
		worker.unsubscribe = peer.session.subscribe((event) => {
			if (event.type === "message_end") this.notePersonWords(worker, event.message);
			if (event.type === "message_end" && event.message.role === "assistant") {
				this.recordSpend(worker, event.message.usage);
			} else if (event.type === "message_start" && event.message.role === "custom" && event.message.customType === "peer.message") {
				worker.unreadMessages = Math.max(0, worker.unreadMessages - 1);
			} else if (event.type === "message_start" && event.message.role === "custom" && event.message.customType === "peer.result") {
				worker.unreadResults = Math.max(0, worker.unreadResults - 1);
			} else if (event.type === "agent_settled") {
				this.onSettled(worker);
			}
			this.deps.onSessionEvent?.(taskId, event);
		});
		this.workers.set(taskId, worker);
		return worker;
	}

	/** Keeps track of whether a session's latest input is the person's own words. See `Worker.personWords`. */
	private notePersonWords(worker: Worker, message: Extract<AgentSessionEvent, { type: "message_end" }>["message"]): void {
		const text = (content: unknown) =>
			typeof content === "string"
				? content
				: Array.isArray(content)
					? content.map((block: { type?: string; text?: string }) => (block.type === "text" ? (block.text ?? "") : "")).join("\n")
					: "";
		if (message.role === "user") {
			// The first user message of a new task is its prompt, written by the runtime from the brief.
			if (worker.awaitingPrompt) {
				worker.awaitingPrompt = false;
				worker.personWords = false;
			} else worker.personWords = true;
		} else if (message.role === "custom") {
			worker.personWords = message.customType === "peer.message" && carriesPersonWords("message", text(message.content));
		} else if (message.role === "toolResult" && message.toolName === "ask" && !message.isError) {
			worker.personWords = carriesPersonWords("answer", text(message.content));
		}
	}

	/** Whether the task's session is running in this daemon right now. */
	isLive(taskId: string): boolean {
		return this.workers.has(taskId);
	}

	async ask(callerId: string, question: string, signal: AbortSignal | undefined, toolCallId?: string): Promise<string> {
		const { ledger, bus, limits } = this.deps;
		const task = ledger.runningTaskOf(callerId);
		if (!task) throw new Error("ask is only available while you are working on a delegated task.");

		const { id: questionId } = ledger.addQuestion(task.id, question, toolCallId);
		return new Promise<string>((resolve, reject) => {
			const settle: PendingQuestion["settle"] = (outcome) => {
				if (!this.pending.delete(questionId)) return;
				this.deps.onPendingQuestionChanged?.(task.id);
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				if ("answer" in outcome) resolve(outcome.answer);
				else reject(outcome.error);
			};
			const onAbort = () => settle({ error: new Error("The question was cancelled.") });
			const timer = setTimeout(() => {
				settle({
					error: new Error(
						`No answer arrived within ${Math.round(limits.askTimeoutMs / 1000)} seconds. Continue with your best judgment and state the assumption you made in your report.`,
					),
				});
			}, limits.askTimeoutMs);

			this.pending.set(questionId, { taskId: task.id, settle });
			this.deps.onPendingQuestionChanged?.(task.id);
			signal?.addEventListener("abort", onAbort, { once: true });

			const delivered = bus.send({
				type: "question",
				taskId: task.id,
				questionId,
				from: callerId,
				to: task.requester,
				text: question,
			});
			if (!delivered) {
				settle({
					error: new Error(
						"The session that gave you this task is no longer running, so nobody can answer. Continue with your best judgment and state the assumption you made in your report.",
					),
				});
			}
		});
	}

	reply(callerId: string, questionId: string, text: string): void {
		const found = this.deps.ledger.findQuestion(questionId);
		if (!found) throw new Error(`There is no question ${questionId}.`);
		if (found.task.requester !== callerId) throw new Error(`Question ${questionId} was not addressed to you.`);
		if (found.question.answeredBy === "person") {
			throw new Error(`Question ${questionId} was already answered by the person, directly in the task's view. It needs no answer from you.`);
		}
		const waiting = this.pending.get(questionId);
		if (!waiting) {
			throw new Error(
				`Question ${questionId} is no longer waiting for an answer. It was already answered, it timed out, or task ${found.task.id} has ended.`,
			);
		}
		const personMessage = this.personWordsFor(callerId);
		this.deps.ledger.answerQuestion(questionId, text, "requester", { withPersonMessage: Boolean(personMessage?.trim()) });
		waiting.settle({ answer: renderAnswer({ by: "requester", text, personMessage }) });
	}

	report(callerId: string, summary: string, status: "done" | "failed", files: readonly string[] = []): { taskId: string } {
		const task = this.deps.ledger.runningTaskOf(callerId);
		if (!task) throw new Error("report is only available while you are working on a delegated task.");
		// A subtask's result would reach a closed task, and the subtask would be stopped with it. The task waits for them.
		const running = this.deps.ledger.subtasksOf(task.id).filter((subtask) => subtask.status === "running");
		if (running.length > 0) throw new Error(subtasksRunning(running.map((subtask) => subtask.id)));
		// A subtask whose session is being created, or that a message is reopening, is not running in the ledger yet.
		if ((this.startingUnder.get(task.id) ?? 0) > 0) throw new Error(SUBTASK_STARTING);
		// A message of the person or the requester that is still queued would be read only after
		// the task is closed, and its answer would reach nobody. The session reads it first.
		const worker = this.workers.get(task.id);
		const person = (worker?.session.getSteeringMessages().length ?? 0) > 0;
		const requester = (worker?.unreadMessages ?? 0) > 0;
		if (person || requester) throw new Error(person && requester ? UNREAD_MESSAGES : person ? UNREAD_PERSON_MESSAGE : UNREAD_REQUESTER_MESSAGE);
		if ((worker?.unreadResults ?? 0) > 0) throw new Error(UNREAD_SUBTASK_RESULT);
		const staged = snapshotTaskArtifacts(this.deps.resultsDir, task.id, files, task.artifacts ?? []);
		const artifacts = staged.length ? { artifacts: staged } : {};
		try {
			if (!this.close(task.id, status === "done" ? { status, summary, ...artifacts } : { status, failure: "reported as failed by the session", summary, ...artifacts })) {
				throw new Error("The task was already closed.");
			}
		} catch (error) {
			// Disk failure leaves the task unchanged. If something after the commit (such as
			// a feed listener or the result notification) threw, these IDs are already live.
			const committed = new Set(this.deps.ledger.get(task.id)?.artifacts?.map(({ id }) => id));
			discardTaskArtifacts(this.deps.resultsDir, task.id, staged.filter(({ id }) => !committed.has(id)));
			throw error;
		}
		return { taskId: task.id };
	}

	// ---------- the person talks to a task ----------

	/**
	 * The person's own words to a task, from its view. A question the task is waiting on is
	 * answered with them; a task at work gets them as a user message that steers it; a task
	 * that has finished is reopened with them. The runtime's limits apply as always.
	 */
	talk(taskId: string, text: string, expectedQuestionId?: string | null): Promise<TalkResult> {
		// A message to a subtask may reopen it: its parent does not report until the message is handled.
		const release = this.holdParent(this.deps.ledger.get(taskId)?.parent);
		return this.inTurn(taskId, () => this.talkInTurn(taskId, { by: "person", text }, expectedQuestionId)).finally(release);
	}

	/**
	 * The requester writes to a task it gave, with the message tool. A task at work gets it as a
	 * peer message that steers it; a task that has finished is reopened with it. A task that waits
	 * on a question is refused: that needs reply. It shares the person's queue, so a task is never
	 * reopened twice, whoever writes.
	 */
	async message(callerId: string, taskId: string, text: string): Promise<{ outcome: "steered" | "reopened" }> {
		if (!text.trim()) throw new Error("The message is empty.");
		// Taken now, while the turn the caller writes in is the one that decides it.
		const personMessage = this.personWordsFor(callerId);
		// Held from this call on, before the first await: a report in the same model turn runs at once.
		const release = this.holdParent(this.deps.ledger.get(taskId)?.parent);
		const result = await this.inTurn(taskId, () => this.talkInTurn(taskId, { by: "requester", callerId, text, personMessage })).finally(release);
		if ("refused" in result) {
			if (result.refused === "unknown_task") throw new Error(`There is no task ${taskId}.`);
			throw new Error(`Task ${taskId} did not get the message. ${TALK_REFUSAL_REASONS[result.refused]}${result.detail ? ` (${result.detail})` : ""}`);
		}
		if (result.outcome === "answered") throw new Error(`Task ${taskId} took the message as an answer.`);
		return { outcome: result.outcome };
	}

	/** Whether the caller may write to the task: it is the task's requester, or stands in for one that is gone. */
	private mayWrite(callerId: string, task: Task): boolean {
		if (task.requester === callerId) return true;
		// A subtask belongs to its parent task: nobody stands in for it.
		if (task.parent) return false;
		return !this.deps.bus.has(task.requester) && this.deps.fallbackRequester?.() === callerId;
	}

	/** Runs `work` once every earlier message to the task has been handled. */
	private inTurn<T>(taskId: string, work: () => Promise<T>): Promise<T> {
		// Messages to one task are handled one after the other. A second message that arrives
		// while the first reopens the task finds it running, so a task is never reopened twice.
		const previous = this.talking.get(taskId) ?? Promise.resolve();
		const turn = previous.then(work);
		const settled = turn.then(
			() => undefined,
			() => undefined,
		);
		this.talking.set(taskId, settled);
		void settled.then(() => {
			if (this.talking.get(taskId) === settled) this.talking.delete(taskId);
		});
		return turn;
	}

	/** Messages to each task that are being handled, chained in the order they came. */
	private readonly talking = new Map<string, Promise<void>>();

	/** Handles one message to a task, in its turn. Throws when the requester may not write to it. */
	private async talkInTurn(taskId: string, writer: Writer, expectedQuestionId?: string | null): Promise<TalkResult> {
		const { ledger } = this.deps;
		if (this.stopped) return { refused: "shutting_down" };
		if (!ledger.get(taskId)) return { refused: "unknown_task" };
		const task = ledger.get(taskId) as Task;
		if (writer.by === "requester" && !this.mayWrite(writer.callerId, task)) {
			throw new Error(`Task ${taskId} was not delegated by you, so you cannot write to it.`);
		}

		const question = task.status === "running" ? this.pendingFor(taskId) : undefined;
		// A task-view answer belongs to the exact question the person saw, not to the
		// next one another device, the requester or a timeout let the task ask.
		// null is a task-view draft written without a question; undefined keeps the
		// ordinary message semantics for legacy clients and non-task-page channels.
		if (expectedQuestionId !== undefined && (question?.[0] ?? null) !== expectedQuestionId) return { refused: "question_changed" };
		if (task.status === "running") {
			if (question) {
				const [questionId, waiting] = question;
				if (writer.by === "requester") throw new Error(messageWhileWaiting(taskId, questionId));
				ledger.answerQuestion(questionId, writer.text, "person");
				waiting.settle({ answer: renderAnswer({ by: "person", text: writer.text }) });
				return { outcome: "answered", questionId };
			}
			const worker = this.workers.get(taskId);
			if (!worker || worker.disposed) return { refused: "task_not_live" };
			// New words restart the work, so the session may be reminded to report once more.
			worker.nudged = false;
			if (!this.deliver(worker, task, writer)) return { refused: "task_not_live" };
			return { outcome: "steered" };
		}

		// A session that has just closed its task is removed from the runtime in a moment. Two
		// sessions must never write to one file, so the reopening waits until it is gone.
		const closing = this.workers.get(taskId)?.retired ?? this.retiring.get(taskId);
		if (closing) {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const gone = await Promise.race([closing.then(() => true), new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), 10_000)))]);
			clearTimeout(timer);
			if (!gone) return { refused: "task_busy" };
		}
		return this.reopen(taskId, writer);
	}

	/**
	 * Puts a message into the task's session: the person's as a user message, the requester's as a
	 * peer message. Either is queued as a steering message while the session works, and starts a
	 * turn while it is idle. Returns false when the session is not on the bus.
	 */
	private deliver(worker: Worker, task: Task, writer: Writer, onError?: (error: unknown) => void): boolean {
		if (writer.by === "person") {
			worker.session.prompt(writer.text, { expandPromptTemplates: false, streamingBehavior: "steer" }).catch((error: unknown) => {
				if (onError) onError(error);
				else this.deps.log?.(`task ${task.id}: the person's message could not be delivered: ${errorText(error)}`);
			});
			return true;
		}
		worker.unreadMessages++;
		const sent = this.deps.bus.send({
			type: "message",
			taskId: task.id,
			from: writer.callerId,
			to: task.assignee,
			text: writer.text,
			...(writer.personMessage ? { personMessage: writer.personMessage } : {}),
		});
		if (!sent) worker.unreadMessages--;
		return sent;
	}

	/** Sessions being removed from the runtime right now, by task. */
	private readonly retiring = new Map<string, Promise<void>>();

	private reopen(taskId: string, writer: Writer): Promise<TalkResult> {
		const { ledger, bus, limits } = this.deps;
		const task = ledger.get(taskId) as Task;
		if (this.stopped) return Promise.resolve({ refused: "shutting_down" });
		if (!task.transcript || !existsSync(task.transcript)) return Promise.resolve({ refused: "transcript_missing" });
		// A subtask runs only while its parent task runs, so nothing is left running when a parent ends.
		if (task.parent && ledger.get(task.parent)?.status !== "running") return Promise.resolve({ refused: "parent_not_running" });
		if (this.occupied() >= limits.maxLiveSessions) return Promise.resolve({ refused: "live_sessions_full" });

		// The slot is taken before the first await, as in delegate.
		this.starting++;
		return (async (): Promise<TalkResult> => {
			let peer: PeerSession;
			try {
				peer = await this.deps.spawn(taskId, task.transcript, { subtask: task.parent !== undefined });
			} catch (error) {
				return { refused: "reopen_failed", detail: errorText(error) };
			}
			if (peer.session.sessionId !== task.assignee || this.stopped) {
				peer.session.dispose();
				return { refused: this.stopped ? "shutting_down" : "reopen_failed" };
			}
			// The parent may have closed while the session was being created: a subtask does not run without it.
			if (task.parent && ledger.get(task.parent)?.status !== "running") {
				peer.session.dispose();
				return { refused: "parent_not_running" };
			}
			// The result goes where it went before, unless that session is gone, as a front session is after a rotation.
			// A subtask's result always goes to its parent task.
			const fallback = this.deps.fallbackRequester?.();
			const requester = !task.parent && !bus.has(task.requester) && fallback ? fallback : undefined;
			ledger.reopen(taskId, { anchor: peer.session.sessionManager.getEntryCount(), by: writer.by, ...(requester ? { requester } : {}) });
			const worker = this.startWorker(taskId, peer, { tree: ledger.treeTokens(taskId), own: task.tokens.input + task.tokens.output });
			// The notice is written to the idle session without starting a turn, so it comes before the message.
			const notice = writer.by === "person" ? REOPENED_NOTICE : REOPENED_BY_REQUESTER_NOTICE;
			worker.sendMessage({ customType: "runtime.notice", content: notice }, { deliverAs: "steer", triggerTurn: false });
			const failed = (error: unknown) => void this.fail(taskId, `the reopened session could not start: ${errorText(error)}`);
			if (!this.deliver(worker, ledger.get(taskId) as Task, writer, failed)) failed(new Error("its session is not on the bus"));
			return { outcome: "reopened" };
		})().finally(() => {
			this.starting--;
		});
	}

	// ---------- a rotation of the front session ----------

	/**
	 * Gives every running task of `from` to `to`, in the ledger, so that what it sends from now on
	 * reaches `to`. Used when the front session is replaced. Returns the tasks moved, each with the
	 * questions it is waiting on; their ask timeouts keep running as before.
	 */
	handOver(from: string, to: string): Array<{ task: Task; waitingOn: string[] }> {
		const { ledger } = this.deps;
		const moved: Array<{ task: Task; waitingOn: string[] }> = [];
		for (const task of ledger.list()) {
			if (task.status !== "running" || task.requester !== from) continue;
			if (!ledger.handOver(task.id, to, this.anchorOf(task))) continue;
			const waitingOn = [...this.pending.entries()].filter(([, waiting]) => waiting.taskId === task.id).map(([questionId]) => questionId);
			moved.push({ task, waitingOn });
		}
		return moved;
	}

	/**
	 * Sends a question that is still waiting to its task's requester again, as the same question.
	 * The new front session gets the open questions the old one was asked this way. Returns false
	 * when the question no longer waits or the requester is not live.
	 */
	resendQuestion(questionId: string, wake: boolean): boolean {
		const found = this.deps.ledger.findQuestion(questionId);
		if (!found || !this.pending.has(questionId)) return false;
		const { task, question } = found;
		return this.deps.bus.send({ type: "question", taskId: task.id, questionId, from: task.assignee, to: task.requester, text: question.text }, { wake });
	}

	describeTasks(callerId: string): string {
		const { ledger, bus } = this.deps;
		const own = ledger.requestedBy(callerId);
		// The front session of now can write to tasks of the front sessions before it (see mayWrite),
		// so it sees the latest of those too. Otherwise it could not follow up on work from before a rotation.
		const inherited =
			this.deps.fallbackRequester?.() === callerId
				? ledger
						.list()
						.filter((task) => task.requester !== callerId && !task.parent && !bus.has(task.requester))
						.slice(-INHERITED_TASKS_SHOWN)
				: [];
		const tasks = [...inherited, ...own];
		if (tasks.length === 0) return "You have not delegated any tasks.";
		return tasks
			.map((task) => {
				const outcome = task.status === "failed" ? ` Failure: ${task.failure ?? "unknown"}.` : "";
				const summary = task.summary ? ` Summary: ${task.summary.slice(0, 300)}` : "";
				const progress = task.status === "running" && task.progress ? ` Progress (${task.progress.at}): ${task.progress.text}` : "";
				return `${task.id} [${task.status}] ${task.brief.slice(0, 120).replace(/\s+/g, " ")}${outcome}${progress}${summary}`;
			})
			.join("\n");
	}

	progress(callerId: string, note: string): string {
		const task = this.deps.ledger.runningTaskOf(callerId);
		if (!task) throw new Error("progress is only available while you are working on a delegated task.");
		if (!note.trim()) throw new Error("The progress note is empty.");
		// Stored in the ledger only. No peer message: it wakes nobody.
		return this.deps.ledger.setProgress(task.id, note) as string;
	}

	/**
	 * A parent stops one of its running subtasks, which only the person can decide: the runtime
	 * carries it out only while the parent's latest input is the person's own words, which the
	 * runtime carried (see `Worker.personWords`). No agent decides whether another lives; the
	 * person does, and the parent carries it out. The subtask is cancelled as the person's cancel
	 * would; its result is recorded for the parent without waking it.
	 */
	async stopSubtask(callerId: string, taskId: string, reason: string): Promise<{ taskId: string }> {
		const own = this.ownTask(callerId);
		if (!own || own.parent) throw new Error(STOP_WITHOUT_SUBTASKS);
		const task = this.deps.ledger.get(taskId);
		if (!task || task.parent !== own.id) throw new Error(notYourSubtask(taskId, own.id));
		if (task.status !== "running") throw new Error(`Subtask ${taskId} is not running any more, so there is nothing to stop.`);
		if (!this.workers.get(own.id)?.personWords) throw new Error(stopNeedsPerson(taskId));
		const line = reason.replace(/\s+/g, " ").trim() || "no reason given";
		const short = line.length > STOP_REASON_CHARS ? `${line.slice(0, STOP_REASON_CHARS - 3)}...` : line;
		await this.fail(taskId, stoppedByParent(own.id, short), { stoppedByParent: true });
		return { taskId };
	}

	// ---------- supervision ----------

	/** Ends a running task from the outside and stops its session. Returns false if it was not running. */
	async kill(taskId: string, reason: string): Promise<boolean> {
		return this.fail(taskId, `killed: ${reason}`);
	}

	/**
	 * Stops every background session, for shutdown. Their tasks stay "running" in the
	 * ledger, so the next start closes them the same way it would after a crash.
	 */
	async stop(): Promise<void> {
		this.stopped = true;
		for (const question of [...this.pending.values()]) {
			question.settle({ error: new Error("The assistant is shutting down.") });
		}
		for (const stop of this.stopDetached.values()) stop();
		await Promise.all([...this.workers.values()].map((worker) => this.retire(worker, true)));
	}

	/** How many entries the task's session file holds now, for placing an event among them. */
	private anchorOf(task: Task): number {
		const worker = this.workers.get(task.id);
		return worker && !worker.disposed ? worker.session.sessionManager.getEntryCount() : sessionEntryCount(task.transcript);
	}

	private async fail(taskId: string, failure: string, options: { stoppedByParent?: true } = {}): Promise<boolean> {
		const closed = this.close(taskId, { status: "failed", failure, ...options }, options.stoppedByParent ? { wake: false } : {});
		const worker = this.workers.get(taskId);
		if (worker) await this.retire(worker, true);
		return closed;
	}

	/**
	 * Records the outcome and tells the requester. The first outcome wins. The task's running
	 * subtasks are stopped with it, so no subtask outlives its parent. `notify: false` tells nobody:
	 * a subtask stopped with its parent, whose session is going away.
	 */
	private close(
		taskId: string,
		outcome: TaskOutcome,
		{ notify = true, wake = true }: { notify?: boolean; wake?: boolean } = {},
	): boolean {
		const { ledger, bus } = this.deps;
		const open = ledger.get(taskId);
		if (!open || !ledger.finish(taskId, outcome, this.anchorOf(open))) return false;
		const task = ledger.get(taskId) as Task;
		// The person or its requester reopened it and is waiting for this result, so it is no longer scheduled work.
		const reopened = task.events?.some((event) => event.kind === "reopened") ?? false;

		const worker = this.workers.get(taskId);
		if (worker) clearTimeout(worker.timeout);
		for (const question of [...this.pending.values()]) {
			if (question.taskId === taskId) question.settle({ error: new Error("The task has ended.") });
		}
		for (const subtask of ledger.subtasksOf(taskId)) {
			if (subtask.status !== "running") continue;
			this.close(subtask.id, { status: "failed", failure: stoppedWithParent(taskId, outcome) }, { notify: false });
			const running = this.workers.get(subtask.id);
			if (running) void this.retire(running, true);
		}

		const summary =
			outcome.status === "done"
				? outcome.summary
				: [`The task failed: ${outcome.failure}.`, outcome.summary].filter(Boolean).join("\n\n");
		// The result path in the ledger always points at something readable.
		if (!existsSync(task.resultPath)) {
			mkdirSync(dirname(task.resultPath), { recursive: true });
			writeFileSync(task.resultPath, `${summary}\n`);
		}
		if (!notify) return true;
		// A subtask's result wakes its parent's session: new input, so it may be reminded to report once more.
		// A subtask the parent stopped itself is recorded without a wake: the parent knows, and need not read it before it reports.
		const parent = task.parent && wake ? this.workers.get(task.parent) : undefined;
		if (parent) {
			parent.nudged = false;
			parent.unreadResults++;
		}
		const sent = bus.send(
			{
				type: "result",
				taskId,
				from: task.assignee,
				to: task.requester,
				status: outcome.status,
				summary,
				resultPath: task.resultPath,
				...(task.origin && !reopened ? { trigger: task.origin } : {}),
			},
			{ wake },
		);
		if (parent && !sent) parent.unreadResults--;
		return true;
	}

	/**
	 * Leaves a record in the session of a subtask's parent task, without starting a turn: what the
	 * person said to the subtask directly (built by the bus module). Returns false when the task is
	 * no subtask or its parent's session is not running.
	 */
	recordForParent(taskId: string, text: string): boolean {
		const parentId = this.deps.ledger.get(taskId)?.parent;
		const parent = parentId ? this.workers.get(parentId) : undefined;
		if (!parent || parent.disposed) return false;
		// Stored at once when the session is idle, after its turn when it works. Never starts a turn.
		parent.sendMessage({ customType: "runtime.notice", content: text }, { deliverAs: "followUp", triggerTurn: false });
		return true;
	}

	/**
	 * Counts tokens a task spent outside its session's own model calls (a web search's call to
	 * the endpoint) against the task's budget, as if the session had spent them.
	 */
	chargeTask(taskId: string, usage: Usage): void {
		const worker = this.workers.get(taskId);
		if (worker) this.recordSpend(worker, usage);
	}

	private recordSpend(worker: Worker, usage: Usage): void {
		// A provider with prompt caching reports only the uncached part as input. What the
		// model read from or wrote to the cache was still processed, so it counts.
		const input = usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		const task = this.deps.ledger.addTokens(worker.taskId, { input, output: usage.output });
		this.checkBudget(worker);
		// A subtask spends from its parent's budget as it goes.
		const parent = task.parent ? this.workers.get(task.parent) : undefined;
		if (parent) this.checkBudget(parent);
	}

	/** Stops a task, and with it its subtasks, once it and they together spent more than the budget in this opening. */
	private checkBudget(worker: Worker): void {
		const { ledger, limits } = this.deps;
		const task = ledger.get(worker.taskId);
		if (!task || task.status !== "running" || worker.disposed) return;
		// Each opening of a task has the whole budget: a reopening is a new request, of the person or of the requester.
		const spent = ledger.treeTokens(task.id) - worker.spentBefore.tree;
		if (spent <= limits.taskTokenBudget) return;
		const bySubtasks = spent - (task.tokens.input + task.tokens.output - worker.spentBefore.own);
		void this.kill(worker.taskId, `token budget of ${limits.taskTokenBudget} exceeded (${spent} spent${bySubtasks > 0 ? `, ${bySubtasks} of it by its subtasks` : ""})`);
	}

	/** The session has stopped working. Either its task is closed, or it forgot to report. */
	private onSettled(worker: Worker): void {
		const task = this.deps.ledger.get(worker.taskId);
		if (!task || task.status !== "running") {
			void this.retire(worker, false);
			return;
		}

		const last = worker.session.messages[worker.session.messages.length - 1];
		if (last?.role === "assistant" && last.stopReason === "error") {
			void this.fail(worker.taskId, `the model request failed: ${last.errorMessage ?? "unknown error"}`);
			return;
		}
		// A task whose subtasks run is waiting for their results, which wake it. Its time limit keeps running.
		if (this.deps.ledger.subtasksOf(worker.taskId).some((subtask) => subtask.status === "running")) return;
		if (!worker.nudged) {
			worker.nudged = true;
			// Sent after the settled callback has returned, not from inside it. A runtime notice and
			// not a user message, so that it can never be taken for the person's own words.
			setTimeout(() => {
				if (worker.disposed) return;
				try {
					worker.sendMessage({ customType: "runtime.notice", content: REPORT_REMINDER }, { deliverAs: "followUp", triggerTurn: true });
				} catch (error) {
					void this.fail(worker.taskId, `the session could not be reminded to report: ${errorText(error)}`);
				}
			}, 0);
			return;
		}
		this.close(worker.taskId, {
			status: "failed",
			failure: "the session ended without calling report",
			summary: worker.session.getLastAssistantText() ?? "",
		});
		void this.retire(worker, false);
	}

	/** Removes a background session from the runtime. Its transcript stays on disk. */
	private async retire(worker: Worker, abort: boolean): Promise<void> {
		if (worker.disposed) return worker.retired;
		worker.disposed = true;
		clearTimeout(worker.timeout);
		if (this.workers.get(worker.taskId) === worker) this.workers.delete(worker.taskId);
		this.retiring.set(worker.taskId, worker.retired);
		worker.unsubscribe();
		worker.unregister();
		// This can be reached from inside one of the session's own event callbacks.
		// Let that callback return before the session is torn down.
		await new Promise((resolve) => setTimeout(resolve, 0));
		if (abort) {
			try {
				await worker.session.abort();
			} catch {
				// The session is being thrown away. A failed abort changes nothing.
			}
		}
		worker.session.dispose();
		if (this.retiring.get(worker.taskId) === worker.retired) this.retiring.delete(worker.taskId);
		worker.markRetired();
	}
}
