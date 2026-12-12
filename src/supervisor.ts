// The runtime that supervises background sessions. Timeouts, token budgets and
// the cap on live sessions are enforced here, by code. No agent decides
// whether another agent lives.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { Bus, Endpoint } from "./bus.ts";
import type { Ledger, Task } from "./ledger.ts";
import type { PeerOps, SendPeerMessage } from "./peer-tools.ts";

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
	timeout: ReturnType<typeof setTimeout>;
	unsubscribe: () => void;
	unregister: () => void;
	/** Set once the session has been reminded to call report. */
	nudged: boolean;
	disposed: boolean;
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
			/** Creates a background session. The supervisor never creates the front session. */
			spawn: (taskId: string) => Promise<PeerSession>;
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

			const worker: Worker = {
				taskId,
				session: peer.session,
				timeout: setTimeout(() => {
					void this.kill(taskId, `timed out after ${Math.round(limits.taskTimeoutMs / 1000)} seconds`);
				}, limits.taskTimeoutMs),
				unsubscribe: () => {},
				unregister: this.attach(peer),
				nudged: false,
				disposed: false,
			};
			worker.unsubscribe = peer.session.subscribe((event) => {
				if (event.type === "message_end" && event.message.role === "assistant") {
					this.recordSpend(worker, event.message.usage);
				} else if (event.type === "agent_settled") {
					this.onSettled(worker);
				}
			});
			this.workers.set(taskId, worker);

			bus.send({ type: "task", taskId, from: callerId, to: assignee, brief, resultPath });
			return { taskId };
		} finally {
			this.starting--;
		}
	}

	async ask(callerId: string, question: string, signal: AbortSignal | undefined): Promise<string> {
		const { ledger, bus, limits } = this.deps;
		const task = ledger.runningTaskOf(callerId);
		if (!task) throw new Error("ask is only available while you are working on a delegated task.");

		const { id: questionId } = ledger.addQuestion(task.id, question);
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
		const waiting = this.pending.get(questionId);
		if (!waiting) {
			throw new Error(
				`Question ${questionId} is no longer waiting for an answer. It was already answered, it timed out, or task ${found.task.id} has ended.`,
			);
		}
		this.deps.ledger.answerQuestion(questionId, text);
		waiting.settle({ answer: text });
	}

	report(callerId: string, summary: string, status: "done" | "failed"): { taskId: string } {
		const task = this.deps.ledger.runningTaskOf(callerId);
		if (!task) throw new Error("report is only available while you are working on a delegated task.");
		this.close(task.id, status === "done" ? { status, summary } : { status, failure: "reported as failed by the session", summary });
		return { taskId: task.id };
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
		if (!ledger.finish(taskId, outcome)) return false;
		const task = ledger.get(taskId) as Task;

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
			...(task.origin ? { trigger: task.origin } : {}),
		});
		return true;
	}

	private recordSpend(worker: Worker, usage: { input: number; output: number; cacheRead?: number; cacheWrite?: number }): void {
		// A provider with prompt caching reports only the uncached part as input. What the
		// model read from or wrote to the cache was still processed, so it counts.
		const input = usage.input + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		const task = this.deps.ledger.addTokens(worker.taskId, { input, output: usage.output });
		const spent = task.tokens.input + task.tokens.output;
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
			// Prompt after the settled callback has returned, not from inside it.
			setTimeout(() => {
				if (worker.disposed) return;
				worker.session
					.prompt("You stopped without calling the report tool. Nobody has seen your work. Call report now with a short summary.", {
						expandPromptTemplates: false,
					})
					.catch((error: unknown) => {
						void this.fail(worker.taskId, `the session could not be reminded to report: ${errorText(error)}`);
					});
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
		if (worker.disposed) return;
		worker.disposed = true;
		clearTimeout(worker.timeout);
		this.workers.delete(worker.taskId);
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
	}
}
