// The reviews of finished tasks (M22), on disk: which tasks wait for a review, which one runs,
// and what each review did (nothing kept, or the skills it changed, with the record of its steps).
// `<dataDir>/reviews.json`, replaced in one step; a file that cannot be read is put aside and the
// store starts empty. The queue is in the file, so it survives a restart; a review that was
// running when the daemon stopped waits again. No Pi imports here.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localDay, type TraceStep } from "./followups.ts";
import type { ReviewReason, ReviewSignals } from "./review-signals.ts";

export type ReviewState = "queued" | "running" | "nothing" | "kept";

/** A skill a review created, changed or removed, as the skills index put it down to the review. */
export interface ReviewedSkill {
	kind: "created" | "changed" | "removed";
	/** The skill's id in the skills list, for example `added:invoice-export`. */
	id: string;
	name: string;
}

/** What a review's session did, for the person. Never given to a model. */
export interface ReviewTrace {
	/** finished, timed_out, over_budget or failed. */
	ended: string;
	detail?: string;
	ms: number;
	/** Tokens the review spent. They are the review's own, never charged to the task. */
	tokens: number;
	steps: TraceStep[];
	stepsLeftOut?: number;
}

export interface Review {
	/** The task reviewed: a task the front session or a trigger started, with its subtasks. */
	task: string;
	state: ReviewState;
	/** When the task's closing that this review looks back on happened (the task's `finishedAt`). */
	closedAt: string;
	/** When the task was reviewed before (it was reopened since): the closing that review looked back on. Only what came after it was counted. */
	before?: string;
	/** Why it was queued, and what was counted. Absent when it was asked for by hand. */
	reasons: ReviewReason[];
	signals?: ReviewSignals;
	queuedAt: string;
	startedAt?: string;
	endedAt?: string;
	/** For kept: what the skills index put down to this review. */
	skills?: ReviewedSkill[];
	/** The reviewer's one sentence, when it said it saved something and the skills index agrees. */
	note?: string;
	/** Times a session was started for it (a restart in the middle counts). */
	attempts: number;
	trace?: ReviewTrace;
}

/** Reviews waiting at most. A new one past it puts the oldest waiting one out of the queue. */
export const REVIEW_QUEUE_MAX = 5;
/** Reviews kept in the file; the oldest ended ones go first. */
const REVIEWS_KEPT = 200;
/** Ended reviews that keep the record of their steps. */
const TRACES_KEPT = 20;
/** A record keeps at most this many steps. */
export const REVIEW_STEPS_MAX = 30;
/** A review started this often without ending (the daemon stopped each time) is given up. */
const ATTEMPTS_MAX = 2;

interface StoreFile {
	reviews: Review[];
	runs?: { day: string; count: number };
}

export const reviewsFile = (dataDir: string) => join(dataDir, "reviews.json");

/** A review as a task's view shows it: what it did, without the record of its steps. */
export interface ReviewView {
	state: ReviewState;
	/** When it reached this state. */
	at: string;
	skills?: ReviewedSkill[];
	note?: string;
}

const copy = (review: Review): Review => JSON.parse(JSON.stringify(review)) as Review;

export class ReviewStore {
	private data: StoreFile = { reviews: [] };
	private readonly listeners = new Set<(task: string) => void>();

	constructor(
		private readonly file: string,
		private readonly log: (line: string) => void = () => {},
		now: Date = new Date(),
	) {
		if (!existsSync(file)) return;
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<StoreFile>;
			const reviews = Array.isArray(parsed.reviews) ? parsed.reviews.filter(isReview) : [];
			this.data = { reviews, ...(parsed.runs && typeof parsed.runs.day === "string" && typeof parsed.runs.count === "number" ? { runs: parsed.runs } : {}) };
		} catch (error) {
			const aside = `${file}.unreadable-${Date.now()}`;
			renameSync(file, aside);
			this.log(`reviews: ${file} could not be read (${error instanceof Error ? error.message : String(error)}); it was moved to ${aside} and the list starts empty`);
			return;
		}
		// A review that was running when the daemon stopped did not end: it waits again, unless it never got to end.
		let changed = false;
		for (const review of this.data.reviews) {
			if (review.state !== "running") continue;
			changed = true;
			if (review.attempts >= ATTEMPTS_MAX) {
				review.state = "nothing";
				review.endedAt = now.toISOString();
				review.trace = { ended: "failed", detail: `the daemon stopped during the review ${review.attempts} times`, ms: 0, tokens: 0, steps: [] };
			} else {
				review.state = "queued";
				delete review.startedAt;
			}
		}
		if (changed) this.save();
	}

	/** Called with the task's id after every change of its review. */
	onChange(listener: (task: string) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	get(task: string): Review | undefined {
		const found = this.data.reviews.find((review) => review.task === task);
		return found ? copy(found) : undefined;
	}

	list(): Review[] {
		return this.data.reviews.map(copy);
	}

	/** The review that waits longest, unless one runs. */
	next(): Review | undefined {
		const found = this.data.reviews.filter((review) => review.state === "queued").sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))[0];
		return found ? copy(found) : undefined;
	}

	queued(): string[] {
		return this.data.reviews
			.filter((review) => review.state === "queued")
			.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
			.map((review) => review.task);
	}

	/**
	 * Puts a task in the queue, replacing its earlier review. Returns the task put out of the queue to
	 * make room, when the queue was full.
	 */
	enqueue(input: { task: string; closedAt: string; before?: string; reasons: ReviewReason[]; signals?: ReviewSignals }, now: Date): { dropped?: string } {
		this.data.reviews = this.data.reviews.filter((review) => review.task !== input.task);
		const waiting = this.queued();
		let dropped: string | undefined;
		if (waiting.length >= REVIEW_QUEUE_MAX) {
			dropped = waiting[0];
			this.data.reviews = this.data.reviews.filter((review) => review.task !== dropped);
		}
		this.data.reviews.push({
			task: input.task,
			state: "queued",
			closedAt: input.closedAt,
			...(input.before ? { before: input.before } : {}),
			reasons: [...input.reasons],
			...(input.signals ? { signals: { ...input.signals } } : {}),
			queuedAt: now.toISOString(),
			attempts: 0,
		});
		this.prune();
		this.save();
		if (dropped) this.notify(dropped);
		this.notify(input.task);
		return dropped ? { dropped } : {};
	}

	/** Takes a waiting review out of the queue (its task was reopened). Returns whether one was waiting. */
	dequeue(task: string): boolean {
		const before = this.data.reviews.length;
		this.data.reviews = this.data.reviews.filter((review) => !(review.task === task && review.state === "queued"));
		if (this.data.reviews.length === before) return false;
		this.save();
		this.notify(task);
		return true;
	}

	/** The review's session exists and holds its place under the cap. */
	started(task: string, now: Date): void {
		const review = this.find(task);
		if (!review) return;
		review.state = "running";
		review.startedAt = now.toISOString();
		review.attempts++;
		this.save();
		this.notify(task);
	}

	/** The review ended: what it kept, its sentence, and the record of its steps. Counts against the daily cap. */
	ended(task: string, outcome: { skills: ReviewedSkill[]; note?: string; trace: ReviewTrace }, now: Date): void {
		const review = this.find(task);
		if (review) {
			review.state = outcome.skills.length > 0 ? "kept" : "nothing";
			review.endedAt = now.toISOString();
			if (outcome.skills.length > 0) review.skills = outcome.skills.map((skill) => ({ ...skill }));
			else delete review.skills;
			if (outcome.note && outcome.skills.length > 0) review.note = outcome.note;
			else delete review.note;
			review.trace = boundTrace(outcome.trace);
		}
		this.data.runs = { day: localDay(now), count: this.runsOn(now) + 1 };
		this.prune();
		this.save();
		this.notify(task);
	}

	/** A session could not be started for it (no place under the cap, shutting down): it keeps waiting. */
	stillQueued(task: string): void {
		const review = this.find(task);
		if (!review || review.state === "queued") return;
		review.state = "queued";
		delete review.startedAt;
		this.save();
		this.notify(task);
	}

	/**
	 * No session could be created for it (the model could not be reached or set up at that moment),
	 * so nothing was reviewed. It counts as an attempt and waits for the next look, and does not
	 * count against the daily cap. After as many attempts as a review interrupted by restarts gets,
	 * it is given up as nothing kept, with the reason in its record. Returns whether it still waits.
	 */
	couldNotStart(task: string, detail: string, now: Date): boolean {
		const review = this.find(task);
		if (!review) return false;
		review.attempts++;
		delete review.startedAt;
		const waits = review.attempts < ATTEMPTS_MAX;
		if (waits) review.state = "queued";
		else {
			review.state = "nothing";
			review.endedAt = now.toISOString();
			review.trace = { ended: "failed", detail: `no session could be created for the review, ${review.attempts} times: ${detail}`, ms: 0, tokens: 0, steps: [] };
		}
		this.save();
		this.notify(task);
		return waits;
	}

	/** Reviews started on the local day of `now`. */
	runsOn(now: Date): number {
		const runs = this.data.runs;
		return runs && runs.day === localDay(now) ? runs.count : 0;
	}

	/** A review as a task's view shows it. Undefined: the task was not reviewed. */
	view(task: string): ReviewView | undefined {
		const review = this.data.reviews.find((candidate) => candidate.task === task);
		if (!review) return undefined;
		return {
			state: review.state,
			at: review.endedAt ?? review.startedAt ?? review.queuedAt,
			...(review.skills ? { skills: review.skills.map((skill) => ({ ...skill })) } : {}),
			...(review.note ? { note: review.note } : {}),
		};
	}

	private find(task: string): Review | undefined {
		return this.data.reviews.find((review) => review.task === task);
	}

	private notify(task: string): void {
		for (const listener of this.listeners) listener(task);
	}

	/** Keeps the file bounded: the oldest ended reviews go, and only the latest keep their steps. */
	private prune(): void {
		const ended = this.data.reviews.filter((review) => review.state === "nothing" || review.state === "kept").sort((a, b) => (a.endedAt ?? "").localeCompare(b.endedAt ?? ""));
		const excess = this.data.reviews.length - REVIEWS_KEPT;
		if (excess > 0) {
			const gone = new Set(ended.slice(0, excess));
			this.data.reviews = this.data.reviews.filter((review) => !gone.has(review));
		}
		const kept = ended.filter((review) => this.data.reviews.includes(review));
		for (const review of kept.slice(0, Math.max(0, kept.length - TRACES_KEPT))) delete review.trace;
	}

	private save(): void {
		const temporary = `${this.file}.tmp`;
		writeFileSync(temporary, `${JSON.stringify(this.data, null, 2)}\n`, { mode: 0o600 });
		renameSync(temporary, this.file);
	}
}

function boundTrace(trace: ReviewTrace): ReviewTrace {
	const steps = trace.steps.slice(0, REVIEW_STEPS_MAX).map((step) => ({ ...step }));
	const left = trace.steps.length - steps.length + (trace.stepsLeftOut ?? 0);
	const { stepsLeftOut: _left, ...rest } = trace;
	return { ...rest, steps, ...(left > 0 ? { stepsLeftOut: left } : {}) };
}

/** Keeps only records with the fields the runtime relies on, so a hand-edited file cannot crash the daemon. */
function isReview(raw: unknown): raw is Review {
	if (typeof raw !== "object" || raw === null) return false;
	const review = raw as Record<string, unknown>;
	if (typeof review.task !== "string" || !/^t\d+$/.test(review.task)) return false;
	if (!["queued", "running", "nothing", "kept"].includes(review.state as string)) return false;
	if (typeof review.closedAt !== "string" || typeof review.queuedAt !== "string") return false;
	if (!Array.isArray(review.reasons)) review.reasons = [];
	if (typeof review.attempts !== "number") review.attempts = 0;
	return true;
}
