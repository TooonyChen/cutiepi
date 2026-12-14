// The outbox: every message to the user passes through here. A reply to something
// the user just said goes straight out. A message nobody asked for in that moment
// is held during quiet hours and dropped when it repeats. Messages wait on disk
// until a channel takes them. No Pi imports here.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { IANA_TIMEZONE_HINT, namedTimezone } from "./timezone.ts";

export interface QuietHours {
	/** Minutes after local midnight. The period may run past midnight. */
	start: number;
	end: number;
	/** Omitted: the computer running the daemon provides the clock. */
	timezone?: string;
}

/** Reads "23:00-08:00". Returns undefined for "off", an empty value, or a period of no length. */
export function parseQuietHours(value: string, timezone?: string | null): QuietHours | undefined {
	const text = value.trim().toLowerCase();
	if (!text || text === "off") return undefined;
	const match = text.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
	if (!match) throw new Error(`Quiet hours must look like 23:00-08:00 or be "off", got "${value}".`);
	const [startHour, startMinute, endHour, endMinute] = match.slice(1).map(Number) as [number, number, number, number];
	if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59) throw new Error(`Quiet hours "${value}" are not valid times.`);
	const start = startHour * 60 + startMinute;
	const end = endHour * 60 + endMinute;
	if (start === end) return undefined;
	if (timezone == null) return { start, end };
	const zone = namedTimezone(timezone);
	if (!zone) throw new Error(IANA_TIMEZONE_HINT);
	return { start, end, timezone: zone };
}

/** When the quiet period that contains `now` ends, or undefined when `now` is outside it. */
export function quietUntil(quiet: QuietHours | undefined, now: Date): Date | undefined {
	if (!quiet) return undefined;
	const inside = (minute: number) => quiet.start < quiet.end ? minute >= quiet.start && minute < quiet.end : minute >= quiet.start || minute < quiet.end;
	if (quiet.timezone) {
		const clock = new Intl.DateTimeFormat("en-GB", { timeZone: quiet.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
		const wallMinute = (at: number) => {
			let minute = 0;
			for (const part of clock.formatToParts(at)) {
				if (part.type === "hour") minute += 60 * Number(part.value);
				if (part.type === "minute") minute += Number(part.value);
			}
			return minute;
		};
		const at = now.getTime();
		if (!inside(wallMinute(at))) return undefined;
		// Follow real minutes, not fixed cron occurrences. Spring gaps end at the first
		// outside minute; repeated fall minutes each have their own quiet interval.
		const step = 60_000;
		const first = (Math.floor(at / step) + 1) * step;
		const limit = first + 2 * 24 * 60 * step;
		for (let next = first; next < limit; next += step) {
			if (!inside(wallMinute(next))) return new Date(next);
		}
		// Even a repeated civil day is covered above; don't send early on an anomalous clock.
		return new Date(limit);
	}
	// Preserve the daemon-local Date behavior, including its DST disambiguation.
	if (!inside(now.getHours() * 60 + now.getMinutes())) return undefined;
	const end = new Date(now);
	end.setHours(Math.floor(quiet.end / 60), quiet.end % 60, 0, 0);
	if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1);
	return end;
}

export interface OutboxMessage {
	text: string;
	/**
	 * true: the user is waiting for this (a reply, or the result of something they asked for).
	 * false: nobody asked for it in this moment, so quiet hours and the duplicate rules apply.
	 */
	urgent: boolean;
	/** What the message is about, for messages that are not urgent. A trigger name. */
	key?: string;
	/** A message with the same key sent less than this long ago makes this one a duplicate. */
	keyWindowMs?: number;
}

export type SubmitOutcome = "queued" | "held" | "duplicate";

/** The same object identifies one pending message on every attempt in this process. */
export interface OutboxDelivery {
	readonly id: number;
	readonly text: string;
}

interface Pending extends OutboxDelivery {
	hash: string;
	key?: string;
	createdAt: string;
	/** Held until then (quiet hours). */
	notBefore?: string;
	attempts: number;
	/** `onDue` has been called for it. */
	announced?: boolean;
}

interface Sent {
	hash: string;
	key?: string;
	at: string;
}

interface OutboxFile {
	nextId: number;
	pending: Pending[];
	sent: Sent[];
}

export interface OutboxDeps {
	file: string;
	quietHours?: QuietHours | undefined;
	/**
	 * Hands one message to the channels. Resolves to false when no channel took it. `attempt`
	 * starts at 1. `message` is the same object on each attempt for one pending message.
	 */
	deliver(message: OutboxDelivery, attempt: number): Promise<boolean>;
	/**
	 * Called once for every message when it is free to go: at once, or when its quiet
	 * hours end. This is the moment the assistant has said it, whether or not a channel
	 * is there to take it.
	 */
	onDue?(message: OutboxDelivery): void;
	now?: () => Date;
	log?: (line: string) => void;
}

/** The same words sent again within this time are a duplicate. */
const SAME_TEXT_WINDOW_MS = 24 * 60 * 60 * 1000;

const hashOf = (text: string) => createHash("sha256").update(text.trim().replace(/\s+/g, " ").toLowerCase()).digest("hex");

export class Outbox {
	private data: OutboxFile = { nextId: 1, pending: [], sent: [] };
	private readonly now: () => Date;
	private flushing: Promise<void> | undefined;
	private quietHours: QuietHours | undefined;

	constructor(private readonly deps: OutboxDeps) {
		this.now = deps.now ?? (() => new Date());
		this.quietHours = deps.quietHours;
		if (existsSync(deps.file)) this.data = JSON.parse(readFileSync(deps.file, "utf8")) as OutboxFile;
	}

	/** New quiet hours apply from the next message on. Messages already held keep their time. */
	setQuietHours(quietHours: QuietHours | undefined): void {
		this.quietHours = quietHours;
	}

	pending(): readonly Readonly<Pending>[] {
		return this.data.pending;
	}

	/**
	 * Whether a message about this key waits here or was handed over in the last day. A message
	 * about several subjects carries their keys joined by "+".
	 */
	carries(key: string): boolean {
		const about = (entry: { key?: string }) => entry.key !== undefined && entry.key.split("+").includes(key);
		return this.data.pending.some(about) || this.data.sent.some(about);
	}

	submit(message: OutboxMessage): SubmitOutcome {
		const text = message.text.trim();
		const now = this.now();
		const hash = hashOf(text);
		let outcome: SubmitOutcome = "queued";
		const entry: Pending = { id: this.data.nextId, text, hash, createdAt: now.toISOString(), attempts: 0 };
		let pending = this.data.pending;

		if (!message.urgent) {
			const since = (iso: string) => now.getTime() - new Date(iso).getTime();
			const key = message.key;
			if (key) entry.key = key;
			const heldForKey = key ? this.data.pending.find((other) => other.key === key && other.notBefore) : undefined;
			const sameText =
				this.data.sent.some((sent) => sent.hash === hash && since(sent.at) < SAME_TEXT_WINDOW_MS) ||
				this.data.pending.some((other) => other.hash === hash && other !== heldForKey);
			const sameKey =
				key !== undefined &&
				(this.data.sent.some((sent) => sent.key === key && since(sent.at) < (message.keyWindowMs ?? 0)) ||
					this.data.pending.some((other) => other.key === key && !other.notBefore));
			if (sameText || sameKey) {
				// Keep numbering of intentional duplicates unchanged.
				this.data.nextId++;
				this.deps.log?.(`outbox: dropped a duplicate${key ? ` about ${key}` : ""}`);
				return "duplicate";
			}
			const until = quietUntil(this.quietHours, now);
			if (until) {
				entry.notBefore = until.toISOString();
				outcome = "held";
				// Only the newest word on a subject is worth reading in the morning.
				if (heldForKey) pending = pending.filter((other) => other !== heldForKey);
			}
		}

		// Publish the new queue only after its write commits; retain existing entry identities.
		this.save({ ...this.data, nextId: entry.id + 1, pending: [...pending, entry] });
		void this.flush();
		return outcome;
	}

	/** Hands over what is due, oldest first. Safe to call at any time and from anywhere. */
	flush(): Promise<void> {
		const active = this.flushing;
		if (active) {
			// A blocked transport must not delay saying a newly due message.
			try {
				this.announceDue(this.now());
			} catch (error) {
				return this.observeFlush(Promise.reject(error));
			}
			return active;
		}
		const pending = this.run().finally(() => {
			this.flushing = undefined;
		});
		this.flushing = pending;
		return this.observeFlush(pending);
	}

	/** Timer and submit callers can discard this promise; explicit callers still see the rejection. */
	private observeFlush(pending: Promise<void>): Promise<void> {
		void pending.catch((error: unknown) => {
			try {
				this.deps.log?.(`outbox: flush failed: ${error instanceof Error ? error.message : String(error)}`);
			} catch {
				// A failed diagnostic must not reject another discarded promise.
			}
		});
		return pending;
	}

	private announceDue(now: Date): void {
		let announced = false;
		for (const entry of this.data.pending) {
			if (entry.announced || (entry.notBefore && new Date(entry.notBefore).getTime() > now.getTime())) continue;
			this.deps.onDue?.(entry);
			entry.announced = true;
			announced = true;
		}
		if (announced) this.save();
	}

	private async run(): Promise<void> {
		for (;;) {
			const now = this.now();
			this.announceDue(now);
			const next = this.data.pending.find((entry) => !entry.notBefore || new Date(entry.notBefore).getTime() <= now.getTime());
			if (!next) return;
			next.attempts++;
			let taken = false;
			try {
				taken = await this.deps.deliver(next, next.attempts);
			} catch (error) {
				this.deps.log?.(`outbox: delivery failed: ${error instanceof Error ? error.message : String(error)}`);
			}
			if (!taken) {
				// Nobody is listening. The message stays, and so does everything behind it.
				this.save();
				return;
			}
			this.data.pending = this.data.pending.filter((entry) => entry !== next);
			this.data.sent.push({ hash: next.hash, ...(next.key ? { key: next.key } : {}), at: this.now().toISOString() });
			const cutoff = this.now().getTime() - SAME_TEXT_WINDOW_MS;
			this.data.sent = this.data.sent.filter((sent) => new Date(sent.at).getTime() >= cutoff);
			this.save();
		}
	}

	private save(next = this.data): void {
		const temporary = `${this.deps.file}.tmp`;
		writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
		renameSync(temporary, this.deps.file);
		this.data = next;
	}
}
