// When the reviews of finished tasks run (M22), decided by the runtime. A top-level task that
// ended done and did enough to learn from (review-signals.ts) is put in a short queue; a subtask
// is never reviewed on its own, its parent's review looks at the whole tree. One review runs at
// a time, never while the person is in an exchange with the front session (the follow-up
// runner's rule), at most so many a day, and one that finds no place under the cap on live
// sessions waits for the next look instead of being lost. No Pi imports here.

import { personTalking } from "./followup-runner.ts";
import { localDay } from "./followups.ts";
import type { Task } from "./ledger.ts";
import type { ReviewReason, ReviewSignals } from "./review-signals.ts";
import type { Review, ReviewedSkill, ReviewStore, ReviewTrace } from "./reviews.ts";

export interface ReviewLimits {
	/** Reviews per local day. 0 turns reviews off. */
	dailyRuns: number;
	/** A review session is stopped after this long. */
	timeoutMs: number;
	/** And once it has spent this many tokens. */
	tokenBudget: number;
	/** How often the runtime looks at the queue, besides when a task ends and when a front turn ends. 0: only then. */
	checkIntervalMs: number;
}

/**
 * The defaults: a review is smaller than a task (30 minutes, 2,000,000 tokens) and larger than a
 * follow-up check (5 minutes, 200,000 tokens), since it reads a whole conversation.
 */
export const DEFAULT_REVIEW_LIMITS: ReviewLimits = {
	dailyRuns: 10,
	timeoutMs: 10 * 60 * 1000,
	tokenBudget: 400_000,
	checkIntervalMs: 30 * 1000,
};

/** How a review session ended, and what it did. */
export interface ReviewRun {
	/** `not_created`: no session could be created for it, so nothing was reviewed; it is tried again, a bounded number of times. */
	ended: "finished" | "timed_out" | "over_budget" | "failed" | "refused" | "not_created";
	detail?: string;
	/** What the skills index put down to the review. */
	skills: ReviewedSkill[];
	/** The reviewer's sentence, when it handed in "saved". */
	note?: string;
	/** Absent when it never ran. */
	trace?: ReviewTrace;
}

export interface ReviewRunnerDeps {
	store: ReviewStore;
	limits: ReviewLimits;
	/** The follow-up runner's: a message from the person this recent means they are talking. */
	recentMs: number;
	/**
	 * What the task and its subtasks did that counts, after `since`. Undefined when it cannot be read.
	 */
	signals(task: Task, since: string | undefined): ReviewSignals | undefined;
	/** A task as the ledger has it now. */
	task(id: string): Task | undefined;
	reasons(signals: ReviewSignals): ReviewReason[];
	/** Runs one review session. Calls `started` once the session holds its place under the cap. */
	runReview(review: Review, started: () => void): Promise<ReviewRun>;
	frontBusy(): boolean;
	lastPersonAt(): Date | undefined;
	ready(): boolean;
	now?: () => Date;
	log?: (line: string) => void;
}

export type ReviewNowRefusal = "unknown_task" | "running" | "no_model";

export class ReviewRunner {
	private readonly now: () => Date;
	private timer: ReturnType<typeof setInterval> | undefined;
	private running: Promise<void> | undefined;
	private stopped = false;
	private lastWait: string | undefined;

	constructor(private readonly deps: ReviewRunnerDeps) {
		this.now = deps.now ?? (() => new Date());
	}

	/** Looks at the queue now (reviews that waited when the daemon stopped), and then on a timer. */
	start(): void {
		if (this.timer || this.stopped || this.deps.limits.dailyRuns <= 0) return;
		if (this.deps.limits.checkIntervalMs > 0) {
			this.timer = setInterval(() => this.tick(), this.deps.limits.checkIntervalMs);
			this.timer.unref?.();
		}
		this.tick();
	}

	stop(): void {
		this.stopped = true;
		if (this.timer) clearInterval(this.timer);
	}

	/** Whether a review session is running now. */
	get busy(): boolean {
		return this.running !== undefined;
	}

	/** Waits for a running review to end. */
	async idle(): Promise<void> {
		await this.running;
	}

	/**
	 * A task changed in the ledger. A top-level task that has just ended done, and did enough to learn
	 * from, is put in the queue; one that was reopened leaves it. Safe to call on every change.
	 */
	taskChanged(task: Task): void {
		if (this.stopped || task.parent) return;
		if (task.status === "running") {
			if (this.deps.store.dequeue(task.id)) this.deps.log?.(`reviews: ${task.id} was reopened; its review waits until it ends again`);
			return;
		}
		const closedAt = task.finishedAt;
		if (!closedAt) return;
		const earlier = this.deps.store.get(task.id);
		// This closing was looked at already.
		if (this.considered.get(task.id) === closedAt || earlier?.closedAt === closedAt) return;
		// The review of an earlier closing still runs: this one is looked at once it has ended.
		if (earlier?.state === "running") return;
		this.considered.set(task.id, closedAt);
		if (this.deps.limits.dailyRuns <= 0) return;
		// A failed task did not find the working way, as far as the runtime knows: nothing is learnt from it.
		if (task.status !== "done") return;
		// A task reviewed before counts only what came after that review's look at it.
		const since = earlier && earlier.state !== "queued" ? earlier.closedAt : undefined;
		const signals = this.deps.signals(task, since);
		if (!signals) return;
		const reasons = this.deps.reasons(signals);
		if (reasons.length === 0) return;
		const { dropped } = this.deps.store.enqueue({ task: task.id, closedAt, ...(since ? { before: since } : {}), reasons, signals }, this.now());
		this.deps.log?.(`reviews: ${task.id} is queued for a review (${reasons.join(", ")})${dropped ? `; ${dropped} left the full queue unreviewed` : ""}`);
		this.tick();
	}

	/** The closing of each task that was looked at, so a later change of the same task is not counted twice. Runtime state only. */
	private readonly considered = new Map<string, string>();

	/** Starts the review that waits longest, when it may. Safe to call at any time. */
	tick(): void {
		if (this.stopped || this.running || !this.deps.ready()) return;
		const next = this.deps.store.next();
		if (!next) {
			this.lastWait = undefined;
			return;
		}
		const now = this.now();
		if (personTalking({ now, frontBusy: this.deps.frontBusy(), lastPersonAt: this.deps.lastPersonAt() }, this.deps.recentMs)) {
			this.waitOnce("talking", `reviews: ${this.deps.store.queued().join(", ")} wait while the person is talking to the assistant`);
			return;
		}
		if (this.deps.store.runsOn(now) >= this.deps.limits.dailyRuns) {
			this.waitOnce(`cap ${localDay(now)}`, `reviews: the daily cap of ${this.deps.limits.dailyRuns} reviews is reached; ${this.deps.store.queued().join(", ")} wait until tomorrow`);
			return;
		}
		this.lastWait = undefined;
		this.begin(next);
	}

	/**
	 * Reviews a finished task now, because someone asked (the evals): whether or not it did enough to
	 * learn from, without waiting for the person to stop talking or for the next day.
	 */
	runNow(task: Task): { started: true } | { refused: ReviewNowRefusal } {
		if (task.parent || task.status === "running" || !task.finishedAt) return { refused: "unknown_task" };
		if (this.running) return { refused: "running" };
		if (!this.deps.ready()) return { refused: "no_model" };
		this.considered.set(task.id, task.finishedAt);
		this.deps.store.enqueue({ task: task.id, closedAt: task.finishedAt, reasons: [] }, this.now());
		const queued = this.deps.store.get(task.id) as Review;
		this.begin(queued);
		return { started: true };
	}

	private waitOnce(key: string, line: string): void {
		if (this.lastWait === key) return;
		this.lastWait = key;
		this.deps.log?.(line);
	}

	private begin(review: Review): void {
		let ran = false;
		const run = this.review(review)
			.then((didRun) => {
				ran = didRun;
			})
			.catch((error: unknown) => {
				this.deps.store.stillQueued(review.task);
				this.deps.log?.(`reviews: the review of ${review.task} failed: ${error instanceof Error ? error.message : String(error)}`);
			});
		this.running = run.finally(() => {
			this.running = undefined;
			// The next one in the queue, if it may start now. Not after a review that could not start: that waits for the next look.
			if (ran) setTimeout(() => this.tick(), 0);
		});
	}

	/** Runs one review and records it. False when it never ran. */
	private async review(review: Review): Promise<boolean> {
		this.deps.log?.(`reviews: reviewing ${review.task}`);
		const result = await this.deps.runReview(review, () => this.deps.store.started(review.task, this.now()));
		if (result.ended === "not_created") {
			// Nothing was reviewed: not a run of the day. It waits for the next look, within the cap on attempts.
			const waits = this.deps.store.couldNotStart(review.task, result.detail ?? "unknown error", this.now());
			this.deps.log?.(`reviews: no session could be created for the review of ${review.task} (${result.detail ?? "unknown error"}); ${waits ? "it waits for the next look" : "it is given up"}`);
			return false;
		}
		if (result.ended === "refused" || !result.trace) {
			// It never ran: it keeps its place and the next look tries again.
			this.deps.store.stillQueued(review.task);
			this.waitOnce(`refused ${result.detail ?? ""}`, `reviews: the review of ${review.task} did not start (${result.detail ?? "refused"}); it waits for the next look`);
			return false;
		}
		this.lastWait = undefined;
		this.deps.store.ended(review.task, { skills: result.skills, ...(result.note ? { note: result.note } : {}), trace: result.trace }, this.now());
		const kept = result.skills.length > 0 ? `it changed ${result.skills.map((skill) => `${skill.name} (${skill.kind})`).join(", ")}` : "nothing was kept";
		this.deps.log?.(`reviews: the review of ${review.task} ended (${result.ended}${result.detail ? `: ${result.detail}` : ""}); ${kept}`);
		// The task may have been reopened and ended again meanwhile: that closing is looked at now.
		const current = this.deps.task(review.task);
		if (current) this.taskChanged(current);
		return true;
	}
}
