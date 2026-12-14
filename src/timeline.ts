// The conversation as the user saw it: what they wrote, what the assistant said to
// them, and errors they were shown. A client that connects later reads it from here.
// One JSON line per entry, append only. No Pi imports here.

import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from "node:fs";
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
	private size = 0;
	private needsSeparator = false;
	private uncertain: { entry: TimelineEntry; bytes: Buffer } | undefined;

	constructor(
		private readonly file: string,
		private readonly now: () => Date = () => new Date(),
	) {
		mkdirSync(dirname(file), { recursive: true });
		if (!existsSync(file)) return;
		const saved = readFileSync(file);
		this.size = saved.length;
		// Keep a tail without a newline separate from the next successful append.
		this.needsSeparator = saved.length > 0 && saved.at(-1) !== 0x0a;
		for (const line of saved.toString("utf8").split("\n")) {
			if (!line.trim()) continue;
			try {
				this.remember(JSON.parse(line) as TimelineEntry);
			} catch {
				// A line cut short by a crash. Everything before it is intact.
			}
		}
	}

	get lastId(): number {
		return this.entries[this.entries.length - 1]?.id ?? 0;
	}

	append(entry: { role: TimelineEntry["role"]; text: string; key?: string }): TimelineEntry {
		this.reconcile();
		const known = entry.key ? this.byKey.get(entry.key) : undefined;
		if (known) return known;
		const added: TimelineEntry = { id: this.lastId + 1, at: this.now().toISOString(), role: entry.role, text: entry.text, ...(entry.key ? { key: entry.key } : {}) };
		const separator = this.needsSeparator ? "\n" : "";
		const bytes = Buffer.from(`${separator}${JSON.stringify(added)}\n`);
		this.uncertain = { entry: added, bytes };
		appendFileSync(this.file, bytes, { mode: 0o600 });
		this.uncertain = undefined;
		this.size += bytes.length;
		this.needsSeparator = false;
		this.remember(added);
		return added;
	}

	private remember(entry: TimelineEntry): void {
		this.entries.push(entry);
		if (entry.key) this.byKey.set(entry.key, entry);
	}

	/** A failed append can still have written a complete record. Inspect only its possible bytes. */
	private reconcile(): void {
		if (!this.uncertain) return;
		const { entry, bytes } = this.uncertain;
		const written = this.readWrittenPrefix(bytes);
		// Only the final newline is optional; any shorter prefix is a torn record.
		if (written >= bytes.length - 1) this.remember(entry);
		if (written > 0) this.needsSeparator = bytes[written - 1] !== 0x0a;
		this.size += written;
		this.uncertain = undefined;
	}

	private readWrittenPrefix(attempt: Buffer): number {
		let fd: number;
		try {
			fd = openSync(this.file, "r");
		} catch (error) {
			if (this.size === 0 && (error as NodeJS.ErrnoException)?.code === "ENOENT") return 0;
			throw error;
		}
		try {
			const length = fstatSync(fd).size - this.size;
			// Refuse to allocate a new ID if this is no longer the same append-only file.
			if (length < 0 || length > attempt.length) throw new Error("Timeline changed during an interrupted append.");
			const suffix = Buffer.alloc(length);
			for (let read = 0; read < length; ) {
				const count = readSync(fd, suffix, read, length - read, this.size + read);
				if (count === 0) throw new Error("Timeline append could not be read completely.");
				read += count;
			}
			if (!suffix.equals(attempt.subarray(0, length))) throw new Error("Timeline changed during an interrupted append.");
			return length;
		} finally {
			closeSync(fd);
		}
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
