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
}

export class TaskFeed {
	/** What followers were last sent of each followed task, by entry number. */
	private readonly sent = new Map<string, Map<number, string>>();
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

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

	/** A piece of the text the task's session is writing. */
	delta(taskId: string, text: string): void {
		if (this.deps.isFollowed(taskId)) this.deps.sendToFollowers(taskId, { type: "task_delta", taskId, text });
	}

	stop(): void {
		for (const timer of this.timers.values()) clearTimeout(timer);
		this.timers.clear();
		this.sent.clear();
	}

	private forget(taskId: string): void {
		this.sent.delete(taskId);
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
