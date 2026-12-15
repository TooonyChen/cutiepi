// Triggers: what starts background work without the user asking in that moment.
// A cron pattern, one moment in time, or an HTTP POST. The schedule itself is
// kept by croner. No Pi imports here.

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Cron } from "croner";
import { IANA_TIMEZONE_HINT, namedTimezone } from "./timezone.ts";

export type TriggerKind = "cron" | "at" | "webhook";

export interface Trigger {
	name: string;
	kind: TriggerKind;
	/** cron: a five-field cron pattern in timezone (daemon local time if omitted). at: a local date and time such as 2026-12-13T09:00. */
	schedule?: string;
	/** Cron only. IANA time zone, for example Pacific/Auckland. */
	timezone?: string;
	/** What the background session is asked to do on every firing. */
	brief: string;
	/** A few words that name the trigger for the person. The brief is the instruction, not a name. */
	title?: string;
	/** A firing closer than this to the last one that started work is dropped. */
	minIntervalS: number;
	/** webhook only: the caller has to present this. */
	secret?: string;
	createdAt: string;
	lastFiredAt?: string;
	/** Firings that started work, and firings that were dropped. */
	fired: number;
	dropped: number;
}

export interface TriggerInput {
	name: string;
	kind: TriggerKind;
	schedule?: string;
	timezone?: string;
	brief: string;
	/** One line of at most TITLE_MAX_CHARS characters. Empty or absent: no title. */
	title?: string;
	minIntervalS?: number;
}

export class TriggerError extends Error {}

function cronTimezone(value: string | undefined, kind: TriggerKind): string | undefined {
	if (value === undefined) return undefined;
	if (kind !== "cron") throw new TriggerError("A timezone can only be set on a recurring cron trigger.");
	const zone = namedTimezone(value);
	if (!zone) throw new TriggerError(IANA_TIMEZONE_HINT);
	return zone;
}

/**
 * A schedule spaces its own firings, so only a webhook gets a minimum distance by
 * default: whoever calls it decides how often, and that may be far too often.
 */
export const WEBHOOK_MIN_INTERVAL_S = 300;
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A title names the thing in a few words; anything longer is an instruction and belongs in the brief. */
export const TITLE_MAX_CHARS = 40;

/** The title as stored: trimmed, undefined when empty. Throws TriggerError when it is not one short line. */
export function triggerTitle(raw: string | undefined): string | undefined {
	const title = raw?.trim();
	if (!title) return undefined;
	if (/[\r\n]/.test(title)) throw new TriggerError("The title must be one line.");
	const length = [...title].length;
	if (length > TITLE_MAX_CHARS) {
		throw new TriggerError(`The title is ${length} characters; at most ${TITLE_MAX_CHARS} are allowed. Name the thing in a few words and leave the details to the brief.`);
	}
	return title;
}

/** Triggers on disk. The file holds webhook secrets, so only the owner can read it. */
export class TriggerStore {
	private triggers: Trigger[] = [];

	constructor(private readonly file: string) {
		if (existsSync(file)) {
			const parsed = JSON.parse(readFileSync(file, "utf8")) as { triggers?: Partial<Trigger>[] };
			let completed = false;
			for (const raw of parsed.triggers ?? []) {
				if (!raw.name || !raw.kind || !raw.brief) continue;
				// A webhook written into the file by hand gets its secret here.
				if (raw.kind === "webhook" && !raw.secret) completed = true;
				this.triggers.push({
					name: raw.name,
					kind: raw.kind,
					...(raw.schedule ? { schedule: raw.schedule } : {}),
					...(raw.kind === "cron" && raw.timezone !== undefined ? { timezone: raw.timezone } : {}),
					brief: raw.brief,
					// A file written before titles existed has none, and a hand-written title is kept as it is.
					...(typeof raw.title === "string" && raw.title.trim() ? { title: raw.title.trim() } : {}),
					minIntervalS: raw.minIntervalS ?? (raw.kind === "webhook" ? WEBHOOK_MIN_INTERVAL_S : 0),
					...(raw.kind === "webhook" ? { secret: raw.secret ?? randomBytes(24).toString("hex") } : {}),
					createdAt: raw.createdAt ?? new Date().toISOString(),
					...(raw.lastFiredAt ? { lastFiredAt: raw.lastFiredAt } : {}),
					fired: raw.fired ?? 0,
					dropped: raw.dropped ?? 0,
				});
			}
			if (completed) this.save(this.triggers);
		}
	}

	list(): Trigger[] {
		return this.triggers.map((trigger) => ({ ...trigger }));
	}

	get(name: string): Trigger | undefined {
		const found = this.triggers.find((trigger) => trigger.name === name);
		return found ? { ...found } : undefined;
	}

	put(trigger: Trigger): void {
		this.save([...this.triggers.filter((other) => other.name !== trigger.name), { ...trigger }]);
	}

	remove(name: string): boolean {
		const next = this.triggers.filter((trigger) => trigger.name !== name);
		if (next.length === this.triggers.length) return false;
		this.save(next);
		return true;
	}

	private save(next: Trigger[]): void {
		const temporary = `${this.file}.tmp`;
		writeFileSync(temporary, `${JSON.stringify({ triggers: next }, null, 2)}\n`, { mode: 0o600 });
		chmodSync(temporary, 0o600);
		renameSync(temporary, this.file);
		// Only a committed snapshot can be observed or used by a scheduled callback.
		this.triggers = next;
	}
}

export type FiringDecision = "fire" | "still running" | "too soon";

/**
 * Whether a firing starts work. One firing at a time per trigger, and a minimum
 * distance between two, so a trigger that fires ten times in a row starts one task.
 */
export function firingDecision(trigger: Pick<Trigger, "lastFiredAt" | "minIntervalS">, now: Date, running: boolean): FiringDecision {
	if (running) return "still running";
	if (trigger.lastFiredAt && now.getTime() - new Date(trigger.lastFiredAt).getTime() < trigger.minIntervalS * 1000) return "too soon";
	return "fire";
}

export type FireOutcome = "started" | "unknown trigger" | `dropped: ${string}`;

export interface TriggerRunnerDeps {
	store: TriggerStore;
	/** Starts the background work of one firing. Rejects when it could not be started. */
	start(trigger: Trigger, payload: string | undefined): Promise<void>;
	/** Whether work started by this trigger is still going on. */
	isRunning(name: string): boolean;
	/** Invalidate schedule views only after a change has been committed. */
	onChange?: () => void;
	now?: () => Date;
	log?: (line: string) => void;
}

export class TriggerRunner {
	private readonly jobs = new Map<string, Cron>();
	/** One identity per configuration, independent of updates to the counters on disk. */
	private readonly versions = new Map<string, symbol>();
	private readonly now: () => Date;
	private stopped = false;
	private changeQueued = false;

	constructor(private readonly deps: TriggerRunnerDeps) {
		this.now = deps.now ?? (() => new Date());
		for (const trigger of deps.store.list()) {
			try {
				this.schedule(trigger, true);
			} catch (error) {
				if (trigger.kind !== "cron" || trigger.timezone === undefined) throw error;
				// A malformed hand-edited zoned schedule must not run silently in local time.
				deps.log?.(`trigger ${trigger.name} was not scheduled: ${String(error)}`);
			}
		}
	}

	list(): Trigger[] {
		return this.deps.store.list();
	}

	/** UTC instant from the running Croner job. Never persisted or recomputed on a client. */
	nextRunAt(name: string): string | undefined {
		const job = this.jobs.get(name);
		return job?.getPattern() ? job.nextRun(this.now())?.toISOString() : undefined;
	}

	/** Creates a trigger, or replaces the one with the same name. */
	set(input: TriggerInput): Trigger {
		if (!NAME.test(input.name)) throw new TriggerError("The name must be 1 to 40 lowercase letters, digits or hyphens.");
		if (!input.brief.trim()) throw new TriggerError("The brief is empty.");
		const title = triggerTitle(input.title);
		const minIntervalS = input.minIntervalS ?? (input.kind === "webhook" ? WEBHOOK_MIN_INTERVAL_S : 0);
		if (!Number.isFinite(minIntervalS) || minIntervalS < 0) throw new TriggerError("The minimum interval must be zero or more.");

		const schedule = input.schedule?.trim();
		const timezone = cronTimezone(input.timezone, input.kind);
		if (input.kind === "cron") {
			if (!schedule || schedule.split(/\s+/).length !== 5) {
				throw new TriggerError('A cron trigger needs a five-field pattern: minute hour day month weekday, for example "0 9 * * *".');
			}
			try {
				new Cron(schedule, { paused: true, ...(timezone ? { timezone } : {}) }).stop();
			} catch (error) {
				throw new TriggerError(`The cron pattern is not valid: ${error instanceof Error ? error.message : String(error)}`);
			}
		} else if (input.kind === "at") {
			const when = schedule ? new Date(schedule) : undefined;
			if (!when || Number.isNaN(when.getTime())) throw new TriggerError("A one-off trigger needs a date and time such as 2026-12-13T09:00.");
			if (when.getTime() <= this.now().getTime()) {
				throw new TriggerError(`That time is in the past. It is now ${localTime(this.now())}.`);
			}
		}

		const existing = this.deps.store.get(input.name);
		const trigger: Trigger = {
			name: input.name,
			kind: input.kind,
			...(input.kind !== "webhook" && schedule ? { schedule } : {}),
			...(timezone ? { timezone } : {}),
			brief: input.brief.trim(),
			// Setting a trigger replaces it whole: no title given means none.
			...(title ? { title } : {}),
			minIntervalS,
			...(input.kind === "webhook" ? { secret: existing?.secret ?? randomBytes(24).toString("hex") } : {}),
			createdAt: existing?.createdAt ?? this.now().toISOString(),
			fired: existing?.fired ?? 0,
			dropped: existing?.dropped ?? 0,
		};
		this.deps.store.put(trigger);
		this.schedule(trigger, false);
		this.changed();
		return trigger;
	}

	remove(name: string): boolean {
		// A refused disk write leaves the saved trigger and its running timer alone.
		const removed = this.deps.store.remove(name);
		this.jobs.get(name)?.stop();
		this.jobs.delete(name);
		this.versions.delete(name);
		if (removed) this.changed();
		return removed;
	}

	/** One firing: from the schedule, from a webhook, or by hand. */
	async fire(name: string, payload?: string): Promise<FireOutcome> {
		const trigger = this.deps.store.get(name);
		if (!trigger || this.stopped) return "unknown trigger";
		const version = this.versions.get(name);
		const decision = firingDecision(trigger, this.now(), this.deps.isRunning(name));
		if (decision !== "fire") {
			this.deps.store.put({ ...trigger, dropped: trigger.dropped + 1 });
			this.changed();
			return `dropped: ${decision}`;
		}
		// Recorded before the work starts, so firings that arrive while it starts are dropped too.
		this.deps.store.put({ ...trigger, lastFiredAt: this.now().toISOString(), fired: trigger.fired + 1 });
		this.changed();
		try {
			await this.deps.start(trigger, payload);
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			this.deps.log?.(`trigger ${name} could not start its task: ${reason}`);
			return `dropped: ${reason}`;
		} finally {
			// A one-off has done its job, whether or not the work could be started.
			// An edit accepted while it was starting still owns its own scheduled run.
			if (trigger.kind === "at" && this.versions.get(name) === version) this.remove(name);
		}
		return "started";
	}

	/** A webhook firing. The same answer for a wrong name and a wrong secret. */
	async fireWebhook(name: string, secret: string, payload: string): Promise<FireOutcome | "refused"> {
		const trigger = this.deps.store.get(name);
		if (!trigger || trigger.kind !== "webhook" || !trigger.secret || !sameSecret(trigger.secret, secret)) return "refused";
		return this.fire(name, payload);
	}

	stop(): void {
		this.stopped = true;
		for (const job of this.jobs.values()) job.stop();
		this.jobs.clear();
	}

	private changed(): void {
		if (!this.deps.onChange || this.changeQueued) return;
		this.changeQueued = true;
		// A burst of writes needs one invalidation; a listener cannot change their result.
		queueMicrotask(() => {
			this.changeQueued = false;
			if (this.stopped) return;
			try {
				this.deps.onChange?.();
			} catch (error) {
				try { this.deps.log?.(`trigger change notification failed: ${String(error)}`); } catch { /* Logging does not undo a commit. */ }
			}
		});
	}

	private schedule(trigger: Trigger, atStartup: boolean): void {
		this.jobs.get(trigger.name)?.stop();
		this.jobs.delete(trigger.name);
		const version = Symbol();
		this.versions.set(trigger.name, version);
		if (trigger.kind === "webhook" || !trigger.schedule) return;
		const run = () => {
			// A due callback already queued before an edit must not fire the new configuration.
			if (this.versions.get(trigger.name) !== version) return;
			this.fire(trigger.name).catch((error: unknown) => this.deps.log?.(`trigger ${trigger.name} failed: ${String(error)}`));
		};
		if (trigger.kind === "at") {
			const when = new Date(trigger.schedule);
			if (when.getTime() <= this.now().getTime()) {
				// The moment passed while the daemon was down. A reminder that is late beats one that never comes.
				if (atStartup) setTimeout(run, 0);
				return;
			}
			this.jobs.set(trigger.name, new Cron(when, { unref: true }, run));
			return;
		}
		const timezone = cronTimezone(trigger.timezone, trigger.kind);
		this.jobs.set(trigger.name, new Cron(trigger.schedule, { unref: true, ...(timezone ? { timezone } : {}) }, run));
	}
}

function sameSecret(expected: string, given: string): boolean {
	// Length is not a secret here: every secret this module creates has the same length.
	if (expected.length !== given.length) return false;
	let difference = 0;
	for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ given.charCodeAt(i);
	return difference === 0;
}

/** Local date and time as "2026-12-13T09:05 (Saturday)", for a model to read. */
export function localTime(date: Date, timezone?: string): string {
	if (timezone) {
		const parts = new Intl.DateTimeFormat("en-US", {
			timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
			hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "long", timeZoneName: "shortOffset",
		}).formatToParts(date);
		const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
		return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")} (${part("weekday")}, ${timezone}, ${part("timeZoneName")})`;
	}
	const pad = (value: number) => String(value).padStart(2, "0");
	const day = date.toLocaleDateString("en-US", { weekday: "long" });
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())} (${day})`;
}
