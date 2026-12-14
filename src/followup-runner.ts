// When follow-ups are checked, decided by the runtime: an item when it is due, and every
// item not checked since the person last spoke once the conversation has been idle for a
// while. Never while the person is talking to the assistant, at most so many runs a day,
// and items that are due together are checked by one session. The runtime records each
// verdict and tells the front session what is worth its attention. No Pi imports here.

import type { FollowupReport, FollowupToCheck } from "./bus.ts";
import { type CheckReason, type CheckTrace, type Followup, type FollowupCheck, type FollowupStore, type HandedVerdict, sameWatch, type VerdictEffect } from "./followups.ts";
import { localTime } from "./triggers.ts";

export interface FollowupLimits {
	/** Check every item not checked since the person last spoke, once nothing was said for this long. */
	idleMs: number;
	/** A message from the person this recent means they are talking to the assistant: checks wait. */
	recentMs: number;
	/** Check runs per local day. Past it, due items wait until the next day. */
	dailyRuns: number;
	/** After this many unknown verdicts in a row the front session is told, once. */
	unknownLimit: number;
	/** A check session is stopped after this long. */
	timeoutMs: number;
	/** And once it has spent this many tokens. */
	tokenBudget: number;
	/** How often the runtime looks for due items. 0 turns scheduled checks off. */
	checkIntervalMs: number;
}

export const DEFAULT_FOLLOWUP_LIMITS: FollowupLimits = {
	idleMs: 3 * 60 * 60 * 1000,
	recentMs: 5 * 60 * 1000,
	dailyRuns: 24,
	unknownLimit: 3,
	timeoutMs: 5 * 60 * 1000,
	tokenBudget: 200_000,
	checkIntervalMs: 60 * 1000,
};

/** A finding whose attempt failed is offered again no sooner than this. A restart offers it at once. */
export const FINDING_RETRY_MS = 60 * 1000;

/** Items checked by one session at most. The rest are checked by the next run. */
export const MAX_ITEMS_PER_RUN = 8;
const SNOOZE_MS = 60 * 60 * 1000;

/** How a check session ended, and what it handed in. */
export interface CheckRun {
	ended: "finished" | "timed_out" | "over_budget" | "failed" | "refused";
	/** Why it failed or was refused. */
	detail?: string;
	verdicts: ReadonlyMap<string, HandedVerdict>;
	/** What the session did, for the record. Absent when it never ran. */
	trace?: CheckTrace;
}

export interface FollowupRunnerDeps {
	store: FollowupStore;
	limits: FollowupLimits;
	/**
	 * Runs one check session over these items. Resolves when it has ended. Calls `started` once the
	 * session exists, after it got its place under the cap on live sessions; never for a check that
	 * was refused before it started.
	 */
	runCheck(items: FollowupToCheck[], label: string, started: () => void): Promise<CheckRun>;
	/** Whether the front session is in a turn or being replaced. */
	frontBusy(): boolean;
	/** When the person last wrote in the main conversation. */
	lastPersonAt(): Date | undefined;
	/** Whether a model is configured, so a session can be created. */
	ready(): boolean;
	/** False only when nothing reached a receiving endpoint. */
	tell(report: FollowupReport, key: string): boolean;
	/**
	 * Whether the outbox holds or has sent a message about this finding: then the front session's
	 * answer to it reached the outbox and it is not offered again. Undefined while the outbox cannot
	 * be asked yet; nothing is offered until it can. Absent: never.
	 */
	delivered?(key: string): boolean | undefined;
	/** The time zone the person selected, for the times a checker and the front session read. Undefined: the daemon's clock. */
	timezone?: () => string | undefined;
	now?: () => Date;
	log?: (line: string) => void;
}

/** What the runtime decided to do at one moment. */
export type CheckPlan =
	| { run: Array<{ item: Followup; reason: CheckReason }> }
	| { wait: "nothing_due" | "no_model" | "checking" }
	| { wait: "person_talking" | "daily_cap"; items: string[] };

/** Why a check asked for now did not start. */
export type RunNowRefusal = "unknown_followup" | "not_active" | "checking" | "no_model";
export type SnoozeRefusal = Exclude<RunNowRefusal, "no_model">;

/**
 * Whether the person is in an exchange with the front session now: it is in a turn (or being
 * replaced), or the person wrote less than `recentMs` ago. Checks wait then, and so do the reviews
 * of finished tasks (review-runner.ts): the runtime's own work never competes with the person.
 */
export function personTalking(state: { now: Date; frontBusy: boolean; lastPersonAt: Date | undefined }, recentMs: number): boolean {
	const last = state.lastPersonAt?.getTime();
	return state.frontBusy || (last !== undefined && state.now.getTime() - last < recentMs);
}

/**
 * Which items to check now, and whether to check them now. Pure: the runner calls it on every
 * tick, the tests call it with any state they like.
 */
export function planChecks(
	items: readonly Followup[],
	state: { now: Date; frontBusy: boolean; lastPersonAt: Date | undefined; runsToday: number; ready: boolean; checking: boolean },
	limits: Pick<FollowupLimits, "idleMs" | "recentMs" | "dailyRuns">,
): CheckPlan {
	const now = state.now.getTime();
	const active = items.filter((item) => item.status === "active" && (!item.snoozedUntil || Date.parse(item.snoozedUntil) <= now));
	const due = active.filter((item) => new Date(item.nextDueAt).getTime() <= now);
	const last = state.lastPersonAt?.getTime();
	// Idle since the person last spoke: everything they have not had a fresh look at since then.
	const idle =
		last !== undefined && now - last >= limits.idleMs
			? // An item that backs off waits for its own time: a site that is down is not looked at again for being idle.
				active.filter((item) => !due.includes(item) && item.backoffMinutes === undefined && (!item.lastCheckedAt || new Date(item.lastCheckedAt).getTime() < last))
			: [];
	const chosen = [...due.map((item) => ({ item, reason: "due" as const })), ...idle.map((item) => ({ item, reason: "idle" as const }))].sort(
		(a, b) => new Date(a.item.nextDueAt).getTime() - new Date(b.item.nextDueAt).getTime(),
	);
	if (chosen.length === 0) return { wait: "nothing_due" };
	if (!state.ready) return { wait: "no_model" };
	if (state.checking) return { wait: "checking" };
	const ids = chosen.map(({ item }) => item.id);
	if (personTalking(state, limits.recentMs)) return { wait: "person_talking", items: ids };
	if (state.runsToday >= limits.dailyRuns) return { wait: "daily_cap", items: ids };
	return { run: chosen.slice(0, MAX_ITEMS_PER_RUN) };
}

/** An item as a check prompt carries it. */
function toCheck(item: Followup, reason: CheckReason, timezone: string | undefined): FollowupToCheck {
	return {
		id: item.id,
		title: item.title,
		goal: item.goal,
		check: item.check,
		endWhen: item.endWhen,
		reason,
		...(item.lastObservation && item.lastObservedAt ? { last: { observation: item.lastObservation, at: localTime(new Date(item.lastObservedAt), timezone) } } : {}),
		recent: item.history.slice(-3).map((entry) => ({ at: localTime(new Date(entry.at), timezone), verdict: entry.verdict, observation: entry.observation })),
	};
}

export class FollowupRunner {
	private readonly now: () => Date;
	private timer: ReturnType<typeof setInterval> | undefined;
	private checking: Promise<void> | undefined;
	private stopped = false;
	/** The last reason checks waited, so the log says it once and not on every tick. */
	private lastWait: string | undefined;
	/** A pending check already has its entries, even before its session starts. */
	private plannedIds = new Set<string>();
	/** The items a check session that really started is looking at now. Runtime state only: empty after a restart. */
	private readonly checkingIds = new Set<string>();
	private readonly checkingListeners = new Set<() => void>();
	/** Whether findings left in flight by the last process were looked at. */
	private recovered = false;

	constructor(private readonly deps: FollowupRunnerDeps) {
		this.now = deps.now ?? (() => new Date());
	}

	/** Starts looking for due items on a timer, once everything the runner asks about exists. */
	start(): void {
		// Findings that waited when the daemon stopped are handed over first.
		this.flush();
		if (this.timer || this.stopped || this.deps.limits.checkIntervalMs <= 0) return;
		this.timer = setInterval(() => this.tick(), this.deps.limits.checkIntervalMs);
		this.timer.unref?.();
	}

	/** Whether a check session is running now. */
	get busy(): boolean {
		return this.checking !== undefined;
	}

	/** Whether a check session that really started is looking at this item now. */
	isChecking(id: string): boolean {
		return this.checkingIds.has(id);
	}

	/** Called when items start or stop being checked. Returns a function that removes the listener. */
	onCheckingChange(listener: () => void): () => void {
		this.checkingListeners.add(listener);
		return () => this.checkingListeners.delete(listener);
	}

	private setChecking(ids: readonly string[], on: boolean): void {
		const changed = ids.filter((id) => this.checkingIds.has(id) !== on);
		if (changed.length === 0) return;
		for (const id of changed) {
			if (on) this.checkingIds.add(id);
			else this.checkingIds.delete(id);
		}
		for (const listener of this.checkingListeners) listener();
	}

	/** Findings waiting for the front session to be free. */
	get pendingReports(): number {
		return this.deps.store.pendingFindings().length;
	}

	/** Looks for due items, checks them when it may, and hands over what waits. Safe to call at any time. */
	tick(): void {
		if (this.stopped) return;
		this.flush();
		const now = this.now();
		const plan = planChecks(
			this.deps.store.list(),
			{
				now,
				frontBusy: this.deps.frontBusy(),
				lastPersonAt: this.deps.lastPersonAt(),
				runsToday: this.deps.store.runsOn(now),
				ready: this.deps.ready(),
				checking: this.checking !== undefined,
			},
			this.deps.limits,
		);
		if ("run" in plan) {
			this.lastWait = undefined;
			this.begin(plan.run);
			return;
		}
		if (plan.wait === "person_talking" || plan.wait === "daily_cap") {
			const key = plan.wait === "daily_cap" ? `cap ${this.deps.store.day(now)}` : "talking";
			if (this.lastWait !== key) {
				this.lastWait = key;
				this.deps.log?.(
					plan.wait === "daily_cap"
						? `follow-ups: the daily cap of ${this.deps.limits.dailyRuns} check runs is reached; ${plan.items.join(", ")} wait until tomorrow`
						: `follow-ups: ${plan.items.join(", ")} postponed while the person is talking to the assistant`,
				);
			}
			return;
		}
		if (plan.wait === "nothing_due") this.lastWait = undefined;
	}

	/**
	 * Checks one item now, because someone asked. It does not wait for the item to be due or for
	 * the conversation to be idle, and the daily cap does not refuse it, but it counts toward it.
	 */
	runNow(id: string): { started: true } | { refused: RunNowRefusal } {
		const item = this.deps.store.get(id);
		if (!item) return { refused: "unknown_followup" };
		if (item.status !== "active") return { refused: "not_active" };
		if (this.checking) return { refused: "checking" };
		if (!this.deps.ready()) return { refused: "no_model" };
		this.begin([{ item, reason: "now" }]);
		return { started: true };
	}

	/** Pause automatic checks for one hour without moving a later due time forward. */
	snooze(id: string): { item: Followup } | { refused: SnoozeRefusal } {
		const item = this.deps.store.get(id);
		if (!item) return { refused: "unknown_followup" };
		if (item.status !== "active") return { refused: "not_active" };
		if (this.plannedIds.has(id)) return { refused: "checking" };
		const now = this.now();
		return { item: this.deps.store.change(id, { snoozedUntil: new Date(now.getTime() + SNOOZE_MS) }, now) };
	}

	/** Waits for a running check to end. */
	async idle(): Promise<void> {
		await this.checking;
	}

	stop(): void {
		this.stopped = true;
		if (this.timer) clearInterval(this.timer);
	}

	/**
	 * Settles the findings the last process left with the front session: one whose message is in the
	 * outbox reached it and is removed; any other waits again (or is given up past the attempt limit).
	 * Once per process, before anything is offered. False while the outbox cannot be asked yet.
	 */
	recover(): boolean {
		if (this.recovered) return true;
		try {
			for (const { key, offeredAt } of this.deps.store.pendingFindings()) {
				if (!offeredAt) continue;
				const sent = this.deps.delivered ? this.deps.delivered(key) : false;
				if (sent === undefined) return false;
				if (sent) this.deps.store.settleFinding(key);
				else this.giveBack(key, undefined);
			}
		} catch {
			this.deps.log?.("follow-ups: could not look at the findings left with the front session");
			return false;
		}
		this.recovered = true;
		return true;
	}

	/** The front session's answer to a finding is durable: it reached the outbox, or it was a deliberate silence. */
	settled(key: string, notification?: FollowupCheck["notification"]): void {
		this.deps.store.settleFinding(key, notification);
	}

	/** The front session's turn with this finding failed or ended without an answer: it is offered again later, up to the attempt limit. */
	failed(key: string): void {
		this.giveBack(key, new Date(this.now().getTime() + FINDING_RETRY_MS));
	}

	private giveBack(key: string, retryAt: Date | undefined): void {
		if (this.deps.store.returnFinding(key, retryAt) === "given_up") {
			this.deps.log?.(`follow-ups: gave up handing ${key} to the front session; its check shows the notification as unconfirmed`);
		}
	}

	/**
	 * Offers waiting findings oldest first. Each is marked in flight on disk before it is handed
	 * over, and stays there until its outcome is durable; only a definite no-receiver result undoes
	 * the attempt.
	 */
	flush(): void {
		if (this.stopped || !this.deps.ready() || !this.recover()) return;
		const now = this.now();
		for (const { key, attempts, offeredAt, retryAt } of this.deps.store.pendingFindings()) {
			if (offeredAt || (retryAt && Date.parse(retryAt) > now.getTime())) continue;
			if (this.deps.frontBusy()) return;
			try {
				// A message already in the outbox is not said twice.
				if (attempts && this.deps.delivered?.(key)) {
					this.deps.store.settleFinding(key);
					continue;
				}
				const finding = this.deps.store.offerFinding(key, now);
				if (!finding) continue;
				let told: boolean;
				try {
					told = this.deps.tell(finding.report, key);
				} catch {
					// Whether it reached the front session is not known: a later attempt, guarded by the outbox key.
					this.failed(key);
					throw new Error("handoff failed");
				}
				if (!told) {
					this.deps.store.releaseUnsentFinding(key);
					return;
				}
			} catch {
				// Neither a refused disk write nor a failed handoff should escape the timer or disclose internal data.
				this.deps.log?.("follow-ups: could not hand a finding to the front session");
				return;
			}
		}
	}

	private begin(entries: Array<{ item: Followup; reason: CheckReason }>): void {
		this.plannedIds = new Set(entries.map(({ item }) => item.id));
		const run = this.check(entries).catch((error: unknown) => this.deps.log?.(`follow-ups: the check failed: ${error instanceof Error ? error.message : String(error)}`));
		this.checking = run.finally(() => {
			this.plannedIds.clear();
			this.checking = undefined;
		});
	}

	private async check(entries: Array<{ item: Followup; reason: CheckReason }>): Promise<void> {
		const ids = entries.map(({ item }) => item.id);
		const label = `follow-up check ${ids.join(",")}`;
		this.deps.log?.(`follow-ups: checking ${entries.map(({ item, reason }) => `${item.id} (${reason})`).join(", ")}`);
		try {
			const result = await this.deps.runCheck(
				entries.map(({ item, reason }) => toCheck(item, reason, this.deps.timezone?.())),
				label,
				() => this.setChecking(ids, true),
			);
			this.record(entries, result);
		} finally {
			// Once the verdicts are recorded, or the check ended without any.
			this.setChecking(ids, false);
		}
	}

	private record(entries: Array<{ item: Followup; reason: CheckReason }>, result: CheckRun): void {
		if (result.ended === "refused") {
			// It never ran. The items stay due and the next tick tries again; it does not count against the cap.
			this.deps.log?.(`follow-ups: the check did not start: ${result.detail ?? "refused"}`);
			return;
		}
		const now = this.now();
		this.deps.store.countRun(now);
		if (result.ended !== "finished") this.deps.log?.(`follow-ups: the check ended early (${result.ended}${result.detail ? `: ${result.detail}` : ""})`);
		for (const { item, reason } of entries) {
			const current = this.deps.store.get(item.id);
			if (!current || current.status !== "active") continue;
			// A person can edit a follow-up while the checker is using the old brief.
			// Don't end the new watch or move its next check using that old verdict.
			if (!sameWatch(current, item) || current.everyMinutes !== item.everyMinutes || current.nextDueAt !== item.nextDueAt) {
				this.deps.log?.(`follow-ups: discarded an outdated check for ${item.id} after its plan changed`);
				continue;
			}
			const handed = result.verdicts.get(item.id);
			// A check that ended without a verdict for an item did not find out: unknown, never unchanged.
			const outcome = handed ?? {
				verdict: "unknown" as const,
				observation: `The check ended without a verdict for this item (${result.ended}${result.detail ? `: ${result.detail}` : ""}).`,
			};
			this.deps.store.record(item.id, { ...outcome, reason, trace: result.trace }, now, this.deps.limits.unknownLimit, (effect) => finding(effect, now, outcome.observation, this.deps.timezone?.()));
		}
		this.flush();
	}
}

/** What the front session is told about a verdict worth its attention. */
function finding(effect: Exclude<VerdictEffect, { tell: "nothing" }>, now: Date, observation: string, timezone: string | undefined): FollowupReport {
	const latest = effect.item.history[effect.item.history.length - 1];
	return {
		id: effect.item.id,
		title: effect.item.title,
		goal: effect.item.goal,
		endWhen: effect.item.endWhen,
		outcome: effect.tell,
		checkedAt: localTime(now, timezone),
		observation: latest?.observation ?? observation,
		...(latest?.note ? { note: latest.note } : {}),
		evidence: latest?.evidence ?? [],
		...(effect.tell !== "unknown" && effect.previous ? { previous: { observation: effect.previous.observation, at: localTime(new Date(effect.previous.at), timezone) } } : {}),
		...(effect.tell === "unknown" ? { unknownCount: effect.item.unknownStreak } : {}),
	};
}
