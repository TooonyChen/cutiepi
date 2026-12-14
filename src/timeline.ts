// The conversation as the user saw it: what they wrote, what the assistant said to
// them, and errors they were shown. A client that connects later reads it from here.
// One JSON line per entry, append only. No Pi imports here.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export interface TimelineEntry {
	/** Counts up from 1. A client uses it to tell what it already has. */
	id: number;
	at: string;
	role: "user" | "assistant" | "error";
	text: string;
	/** Names the thing this entry came from, so that recording it twice gives the same entry. */
	key?: string;
}

export class Timeline {
	private readonly entries: TimelineEntry[] = [];
	private readonly byKey = new Map<string, TimelineEntry>();
	private needsSeparator = false;

	constructor(
		private readonly file: string,
		private readonly now: () => Date = () => new Date(),
	) {
		mkdirSync(dirname(file), { recursive: true });
		if (!existsSync(file)) return;
		const saved = readFileSync(file, "utf8");
		// Keep a tail without a newline separate from the next successful append.
		this.needsSeparator = saved.length > 0 && !saved.endsWith("\n");
		for (const line of saved.split("\n")) {
			if (!line.trim()) continue;
			try {
				const entry = JSON.parse(line) as TimelineEntry;
				this.entries.push(entry);
				if (entry.key) this.byKey.set(entry.key, entry);
			} catch {
				// A line cut short by a crash. Everything before it is intact.
			}
		}
	}

	get lastId(): number {
		return this.entries[this.entries.length - 1]?.id ?? 0;
	}

	append(entry: { role: TimelineEntry["role"]; text: string; key?: string }): TimelineEntry {
		const known = entry.key ? this.byKey.get(entry.key) : undefined;
		if (known) return known;
		const added: TimelineEntry = { id: this.lastId + 1, at: this.now().toISOString(), role: entry.role, text: entry.text, ...(entry.key ? { key: entry.key } : {}) };
		const separator = this.needsSeparator ? "\n" : "";
		// If this write throws after writing a prefix, the next attempt also starts a new line.
		this.needsSeparator = true;
		appendFileSync(this.file, `${separator}${JSON.stringify(added)}\n`, { mode: 0o600 });
		this.needsSeparator = false;
		this.entries.push(added);
		if (added.key) this.byKey.set(added.key, added);
		return added;
	}

	/** Up to `limit` entries, oldest first: the newest ones, or the ones just before `before`, or the ones after `after`. */
	page(options: { limit: number; before?: number; after?: number }): { entries: TimelineEntry[]; hasMore: boolean } {
		const limit = Math.max(1, Math.min(options.limit, 500));
		if (options.after !== undefined) {
			const after = options.after;
			const newer = this.entries.filter((entry) => entry.id > after);
			return { entries: newer.slice(0, limit), hasMore: newer.length > limit };
		}
		const before = options.before;
		const older = before === undefined ? this.entries : this.entries.filter((entry) => entry.id < before);
		return { entries: older.slice(-limit), hasMore: older.length > limit };
	}
}
