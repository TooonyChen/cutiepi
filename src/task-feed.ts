// Live updates of task conversations, for the clients that follow a task. When something
// happens in a followed task, its conversation is read again and every entry that is new
// or has changed since it was last sent goes out. Clients that follow nothing hear
// nothing of this. No Pi imports here.

import type { ServerMessage, TaskEntryView } from "./channel.ts";

export interface TaskFeedDeps {
	/** The task's whole conversation, or undefined when there is no such task. */
	read(taskId: string): TaskEntryView[] | undefined;
	sendToFollowers(taskId: string, message: ServerMessage): void;
	isFollowed(taskId: string): boolean;
	/** Changes that come close together are sent together. */
	delayMs?: number;
	/** The daemon's own secrets, kept out of the text pieces as the entries keep them out. */
	secrets?: () => readonly (string | null | undefined)[];
}

/** Shorter values are left alone, as in the entries' redaction: they would match ordinary text. */
const MIN_SECRET_LENGTH = 8;

export class TaskFeed {
	/** What followers were last sent of each followed task, by entry number. */
	private readonly sent = new Map<string, Map<number, string>>();
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	/** Text of each task not sent yet, because it may be the start of a secret. */
	private readonly heldText = new Map<string, string>();

	constructor(private readonly deps: TaskFeedDeps) {}

	/**
	 * A client started to follow a task. Followers that were there already get what changed;
	 * the newest entry number is returned, so the new follower fetches up to it over HTTP.
	 * Undefined when there is no such task.
	 */
	follow(taskId: string): number | undefined {
		const entries = this.deps.read(taskId);
		if (!entries) return undefined;
		if (this.sent.has(taskId)) this.publish(taskId, entries);
		else this.sent.set(taskId, new Map(entries.map((entry) => [entry.n, JSON.stringify(entry)])));
		return entries[entries.length - 1]?.n ?? 0;
	}

	/** Something happened in the task. Followers hear about it shortly. */
	changed(taskId: string): void {
		// The finished message comes as an entry, with its whole text, so held pieces are no longer needed.
		this.heldText.delete(taskId);
		if (!this.deps.isFollowed(taskId)) {
			this.forget(taskId);
			return;
		}
		if (this.timers.has(taskId)) return;
		this.timers.set(
			taskId,
			setTimeout(() => {
				this.timers.delete(taskId);
				if (!this.deps.isFollowed(taskId)) return this.forget(taskId);
				const entries = this.deps.read(taskId);
				if (entries) this.publish(taskId, entries);
			}, this.deps.delayMs ?? 25),
		);
	}

	/**
	 * A piece of the text the task's session is writing. A secret can be split across pieces,
	 * so an end of the text that is the beginning of one is held back until the next piece,
	 * and every whole secret is replaced with [redacted], as in the entries.
	 */
	delta(taskId: string, text: string): void {
		if (!this.deps.isFollowed(taskId)) {
			this.heldText.delete(taskId);
			return;
		}
		const secrets = (this.deps.secrets?.() ?? []).filter((secret): secret is string => !!secret && secret.length >= MIN_SECRET_LENGTH);
		const buffer = (this.heldText.get(taskId) ?? "") + text;
		const { safe, held } = splitHeld(buffer, secrets);
		if (held) this.heldText.set(taskId, held);
		else this.heldText.delete(taskId);
		const out = redactAll(safe, secrets);
		if (out) this.deps.sendToFollowers(taskId, { type: "task_delta", taskId, text: out });
	}

	stop(): void {
		for (const timer of this.timers.values()) clearTimeout(timer);
		this.timers.clear();
		this.sent.clear();
		this.heldText.clear();
	}

	private forget(taskId: string): void {
		this.sent.delete(taskId);
		this.heldText.delete(taskId);
		const timer = this.timers.get(taskId);
		if (timer) clearTimeout(timer);
		this.timers.delete(taskId);
	}

	private publish(taskId: string, entries: readonly TaskEntryView[]): void {
		const known = this.sent.get(taskId) ?? new Map<number, string>();
		this.sent.set(taskId, known);
		for (const entry of entries) {
			const json = JSON.stringify(entry);
			if (known.get(entry.n) === json) continue;
			known.set(entry.n, json);
			this.deps.sendToFollowers(taskId, { type: "task_entry", taskId, entry });
		}
	}
}

/**
 * Splits text into a part that can be sent now and a tail to hold back. The tail is the
 * longest end of the text that is the beginning of a secret, so a secret that has only
 * begun is never sent, and the cut never falls inside a secret that is whole in the text.
 */
export function splitHeld(text: string, secrets: readonly string[]): { safe: string; held: string } {
	let cut = text.length;
	for (const secret of secrets) {
		for (let length = Math.min(secret.length - 1, text.length); length > 0; length--) {
			if (text.endsWith(secret.slice(0, length))) {
				cut = Math.min(cut, text.length - length);
				break;
			}
		}
	}
	for (let moved = true; moved; ) {
		moved = false;
		for (const secret of secrets) {
			for (let at = text.indexOf(secret); at !== -1 && at < cut; at = text.indexOf(secret, at + 1)) {
				if (at + secret.length > cut) {
					cut = at;
					moved = true;
				}
			}
		}
	}
	return { safe: text.slice(0, cut), held: text.slice(cut) };
}

function redactAll(text: string, secrets: readonly string[]): string {
	let out = text;
	for (const secret of secrets) if (out.includes(secret)) out = out.split(secret).join("[redacted]");
	return out;
}
