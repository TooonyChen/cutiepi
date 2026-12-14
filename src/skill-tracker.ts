// Who wrote each skill, and when. The assistant manages skills itself (a background task writes
// them with its file tools), so nothing asks the person any more; this makes what it wrote visible
// and reversible. The frontmatter cannot say who wrote a skill, as anything can write it, so the
// daemon keeps its own index, <dataDir>/skills-index.json:
//
// - After every `write`, `edit` or `bash` call of a background task, the skills directory is
//   compared with the index; what is new, changed or gone is put down to that task.
// - After every `write`, `edit` or `remove_skill` call of the review of a finished task (M22), the
//   same, put down to the review of that task (`review: true` beside the task's id).
// - Every other change (seen at the daemon's start and when it looks every 30 seconds while no
//   task's write is running) is put down to the person: a skill installed with `gh skill`, copied
//   in, or edited by hand.
// - The last SKILL.md text is kept, and when it changes the previous text goes to the skill's
//   history, at most HISTORY_MAX versions, so the person can see what a task changed.
//
// Two tasks that write at the same moment can have each other's change put down to them; the
// attribution is the daemon's best knowledge, not a proof. No Pi imports here but the event types.

import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { SkillView } from "./skills.ts";

export const HISTORY_MAX = 5;
const TEXT_MAX = 64 * 1024;
/** The tools that can write files. */
const WRITERS = new Set(["write", "edit", "bash"]);
/** The tools of a task's review that can change a skill (src/reviewer.ts). */
const REVIEW_WRITERS = new Set(["write", "edit", "remove_skill"]);

/** How long after a task's last shell call a change outside any call is still put down to it, once the task has ended. */
export const SHELL_GRACE_MS = 10 * 60 * 1000;
const sessionKey = (taskId: string, review?: boolean) => (review ? `${taskId}:review` : taskId);

export interface SkillVersion {
	/** When this version was replaced. */
	replacedAt: string;
	/** Who had written it. */
	by: "assistant" | "person";
	byTask?: string;
	/** Written by the review of `byTask` after it had finished, not by the task itself. */
	byReview?: true;
	text: string;
}

interface Entry {
	author: "assistant" | "person";
	createdAt: string;
	createdByTask?: string;
	createdByReview?: true;
	changedAt?: string;
	changedBy?: "assistant" | "person";
	changedByTask?: string;
	changedByReview?: true;
	fingerprint: string;
	text: string;
	history: SkillVersion[];
}

export interface SkillChange {
	kind: "created" | "changed" | "removed";
	id: string;
	name: string;
	description: string;
	by: "assistant" | "person";
	task?: string;
	/** The change was made by the review of `task` after it had finished, not by the task itself. */
	review?: true;
}

/** Whose look a scan is: a task's (or its review's), the person's, or the first look at the start. */
export interface ScanBy {
	task?: string;
	/** With `task`: the review of that task made the change. */
	review?: boolean;
	initial?: boolean;
}

const fingerprint = (skill: SkillView) => `${skill.modifiedAt}|${skill.size}|${skill.files.map((file) => `${file.path}:${file.size}`).join(",")}`;

function readText(path: string): string {
	try {
		return readFileSync(path, "utf8").slice(0, TEXT_MAX);
	} catch {
		return "";
	}
}

export class SkillTracker {
	private entries: Record<string, Entry>;
	private names = new Map<string, { name: string; description: string }>();
	/**
	 * Write calls that are running now, by the session that makes them (a task, or its review), each
	 * by its call id. Kept per session, so that one session's call can never end another's, and so
	 * that a session that is disposed in the middle of a call leaves none behind (`ended`).
	 */
	private readonly inFlight = new Map<string, Set<string>>();
	/** The tasks that ran a shell command, with when their latest one ended and whether their session is still there. */
	private readonly shells = new Map<string, { at: number; live: boolean }>();
	private readonly listeners = new Set<(changes: SkillChange[]) => void>();

	constructor(
		private readonly file: string,
		private readonly list: () => SkillView[],
		private readonly now: () => Date = () => new Date(),
	) {
		this.entries = this.read();
		// What is there at the start and not in the index was put there outside the assistant.
		this.scan({ initial: !existsSync(file) });
	}

	private read(): Record<string, Entry> {
		if (!existsSync(this.file)) return {};
		try {
			const parsed = JSON.parse(readFileSync(this.file, "utf8")) as { skills?: Record<string, Entry> };
			return parsed.skills && typeof parsed.skills === "object" ? parsed.skills : {};
		} catch {
			return {};
		}
	}

	private write(): void {
		const temp = `${this.file}.${process.pid}.tmp`;
		writeFileSync(temp, `${JSON.stringify({ skills: this.entries }, null, "\t")}\n`, { mode: 0o600 });
		chmodSync(temp, 0o600);
		renameSync(temp, this.file);
	}

	/**
	 * Compares the directory with the index. Changes are put down to `task` when given (the
	 * assistant), else to the person. Returns them, and tells the listeners.
	 */
	scan(by: ScanBy = {}): SkillChange[] {
		const at = this.now().toISOString();
		const who: "assistant" | "person" = by.task ? "assistant" : "person";
		const review = by.task && by.review ? { review: true as const } : {};
		const current = this.list().filter((skill) => skill.source === "added");
		const changes: SkillChange[] = [];
		const seen = new Set<string>();
		for (const skill of current) {
			seen.add(skill.id);
			this.names.set(skill.id, { name: skill.name, description: skill.description });
			const print = fingerprint(skill);
			const entry = this.entries[skill.id];
			if (!entry) {
				this.entries[skill.id] = {
					author: who,
					createdAt: by.initial ? skill.modifiedAt : at,
					...(by.task ? { createdByTask: by.task } : {}),
					...(review.review ? { createdByReview: true as const } : {}),
					fingerprint: print,
					text: readText(skill.location),
					history: [],
				};
				if (!by.initial) changes.push({ kind: "created", id: skill.id, name: skill.name, description: skill.description, by: who, ...(by.task ? { task: by.task } : {}), ...review });
				continue;
			}
			if (entry.fingerprint === print) continue;
			const text = readText(skill.location);
			if (text !== entry.text) {
				const previousBy = entry.changedBy ?? entry.author;
				const previousTask = entry.changedBy ? entry.changedByTask : entry.createdByTask;
				const previousReview = entry.changedBy ? entry.changedByReview : entry.createdByReview;
				entry.history = [
					{ replacedAt: at, by: previousBy, ...(previousTask ? { byTask: previousTask } : {}), ...(previousTask && previousReview ? { byReview: true as const } : {}), text: entry.text },
					...entry.history,
				].slice(0, HISTORY_MAX);
				entry.text = text;
			}
			entry.fingerprint = print;
			entry.changedAt = at;
			entry.changedBy = who;
			if (by.task) entry.changedByTask = by.task;
			else delete entry.changedByTask;
			if (review.review) entry.changedByReview = true;
			else delete entry.changedByReview;
			changes.push({ kind: "changed", id: skill.id, name: skill.name, description: skill.description, by: who, ...(by.task ? { task: by.task } : {}), ...review });
		}
		for (const id of Object.keys(this.entries)) {
			if (seen.has(id)) continue;
			const known = this.names.get(id) ?? { name: id.replace(/^added:/, ""), description: "" };
			delete this.entries[id];
			changes.push({ kind: "removed", id, name: known.name, description: known.description, by: who, ...(by.task ? { task: by.task } : {}), ...review });
		}
		if (changes.length > 0 || by.initial) this.write();
		if (changes.length > 0) for (const listener of this.listeners) listener(changes);
		return changes;
	}

	/**
	 * The look outside any write call, unless a task's write is running: then that task's own look
	 * follows. A change found here was made by the person, or by a program a task left running in
	 * its shell after the call that started it had returned; the two cannot be told apart. So it is
	 * put down to the task that used its shell last, while that task still runs or ended its last
	 * shell call within SHELL_GRACE_MS, and to the person only when there is no such task: a skill
	 * a task planted must not read "added by the person".
	 */
	scanForPerson(): SkillChange[] {
		for (const calls of this.inFlight.values()) if (calls.size > 0) return [];
		const task = this.lastShellTask();
		return this.scan(task ? { task } : {});
	}

	private lastShellTask(): string | undefined {
		const now = this.now().getTime();
		let latest: { task: string; at: number } | undefined;
		for (const [task, shell] of this.shells) {
			if (!shell.live && now - shell.at > SHELL_GRACE_MS) {
				this.shells.delete(task);
				continue;
			}
			if (!latest || shell.at > latest.at) latest = { task, at: shell.at };
		}
		return latest?.task;
	}

	/** A watched session is being disposed: whatever call it had running is over. */
	ended(taskId: string, options: { review?: boolean } = {}): void {
		this.inFlight.delete(sessionKey(taskId, options.review));
		const shell = options.review ? undefined : this.shells.get(taskId);
		if (shell) shell.live = false;
	}

	/** The skills with who wrote them, when, and how many earlier versions are kept. */
	annotate(views: SkillView[]): SkillView[] {
		return views.map((view) => {
			const entry = view.source === "added" ? this.entries[view.id] : undefined;
			if (!entry) return view;
			return {
				...view,
				author: entry.author,
				createdAt: entry.createdAt,
				...(entry.createdByTask ? { createdByTask: entry.createdByTask } : {}),
				...(entry.createdByTask && entry.createdByReview ? { createdByReview: true as const } : {}),
				...(entry.changedAt ? { changedAt: entry.changedAt } : {}),
				...(entry.changedBy ? { changedBy: entry.changedBy } : {}),
				...(entry.changedByTask ? { changedByTask: entry.changedByTask } : {}),
				...(entry.changedByTask && entry.changedByReview ? { changedByReview: true as const } : {}),
				versions: entry.history.length,
			};
		});
	}

	/** Earlier versions of a skill's SKILL.md, newest first. */
	history(id: string): SkillVersion[] {
		return (this.entries[id]?.history ?? []).map((version) => ({ ...version }));
	}

	onChange(listener: (changes: SkillChange[]) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/**
	 * Watches a background task's writes: after each, what changed in the skills is put down to it.
	 * With `review`, the session is the review of that finished task, and the changes are put down to
	 * the review; its tool that removes a skill counts as a write too.
	 */
	watch(taskId: string, options: { review?: boolean } = {}): ExtensionFactory {
		const writers = options.review ? REVIEW_WRITERS : WRITERS;
		const key = sessionKey(taskId, options.review);
		// Pi ends every call it started (also a blocked or refused one) with `tool_execution_end`, and
		// both events carry the call's id.
		const idOf = (event: { toolCallId?: string; toolName: string }) => event.toolCallId ?? event.toolName;
		return (pi) => {
			pi.on("tool_call", async (event) => {
				if (!writers.has(event.toolName)) return undefined;
				const calls = this.inFlight.get(key) ?? new Set<string>();
				calls.add(idOf(event));
				this.inFlight.set(key, calls);
				if (event.toolName === "bash" && !options.review) this.shells.set(taskId, { at: this.now().getTime(), live: true });
				return undefined;
			});
			pi.on("tool_execution_end", async (event) => {
				if (!writers.has(event.toolName)) return;
				this.inFlight.get(key)?.delete(idOf(event));
				if (event.toolName === "bash" && !options.review) this.shells.set(taskId, { at: this.now().getTime(), live: true });
				this.scan({ task: taskId, ...(options.review ? { review: true } : {}) });
			});
		};
	}
}
