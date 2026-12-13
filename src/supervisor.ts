// The runtime that supervises background sessions. Timeouts, token budgets and
// the cap on live sessions are enforced here, by code. No agent decides
// whether another agent lives.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { Bus, Endpoint } from "./bus.ts";
import type { Ledger, Task } from "./ledger.ts";
import type { PeerOps, SendPeerMessage } from "./peer-tools.ts";
import { REOPENED_NOTICE, REPORT_REMINDER, type TalkResult, UNREAD_PERSON_MESSAGE } from "./task-talk.ts";
import { sessionEntryCount } from "./transcript.ts";

export interface Limits {
	maxLiveSessions: number;
	taskTimeoutMs: number;
	askTimeoutMs: number;
	/** Input plus output tokens a single task may spend. */
	taskTokenBudget: number;
}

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
	/** Tokens the task had spent before this opening. The budget applies to each opening. */
	spentBefore: number;
	/** Settles once the session has been removed from the runtime. */
	retired: Promise<void>;
	markRetired: () => void;
}

interface PendingQuestion {
	taskId: string;
	settle(outcome: { answer: string } | { error: Error }): void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Supervisor implements PeerOps {
	private readonly workers = new Map<string, Worker>();
	private readonly pending = new Map<string, PendingQuestion>();
	/** Sessions being created right now. They count against the cap before they exist. */
	private starting = 0;
	private stopped = false;

	constructor(
		private readonly deps: {
			ledger: Ledger;
			bus: Bus;
			limits: Limits;
			resultsDir: string;
			/**
			 * Creates a background session. The supervisor never creates the front session.
			 * `resumeFile` continues the session of a task that is reopened.
			 */
			spawn: (taskId: string, resumeFile?: string) => Promise<PeerSession>;
			/** Every event of every background session, with the task it works on. */
			onSessionEvent?: (taskId: string, event: AgentSessionEvent) => void;
			/**
			 * The reference data a new task starts with: the durable notes, and the person's latest
			 * message when it belongs with this delegation. Asked once per delegated task, never for a
			 * reopened one, whose session already has them.
			 */
			taskReference?: (callerId: string, origin: string | undefined) => { notes?: string; personMessage?: string };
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
						peer.sendMessage({ customType: "peer.result", content: text }, { deliverAs: "followUp", triggerTurn: wake });
						break;
				}
			},
		};
		return this.deps.bus.register(peer.session.sessionId, endpoint);
	}

	get liveSessions(): number {
		return this.workers.size;
	}

	// ---------- operations behind the peer tools ----------

	/** `origin` names the trigger that started the task, when it was not the caller's own idea. */
	async delegate(callerId: string, brief: string, origin?: string): Promise<{ taskId: string }> {
		const { ledger, bus, limits } = this.deps;
		if (this.stopped) throw new Error("The assistant is shutting down. No new tasks can be started.");
		if (!brief.trim()) throw new Error("The brief is empty.");
		const live = this.workers.size + this.starting;
		if (live >= limits.maxLiveSessions) {
			throw new Error(
				`${live} background sessions are already running, which is the limit. Wait for one to finish, then delegate again.`,
			);
		}

		// Several delegate calls can arrive in one model turn and run concurrently,
		// so the slot is taken before the first await.
		this.starting++;
		try {
			const taskId = ledger.allocateTaskId();
			const resultPath = join(this.deps.resultsDir, `${taskId}.md`);
			const peer = await this.deps.spawn(taskId).catch((error: unknown) => {
				throw new Error(`The background session could not be created: ${errorText(error)}`);
			});
			const assignee = peer.session.sessionId;
			ledger.createTask({
				id: taskId,
				requester: callerId,
				assignee,
				brief,
				resultPath,
				...(peer.session.sessionFile ? { transcript: peer.session.sessionFile } : {}),
				...(origin ? { origin } : {}),
			});

			this.startWorker(taskId, peer, 0);
			const reference = this.deps.taskReference?.(callerId, origin) ?? {};
			bus.send({ type: "task", taskId, from: callerId, to: assignee, brief, resultPath, ...reference });
			return { taskId };
		} finally {
			this.starting--;
		}
	}

	/** Puts a session to work on a task: its limits, its inbox, and what is watched of it. */
	private startWorker(taskId: string, peer: PeerSession, spentBefore: number): Worker {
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
			spentBefore,
			retired,
			markRetired,
		};
		worker.unsubscribe = peer.session.subscribe((event) => {
			if (event.type === "message_end" && event.message.role === "assistant") {
				this.recordSpend(worker, event.message.usage);
			} else if (event.type === "agent_settled") {
				this.onSettled(worker);
			}
			this.deps.onSessionEvent?.(taskId, event);
		});
		this.workers.set(taskId, worker);
		return worker;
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
		this.deps.ledger.answerQuestion(questionId, text, "requester");
		waiting.settle({ answer: text });
	}

	report(callerId: string, summary: string, status: "done" | "failed"): { taskId: string } {
		const task = this.deps.ledger.runningTaskOf(callerId);
		if (!task) throw new Error("report is only available while you are working on a delegated task.");
		// A message of the person that is still queued would be read only after the task is
		// closed, and its answer would reach nobody. The session reads it first.
		if (this.workers.get(task.id)?.session.getSteeringMessages().length) throw new Error(UNREAD_PERSON_MESSAGE);
		this.close(task.id, status === "done" ? { status, summary } : { status, failure: "reported as failed by the session", summary });
		return { taskId: task.id };
	}

	// ---------- the person talks to a task ----------

	/**
	 * The person's own words to a task, from its view. A question the task is waiting on is
	 * answered with them; a task at work gets them as a user message that steers it; a task
	 * that has finished is reopened with them. The runtime's limits apply as always.
	 */
	talk(taskId: string, text: string): Promise<TalkResult> {
		// Messages to one task are handled one after the other. A second message that arrives
		// while the first reopens the task finds it running, so a task is never reopened twice.
		const previous = this.talking.get(taskId) ?? Promise.resolve();
		const turn = previous.then(() => this.talkInTurn(taskId, text));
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

	private async talkInTurn(taskId: string, text: string): Promise<TalkResult> {
		const { ledger } = this.deps;
		if (this.stopped) return { refused: "shutting_down" };
		if (!ledger.get(taskId)) return { refused: "unknown_task" };
		const task = ledger.get(taskId) as Task;

		if (task.status === "running") {
			const question = [...this.pending.entries()].find(([, waiting]) => waiting.taskId === taskId);
			if (question) {
				const [questionId, waiting] = question;
				ledger.answerQuestion(questionId, text, "person");
				waiting.settle({ answer: text });
				return { outcome: "answered", questionId };
			}
			const worker = this.workers.get(taskId);
			if (!worker || worker.disposed) return { refused: "task_not_live" };
			// The person's words restart the work, so the session may be reminded to report once more.
			worker.nudged = false;
			// Queued as a steering message while the session works, the start of a turn while it is idle.
			worker.session.prompt(text, { expandPromptTemplates: false, streamingBehavior: "steer" }).catch((error: unknown) => {
				this.deps.log?.(`task ${taskId}: the person's message could not be delivered: ${errorText(error)}`);
			});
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
		return this.reopen(taskId, text);
	}

	/** Sessions being removed from the runtime right now, by task. */
	private readonly retiring = new Map<string, Promise<void>>();

	private reopen(taskId: string, text: string): Promise<TalkResult> {
		const { ledger, bus, limits } = this.deps;
		const task = ledger.get(taskId) as Task;
		if (this.stopped) return Promise.resolve({ refused: "shutting_down" });
		if (!task.transcript || !existsSync(task.transcript)) return Promise.resolve({ refused: "transcript_missing" });
		if (this.workers.size + this.starting >= limits.maxLiveSessions) return Promise.resolve({ refused: "live_sessions_full" });

		// The slot is taken before the first await, as in delegate.
		this.starting++;
		return (async (): Promise<TalkResult> => {
			let peer: PeerSession;
			try {
				peer = await this.deps.spawn(taskId, task.transcript);
			} catch (error) {
				return { refused: "reopen_failed", detail: errorText(error) };
			}
			if (peer.session.sessionId !== task.assignee || this.stopped) {
				peer.session.dispose();
				return { refused: this.stopped ? "shutting_down" : "reopen_failed" };
			}
			// The result goes where it went before, unless that session is gone, as a front session is after a rotation.
			const fallback = this.deps.fallbackRequester?.();
			const requester = !bus.has(task.requester) && fallback ? fallback : undefined;
			ledger.reopen(taskId, { anchor: peer.session.sessionManager.getEntryCount(), ...(requester ? { requester } : {}) });
			const worker = this.startWorker(taskId, peer, task.tokens.input + task.tokens.output);
			// The notice is written to the idle session without starting a turn, so it comes before the person's message.
			worker.sendMessage({ customType: "runtime.notice", content: REOPENED_NOTICE }, { deliverAs: "steer", triggerTurn: false });
			worker.session.prompt(text, { expandPromptTemplates: false, streamingBehavior: "steer" }).catch((error: unknown) => {
				void this.fail(taskId, `the reopened session could not start: ${errorText(error)}`);
			});
			return { outcome: "reopened" };
		})().finally(() => {
			this.starting--;
		});
	}

	describeTasks(callerId: string): string {
		const tasks = this.deps.ledger.requestedBy(callerId);
		if (tasks.length === 0) return "You have not delegated any tasks.";
		return tasks
			.map((task) => {
				const outcome = task.status === "failed" ? ` Failure: ${task.failure ?? "unknown"}.` : "";
				const summary = task.summary ? ` Summary: ${task.summary.slice(0, 300)}` : "";
				return `${task.id} [${task.status}] ${task.brief.slice(0, 120).replace(/\s+/g, " ")}${outcome}${summary}`;
			})
			.join("\n");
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
		await Promise.all([...this.workers.values()].map((worker) => this.retire(worker, true)));
	}

	/** How many entries the task's session file holds now, for placing an event among them. */
	private anchorOf(task: Task): number {
		const worker = this.workers.get(task.id);
		return worker && !worker.disposed ? worker.session.sessionManager.getEntryCount() : sessionEntryCount(task.transcript);
	}

	private async fail(taskId: string, failure: string): Promise<boolean> {
		const closed = this.close(taskId, { status: "failed", failure });
		const worker = this.workers.get(taskId);
		if (worker) await this.retire(worker, true);
		return closed;
	}

	/** Records the outcome and tells the requester. The first outcome wins. */
	private close(
		taskId: string,
		outcome: { status: "done"; summary: string } | { status: "failed"; failure: string; summary?: string },
	): boolean {
		const { ledger, bus } = this.deps;
		const open = ledger.get(taskId);
		if (!open || !ledger.finish(taskId, outcome, this.anchorOf(open))) return false;
		const task = ledger.get(taskId) as Task;
		// The person reopened it and is waiting for this result, so it is no longer scheduled work.
		const reopened = task.events?.some((event) => event.kind === "reopened") ?? false;

		const worker = this.workers.get(taskId);
		if (worker) clearTimeout(worker.timeout);
		for (const question of [...this.pending.values()]) {
			if (question.taskId === taskId) question.settle({ error: new Error("The task has ended.") });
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
		bus.send({
			type: "result",
			taskId,
			from: task.assignee,
			to: task.requester,
			status: outcome.status,
			summary,
			resultPath: task.resultPath,
			...(task.origin && !reopened ? { trigger: task.origin } : {}),
		});
		return true;
	}

	private recordSpend(worker: Worker, usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): void {
		// A provider with prompt caching reports only the uncached part as input. What the
		// model read from or wrote to the cache was still processed, so it counts.
		const input = usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		const task = this.deps.ledger.addTokens(worker.taskId, { input, output: usage.output });
		// Each opening of a task has the whole budget: a reopening is the person's own new request.
		const spent = task.tokens.input + task.tokens.output - worker.spentBefore;
		if (task.status === "running" && spent > this.deps.limits.taskTokenBudget) {
			void this.kill(worker.taskId, `token budget of ${this.deps.limits.taskTokenBudget} exceeded (${spent} spent)`);
		}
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
