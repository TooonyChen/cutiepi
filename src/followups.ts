// Follow-ups: things the assistant keeps an eye on for the person. Each item says what
// is watched and why, where to look, and when it ends. A read-only checker looks at the
// items that are due; the runtime, never the checker, records what it found here.
// No Pi imports here.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FollowupReport } from "./bus.ts";
import { calendarDay } from "./timezone.ts";

export type FollowupStatus = "active" | "done" | "cancelled";

/** What one check found out about one item. */
export type Verdict = "unchanged" | "changed" | "done" | "unknown";

/** One check of one item, as the runtime recorded it. */
export interface FollowupCheck {
	/** Counts the item's checks from 1. It never changes for a check, so a client can ask for one by it. */
	n: number;
	at: string;
	verdict: Verdict;
	/** What the checker saw this time, in its words. For unknown: why it could not find out. */
	observation: string;
	/** changed and done: one sentence for the person. */
	note?: string;
	/** changed and done: links or quoted lines. */
	evidence?: string[];
	/** Why the check ran: the item was due, the conversation had been idle, or someone asked for it now. */
	reason: CheckReason;
	/**
	 * No message about this check's finding was confirmed for the person: every attempt to hand it
	 * to the front session failed (FINDING_ATTEMPTS_MAX), or the outbox dropped what the front
	 * session said about it as a duplicate.
	 */
	notification?: "unconfirmed";
	/** What the check session did. Kept on the most recent TRACES_KEPT checks of an item only. */
	trace?: CheckTrace;
}

/**
 * What one check session did, so that "why did it say unknown" can be answered. It is a record
 * for the person: the summaries and outputs hold text from pages and files, which is data. It
 * is never given to a model.
 */
export interface CheckTrace {
	/** How the session ended: finished, timed_out, over_budget or failed. */
	ended: string;
	/** Why it failed, when it did. */
	detail?: string;
	/** How long the session ran, and the tokens it spent. */
	ms: number;
	tokens: number;
	/** The items checked by the same session. Its steps may concern any of them. */
	items: string[];
	steps: TraceStep[];
	/** Steps after the first TRACE_STEPS_MAX that were not kept. */
	stepsLeftOut?: number;
}

/** One tool call of a check session. */
export interface TraceStep {
	tool: string;
	/** One line about what it was called with. */
	summary: string;
	/** error: the tool failed or the call was refused. */
	status: "ok" | "error";
	/** The first part of what the tool returned. */
	output: string;
	/** The output was longer; `outputChars` is its full length. */
	outputTruncated?: true;
	outputChars?: number;
}

export type CheckReason = "due" | "idle" | "now";

/** One verdict as the checker handed it in, before the runtime records it. */
export interface HandedVerdict {
	verdict: Verdict;
	observation: string;
	note?: string;
	evidence?: string[];
}

export interface Followup {
	id: string;
	/** A few words that name it for the person. */
	title: string;
	/** What is watched and why it matters to the person. */
	goal: string;
	/** Where and how to look. */
	check: string;
	/** The condition that ends it. */
	endWhen: string;
	/** Minutes between two checks. */
	everyMinutes: number;
	nextDueAt: string;
	/** The person's pause on automatic checks. "Check now" can still run. */
	snoozedUntil?: string;
	/** The last state the checker could establish, and when. An unknown check does not replace it. */
	lastObservation?: string;
	lastObservedAt?: string;
	/** When the item was last checked, whatever came of it. */
	lastCheckedAt?: string;
	/** The most recent checks, oldest first, at most HISTORY_LIMIT. */
	history: FollowupCheck[];
	/** Checks made so far, the number of the latest one. */
	checksMade: number;
	/**
	 * Present while the item backs off: it reached the unknown limit, the front session was told,
	 * and it still could not be checked. The interval in use, doubled at each further unknown up to
	 * MAX_BACKOFF_MINUTES. A known verdict, or a new way of checking or interval, removes it.
	 */
	backoffMinutes?: number;
	/** Checks in a row that could not find out. */
	unknownStreak: number;
	/** Whether the front session has been told that this item cannot be checked, for the current streak. */
	unknownReported: boolean;
	status: FollowupStatus;
	/** Who created it: the front session (its session id) or "person". */
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	endedAt?: string;
	/** Why it ended, in a few words. */
	endReason?: string;
}

export interface FollowupInput {
	title: string;
	goal: string;
	check: string;
	endWhen: string;
	everyMinutes?: number;
	/** The first check. Defaults to one interval from now. */
	firstCheckAt?: Date;
	createdBy: string;
}

export type FollowupPatch = Partial<Pick<FollowupInput, "title" | "goal" | "check" | "endWhen" | "everyMinutes" | "firstCheckAt">> & {
	snoozedUntil?: Date;
};

/** Factor the person's pause into any recalculation of the next scheduled check. */
function keepSnooze(item: Followup, now: Date): void {
	if (!item.snoozedUntil) return;
	const until = Date.parse(item.snoozedUntil);
	if (until <= now.getTime()) delete item.snoozedUntil;
	else if (Date.parse(item.nextDueAt) < until) item.nextDueAt = item.snoozedUntil;
}

/** Whether a finding about one definition still describes the other. Display and timing aren't part of the watched facts. */
export function sameWatch(a: Followup, b: Followup): boolean {
	return a.goal === b.goal && a.check === b.check && a.endWhen === b.endWhen;
}

export class FollowupError extends Error {}

/** Checks kept per item. Enough to see a trend, small enough to read in one look. */
export const HISTORY_LIMIT = 10;
export const TITLE_MAX = 40;
/** A goal, a check or an end condition longer than this is not a follow-up but a task. */
export const FIELD_MAX = 1000;
/** What the checker hands in is cut to these sizes. */
export const OBSERVATION_MAX = 1000;
export const NOTE_MAX = 300;
export const EVIDENCE_MAX_ITEMS = 5;
export const EVIDENCE_ITEM_MAX = 500;
export const MIN_EVERY_MINUTES = 60;
export const MAX_EVERY_MINUTES = 30 * 24 * 60;
export const DEFAULT_EVERY_MINUTES = 24 * 60;
/** Backing off never stretches the interval past a week, or past the item's own interval when that is longer. */
export const MAX_BACKOFF_MINUTES = 7 * 24 * 60;
/** Checks of an item that keep their trace. Older checks keep their verdict and observation only. */
export const TRACES_KEPT = 3;
/** A trace keeps at most this many steps. */
export const TRACE_STEPS_MAX = 30;

/** Where the store lives in the data directory. */
export const followupsFile = (dataDir: string) => join(dataDir, "followups.json");

const cut = (text: string, max: number) => {
	const trimmed = text.trim();
	return trimmed.length > max ? `${trimmed.slice(0, max - 3)}...` : trimmed;
};

function field(name: string, raw: string | undefined, max: number): string {
	const value = raw?.trim() ?? "";
	if (!value) throw new FollowupError(`The ${name} is empty.`);
	if (value.length > max) throw new FollowupError(`The ${name} is ${value.length} characters; at most ${max} are allowed.`);
	return value;
}

function title(raw: string | undefined): string {
	const value = field("title", raw, Number.MAX_SAFE_INTEGER);
	if (/[\r\n]/.test(value)) throw new FollowupError("The title must be one line.");
	if ([...value].length > TITLE_MAX) throw new FollowupError(`The title is ${[...value].length} characters; at most ${TITLE_MAX} are allowed. Name the thing in a few words.`);
	return value;
}

function every(raw: number | undefined): number {
	const value = raw ?? DEFAULT_EVERY_MINUTES;
	if (!Number.isFinite(value) || value < MIN_EVERY_MINUTES || value > MAX_EVERY_MINUTES) {
		throw new FollowupError(`A follow-up is checked at most once an hour and at least once in 30 days: give ${MIN_EVERY_MINUTES} to ${MAX_EVERY_MINUTES} minutes.`);
	}
	return Math.round(value);
}

interface StoreFile {
	nextId: number;
	items: Followup[];
	/** Check runs on one local day, for the daily cap. */
	runs?: { day: string; count: number };
	/** Findings the front session has not been handed yet, oldest first. Kept until handed over. */
	findings?: PendingFinding[];
}

/** A finding that waits for the front session. `key` names it once: the item and the number of its check. */
export interface PendingFinding {
	key: string;
	report: FollowupReport;
	/** How often it was handed to the front session. Absent: never. */
	attempts?: number;
	/** Present while it is with the front session and the outcome of that attempt is not known: in flight. */
	offeredAt?: string;
	/** After an attempt that failed: not offered again before this time. */
	retryAt?: string;
}

/** Attempts to hand one finding to the front session. After the last one fails it is no longer offered, and its check shows the notification as unconfirmed. */
export const FINDING_ATTEMPTS_MAX = 3;

/** The local calendar day of a moment, as 2026-12-13: in the named time zone when one is given, on the daemon's clock otherwise. */
export function localDay(date: Date, timezone?: string): string {
	return calendarDay(date, timezone);
}

/** What a verdict leads to, for the runtime to pass on. */
export type VerdictEffect = { tell: "nothing" } | { tell: "changed" | "done"; item: Followup; previous?: { observation: string; at: string } } | { tell: "unknown"; item: Followup };

/**
 * The follow-ups on disk. Replaced in one step, so a crash leaves the old file or the new
 * one. A file that cannot be read is put aside, not overwritten, and the store starts
 * empty, so a torn file never stops the daemon.
 */
export class FollowupStore {
	private data: StoreFile = { nextId: 1, items: [] };
	private readonly listeners = new Set<() => void>();
	private notificationUpdateQueued = false;

	constructor(
		private readonly file: string,
		private readonly log: (line: string) => void = () => {},
		/** The time zone the person selected, in which a day of the daily cap starts and ends. Undefined: the daemon's clock. */
		private readonly timezone: () => string | undefined = () => undefined,
	) {
		if (!existsSync(file)) return;
		try {
			const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<StoreFile>;
			const items = Array.isArray(parsed.items) ? parsed.items.filter(isFollowup) : [];
			const highest = items.reduce((max, item) => Math.max(max, Number(item.id.slice(1)) || 0), 0);
			// Older daemons could leave a queued finding for a cancelled watch.
			const cancelled = new Set(items.filter((item) => item.status === "cancelled").map((item) => item.id));
			this.data = {
				nextId: Math.max(typeof parsed.nextId === "number" ? parsed.nextId : 1, highest + 1),
				items,
				...(parsed.runs && typeof parsed.runs.day === "string" && typeof parsed.runs.count === "number" ? { runs: parsed.runs } : {}),
				findings: Array.isArray(parsed.findings)
					? parsed.findings.filter((finding) => typeof finding?.key === "string" && typeof finding.report?.id === "string" && !cancelled.has(finding.report.id)).map(attemptFields)
					: [],
			};
		} catch (error) {
			const aside = `${file}.unreadable-${Date.now()}`;
			renameSync(file, aside);
			this.log(`follow-ups: ${file} could not be read (${error instanceof Error ? error.message : String(error)}); it was moved to ${aside} and the list starts empty`);
		}
	}

	/** Called after every change. Returns a function that removes the listener. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	list(): Followup[] {
		return this.data.items.map(copy);
	}

	get(id: string): Followup | undefined {
		const found = this.data.items.find((item) => item.id === id);
		return found ? copy(found) : undefined;
	}

	add(input: FollowupInput, now: Date): Followup {
		const everyMinutes = every(input.everyMinutes);
		const first = input.firstCheckAt ?? new Date(now.getTime() + everyMinutes * 60_000);
		if (Number.isNaN(first.getTime())) throw new FollowupError("The first check is not a valid date and time.");
		const at = now.toISOString();
		const item: Followup = {
			id: `f${this.data.nextId++}`,
			title: title(input.title),
			goal: field("goal", input.goal, FIELD_MAX),
			check: field("check", input.check, FIELD_MAX),
			endWhen: field("end condition", input.endWhen, FIELD_MAX),
			everyMinutes,
			nextDueAt: first.toISOString(),
			history: [],
			checksMade: 0,
			unknownStreak: 0,
			unknownReported: false,
			status: "active",
			createdBy: input.createdBy,
			createdAt: at,
			updatedAt: at,
		};
		this.data.items.push(item);
		this.save();
		return copy(item);
	}

	/** Changes what an active item watches or how often. What it found so far stays. */
	change(id: string, patch: FollowupPatch, now: Date): Followup {
		const before = this.active(id);
		// Validate a draft; a later invalid field must not publish an earlier one.
		const item = { ...before };
		if (patch.title !== undefined) item.title = title(patch.title);
		if (patch.goal !== undefined) item.goal = field("goal", patch.goal, FIELD_MAX);
		if (patch.check !== undefined) item.check = field("check", patch.check, FIELD_MAX);
		if (patch.endWhen !== undefined) item.endWhen = field("end condition", patch.endWhen, FIELD_MAX);
		// A new way of checking, or a new interval, ends any backing off.
		if (patch.check !== undefined || patch.everyMinutes !== undefined) delete item.backoffMinutes;
		if (patch.everyMinutes !== undefined) item.everyMinutes = every(patch.everyMinutes);
		// A new interval counts from the last check. So does the item's own interval when the backing off that put the next check off has just ended.
		if (patch.everyMinutes !== undefined || (patch.check !== undefined && before.backoffMinutes !== undefined)) {
			const base = item.lastCheckedAt ? new Date(item.lastCheckedAt) : now;
			item.nextDueAt = new Date(Math.max(now.getTime(), base.getTime() + item.everyMinutes * 60_000)).toISOString();
		}
		if (patch.firstCheckAt !== undefined) {
			if (Number.isNaN(patch.firstCheckAt.getTime())) throw new FollowupError("The next check is not a valid date and time.");
			item.nextDueAt = patch.firstCheckAt.toISOString();
		}
		if (patch.snoozedUntil !== undefined) {
			if (Number.isNaN(patch.snoozedUntil.getTime())) throw new FollowupError("The pause is not a valid date and time.");
			item.snoozedUntil = patch.snoozedUntil.toISOString();
		}
		keepSnooze(item, now);
		// A new way of checking deserves a fresh count of failures.
		if (patch.check !== undefined) {
			item.unknownStreak = 0;
			item.unknownReported = false;
		}
		// Keep the recorded history, but don't hand the assistant a finding about a different watch.
		let findings = this.data.findings;
		if (!sameWatch(before, item)) {
			// A warning we withdraw before handoff must not count as already delivered.
			if (findings?.some(({ report }) => report.id === id && report.outcome === "unknown")) item.unknownReported = false;
			findings = findings?.filter((finding) => finding.report.id !== id);
		} else if (item.title !== before.title && findings) {
			findings = findings.map((finding) => (finding.report.id === id ? { ...finding, report: { ...finding.report, title: item.title } } : finding));
		}
		item.updatedAt = now.toISOString();
		this.save(true, {
			...this.data,
			items: this.data.items.map((existing) => (existing === before ? item : existing)),
			...(findings ? { findings } : {}),
		});
		return copy(item);
	}

	/** Ends an active item. Returns undefined when there is no such item or it has ended already. */
	end(id: string, status: "done" | "cancelled", reason: string, now: Date): Followup | undefined {
		const item = this.data.items.find((candidate) => candidate.id === id);
		if (!item || item.status !== "active") return undefined;
		item.status = status;
		item.endedAt = now.toISOString();
		item.endReason = cut(reason || (status === "done" ? "done" : "cancelled"), NOTE_MAX);
		item.updatedAt = item.endedAt;
		// A person who stopped watching doesn't need a finding still waiting for handoff.
		// A check's legitimate completion finding is recorded as "done", not cancelled.
		if (status === "cancelled") this.dropFindings(id);
		this.save();
		return copy(item);
	}

	remove(id: string): boolean {
		const before = this.data.items.length;
		this.data.items = this.data.items.filter((item) => item.id !== id);
		if (this.data.items.length === before) return false;
		// Nobody wants to hear about an item that was deleted.
		this.dropFindings(id);
		this.save();
		return true;
	}

	private dropFindings(id: string): void {
		if (this.data.findings) this.data.findings = this.data.findings.filter((finding) => finding.report.id !== id);
	}

	/**
	 * Records what a check found. Only the runtime calls this. Unknown is never taken for
	 * unchanged: it leaves the last known observation alone and counts up, and once
	 * `unknownLimit` checks in a row could not find out, the front session is told once.
	 */
	record(
		id: string,
		outcome: { verdict: Verdict; observation: string; note?: string | undefined; evidence?: readonly string[] | undefined; reason: CheckReason; trace?: CheckTrace | undefined },
		now: Date,
		unknownLimit: number,
		/** Turns what the front session should hear into a finding, saved in the same write as the verdict. */
		finding?: (effect: Exclude<VerdictEffect, { tell: "nothing" }>) => FollowupReport,
	): VerdictEffect {
		const item = this.data.items.find((candidate) => candidate.id === id);
		if (!item || item.status !== "active") return { tell: "nothing" };
		const at = now.toISOString();
		const observation = cut(outcome.observation || "(no observation)", OBSERVATION_MAX);
		const note = outcome.note?.trim() ? cut(outcome.note, NOTE_MAX) : undefined;
		const evidence = (outcome.evidence ?? []).map((line) => cut(line, EVIDENCE_ITEM_MAX)).filter(Boolean).slice(0, EVIDENCE_MAX_ITEMS);
		item.checksMade = (item.checksMade ?? item.history.length) + 1;
		const entry: FollowupCheck = {
			n: item.checksMade,
			at,
			verdict: outcome.verdict,
			observation,
			...(note ? { note } : {}),
			...(evidence.length > 0 ? { evidence } : {}),
			reason: outcome.reason,
			...(outcome.trace ? { trace: boundTrace(outcome.trace) } : {}),
		};
		// Traces are the heavy part: only the most recent checks keep theirs.
		const history = [...item.history, entry].slice(-HISTORY_LIMIT);
		item.history = history.map((check, index) => (index < history.length - TRACES_KEPT && check.trace ? withoutTrace(check) : check));
		item.lastCheckedAt = at;
		item.updatedAt = at;
		// An unknown after the front session was told about this streak backs off; anything else keeps or restores the item's own interval.
		const backingOff = outcome.verdict === "unknown" && item.unknownReported;
		if (backingOff) item.backoffMinutes = Math.min((item.backoffMinutes ?? item.everyMinutes) * 2, Math.max(MAX_BACKOFF_MINUTES, item.everyMinutes));
		else if (outcome.verdict !== "unknown") delete item.backoffMinutes;
		item.nextDueAt = new Date(now.getTime() + (item.backoffMinutes ?? item.everyMinutes) * 60_000).toISOString();
		keepSnooze(item, now);
		const previous = item.lastObservation && item.lastObservedAt ? { observation: item.lastObservation, at: item.lastObservedAt } : undefined;

		let effect: VerdictEffect = { tell: "nothing" };
		if (outcome.verdict === "unknown") {
			item.unknownStreak++;
			if (item.unknownStreak >= unknownLimit && !item.unknownReported) {
				item.unknownReported = true;
				effect = { tell: "unknown", item: copy(item) };
			}
		} else {
			item.unknownStreak = 0;
			item.unknownReported = false;
			item.lastObservation = observation;
			item.lastObservedAt = at;
			if (outcome.verdict === "done") {
				item.status = "done";
				item.endedAt = at;
				item.endReason = note ?? "the end condition was met";
			}
			if (outcome.verdict !== "unchanged") effect = { tell: outcome.verdict, item: copy(item), ...(previous ? { previous } : {}) };
		}
		if (effect.tell !== "nothing" && finding) {
			this.data.findings = [...(this.data.findings ?? []), { key: `${item.id}#${entry.n}`, report: finding(effect) }];
		}
		this.save();
		return effect;
	}

	/** Findings without a durable outcome yet, oldest first: waiting for the front session, or with it now (`offeredAt`). */
	pendingFindings(): PendingFinding[] {
		return (this.data.findings ?? []).map((finding) => ({ ...finding }));
	}

	/**
	 * Marks a waiting finding as handed to the front session, before it is handed over. It stays on
	 * disk until its outcome is durable (`settleFinding`); a restart or a failed turn puts it back
	 * (`returnFinding`). Undefined when it is gone or already in flight.
	 */
	offerFinding(key: string, now: Date): PendingFinding | undefined {
		const findings = this.data.findings ?? [];
		const finding = findings.find((entry) => entry.key === key);
		if (!finding || finding.offeredAt) return undefined;
		const { retryAt: _retry, ...rest } = finding;
		const offered: PendingFinding = { ...rest, attempts: (finding.attempts ?? 0) + 1, offeredAt: now.toISOString() };
		this.save(false, { ...this.data, findings: findings.map((entry) => (entry === finding ? offered : entry)) });
		return { ...offered };
	}

	/** Only call when the dispatcher knows there was no receiving endpoint: the attempt did not happen. */
	releaseUnsentFinding(key: string): void {
		const findings = this.data.findings ?? [];
		const finding = findings.find((entry) => entry.key === key);
		if (!finding?.offeredAt) return;
		const { offeredAt: _at, attempts, ...rest } = finding;
		const released: PendingFinding = attempts && attempts > 1 ? { ...rest, attempts: attempts - 1 } : rest;
		this.save(false, { ...this.data, findings: findings.map((entry) => (entry === finding ? released : entry)) });
	}

	/**
	 * The outcome is durable: the outbox took what the front session said about it, or the front
	 * session answered it on purpose (said nothing, `[silent]`). The finding is removed. With
	 * "unconfirmed" its check says that no message about it was queued for the person.
	 */
	settleFinding(key: string, notification?: FollowupCheck["notification"]): boolean {
		const findings = this.data.findings ?? [];
		if (!findings.some((entry) => entry.key === key)) return false;
		const { items, changed } = this.findingStatus(key, notification);
		this.saveFindingStatus({ ...this.data, items, findings: findings.filter((entry) => entry.key !== key) }, changed);
		return true;
	}

	/**
	 * An attempt ended without an outcome (a restart, a failed turn): the finding waits again, until
	 * `retryAt` when one is given. After FINDING_ATTEMPTS_MAX attempts it is removed instead, and its
	 * check shows the notification as unconfirmed. Nothing happens to a finding that is not in flight,
	 * or that was discarded meanwhile (its watch withdrawn or changed).
	 */
	returnFinding(key: string, retryAt?: Date): "waiting" | "given_up" | undefined {
		const findings = this.data.findings ?? [];
		const finding = findings.find((entry) => entry.key === key);
		if (!finding?.offeredAt) return undefined;
		if ((finding.attempts ?? 1) >= FINDING_ATTEMPTS_MAX) {
			const { items, changed } = this.findingStatus(key, "unconfirmed");
			this.saveFindingStatus({ ...this.data, items, findings: findings.filter((entry) => entry !== finding) }, changed);
			return "given_up";
		}
		const { offeredAt: _at, retryAt: _retry, ...rest } = finding;
		const waiting: PendingFinding = retryAt ? { ...rest, retryAt: retryAt.toISOString() } : rest;
		this.save(false, { ...this.data, findings: findings.map((entry) => (entry === finding ? waiting : entry)) });
		return "waiting";
	}

	private saveFindingStatus(next: StoreFile, changed: boolean): void {
		this.save(false, next);
		if (!changed || this.notificationUpdateQueued) return;
		this.notificationUpdateQueued = true;
		// Deliver one current-state update after the finding's state was saved.
		// An observer cannot interfere with that state or block a handoff.
		queueMicrotask(() => {
			this.notificationUpdateQueued = false;
			let listenerFailed = false;
			for (const listener of this.listeners) {
				try {
					listener();
				} catch {
					listenerFailed = true;
				}
			}
			if (listenerFailed) {
				try {
					this.log("follow-ups: could not publish a notification status");
				} catch {
					// A diagnostic is not part of handoff or subscriber delivery.
				}
			}
		});
	}

	private findingStatus(key: string, notification: FollowupCheck["notification"]): { items: Followup[]; changed: boolean } {
		const id = key.split("#", 1)[0];
		let changed = false;
		const items = this.data.items.map((item) => {
			if (item.id !== id) return item;
			const history = item.history.map((entry) => {
				if (`${item.id}#${entry.n}` !== key || entry.notification === notification) return entry;
				changed = true;
				const { notification: _, ...rest } = entry;
				return notification ? { ...rest, notification } : rest;
			});
			return changed ? { ...item, history } : item;
		});
		return { items, changed };
	}

	/** One check of an item with its trace, when it is still kept. */
	checkOf(id: string, n: number): FollowupCheck | undefined {
		const check = this.data.items.find((item) => item.id === id)?.history.find((entry) => entry.n === n);
		return check ? copyCheck(check) : undefined;
	}

	/** The person's calendar day at `now`: the day the daily cap counts. */
	day(now: Date): string {
		return localDay(now, this.timezone());
	}

	/** Check runs started on the local day of `now`. */
	runsOn(now: Date): number {
		const runs = this.data.runs;
		return runs && runs.day === this.day(now) ? runs.count : 0;
	}

	/** Counts one check run against the daily cap. */
	countRun(now: Date): void {
		const day = this.day(now);
		this.data.runs = { day, count: this.runsOn(now) + 1 };
		this.save(false);
	}

	private active(id: string): Followup {
		const item = this.data.items.find((candidate) => candidate.id === id);
		if (!item) throw new FollowupError(`There is no follow-up ${id}.`);
		if (item.status !== "active") throw new FollowupError(`Follow-up ${id} has ended (${item.status}).`);
		return item;
	}

	private save(notify = true, next = this.data): void {
		const temporary = `${this.file}.tmp`;
		writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
		renameSync(temporary, this.file);
		// An edit and its pending findings become visible together only after a successful write.
		this.data = next;
		if (!notify) return;
		for (const listener of this.listeners) listener();
	}
}

function copyCheck(entry: FollowupCheck): FollowupCheck {
	return {
		...entry,
		...(entry.evidence ? { evidence: [...entry.evidence] } : {}),
		...(entry.trace ? { trace: { ...entry.trace, items: [...entry.trace.items], steps: entry.trace.steps.map((step) => ({ ...step })) } } : {}),
	};
}

function copy(item: Followup): Followup {
	return { ...item, history: item.history.map(copyCheck) };
}

function withoutTrace(check: FollowupCheck): FollowupCheck {
	const { trace: _trace, ...rest } = check;
	return rest;
}

/** A trace as kept: at most TRACE_STEPS_MAX steps, the rest counted. */
function boundTrace(trace: CheckTrace): CheckTrace {
	const steps = trace.steps.slice(0, TRACE_STEPS_MAX).map((step) => ({ ...step }));
	const left = trace.steps.length - steps.length + (trace.stepsLeftOut ?? 0);
	const { stepsLeftOut: _left, ...rest } = trace;
	return { ...rest, items: [...trace.items], steps, ...(left > 0 ? { stepsLeftOut: left } : {}) };
}

/** Keeps the attempt fields of a saved finding only when they are well formed. */
function attemptFields(finding: PendingFinding): PendingFinding {
	const { attempts, offeredAt, retryAt, ...rest } = finding;
	return {
		...rest,
		...(typeof attempts === "number" && attempts > 0 ? { attempts } : {}),
		...(typeof offeredAt === "string" && Number.isFinite(Date.parse(offeredAt)) ? { offeredAt } : {}),
		...(typeof retryAt === "string" && Number.isFinite(Date.parse(retryAt)) ? { retryAt } : {}),
	};
}

/** Keeps only items that have the fields the runtime relies on, so a hand-edited file cannot crash the daemon. */
function isFollowup(raw: unknown): raw is Followup {
	if (typeof raw !== "object" || raw === null) return false;
	const item = raw as Record<string, unknown>;
	const text = (key: string) => typeof item[key] === "string";
	if (!["id", "title", "goal", "check", "endWhen", "nextDueAt", "status", "createdBy", "createdAt", "updatedAt"].every(text)) return false;
	if (!/^f\d+$/.test(item.id as string) || !["active", "done", "cancelled"].includes(item.status as string)) return false;
	if (typeof item.everyMinutes !== "number" || !Array.isArray(item.history)) return false;
	if (typeof item.snoozedUntil !== "string" || !Number.isFinite(Date.parse(item.snoozedUntil))) delete item.snoozedUntil;
	if (typeof item.unknownStreak !== "number") item.unknownStreak = 0;
	// Files from before checks were numbered: number the kept ones in order.
	const history = item.history as Array<Partial<FollowupCheck>>;
	const made = typeof item.checksMade === "number" ? item.checksMade : history.length;
	history.forEach((check, index) => {
		if (typeof check.n !== "number") check.n = made - history.length + index + 1;
		if (check.notification !== "unconfirmed") delete check.notification;
	});
	item.checksMade = made;
	if (typeof item.unknownReported !== "boolean") item.unknownReported = false;
	return true;
}

/** A check as the list shows it: without its trace, which is fetched on its own. */
export type FollowupCheckView = Omit<FollowupCheck, "trace"> & { hasTrace: boolean };

/**
 * An item as a client sees it: its state and its recent checks, without their traces, and whether a
 * check session is looking at it right now (runtime state, never saved). Nothing in it is secret.
 */
export type FollowupView = Omit<Followup, "history"> & { history: FollowupCheckView[]; checking: boolean };

export const followupView = (item: Followup, checking = false): FollowupView => ({
	...copy(item),
	checking,
	history: item.history.map((check) => ({ ...withoutTrace(copyCheck(check)), hasTrace: check.trace !== undefined })),
});
