// The task ledger: who asked whom to do what, and how it ended.
// Direction lives here, on tasks, not on sessions. No Pi imports here.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { TaskArtifact } from "./task-artifacts.ts";

export type TaskStatus = "running" | "done" | "failed";

export interface Question {
	id: string;
	text: string;
	askedAt: string;
	answer?: string;
	answeredAt?: string;
	/** Who answered: the requester through its reply tool, or the person directly in the task's view. Absent in records from before M9, which were all answered by the requester. */
	answeredBy?: "requester" | "person";
	/**
	 * For an answer of the requester: whether the runtime attached the person's latest message of the
	 * main conversation to it, because the answer was given in a turn that message started. Absent in
	 * records from before M15 and for the person's own answers.
	 */
	withPersonMessage?: boolean;
		/** The ask tool call that asked it, so a task's conversation can show the question at its place. */
	toolCallId?: string;
}

/**
 * Something that happened to a task outside its session: it was closed, reopened, or handed over.
 * `anchor` is the number of entries its session file held at that moment, so a view of
 * the task's conversation can put the event at its place among them.
 */
export type TaskEvent =
	| {
			kind: "closed";
			at: string;
			status: "done" | "failed";
			summary?: string;
			failure?: string;
			anchor?: number;
			/** Set when the task was a subtask that its parent stopped at the person's request (M20). */
			stoppedByParent?: true;
	  }
	| {
			kind: "reopened";
			at: string;
			anchor?: number;
			/** Who wrote to the finished task: the person in its view, or its requester with the message tool. Absent in records from before M10, which were all the person. */
			by?: "person" | "requester";
			/** Set when the result now goes to another session, because the old requester is gone. */
			requester?: string;
	  }
	/** The running task was given to a new requester: the front session that replaced the old one at a rotation. */
	| { kind: "handed_over"; at: string; from: string; to: string; anchor?: number };

/** A progress note longer than this is cut. */
export const MAX_PROGRESS_CHARS = 200;

/** A progress note as the ledger keeps it: one line, whitespace collapsed, cut to MAX_PROGRESS_CHARS. */
export function progressLine(note: string): string {
	const line = note.replace(/\s+/g, " ").trim();
	return line.length > MAX_PROGRESS_CHARS ? `${line.slice(0, MAX_PROGRESS_CHARS - 3)}...` : line;
}

export interface Task {
	id: string;
	/** Session id of the session that delegated the task. */
	requester: string;
	/** Session id of the session created to do the task. */
	assignee: string;
	status: TaskStatus;
	brief: string;
	/** File that holds the full result. Only a summary travels over the bus. */
	resultPath: string;
	/** Immutable snapshots the task explicitly published, including earlier reports. */
	artifacts?: TaskArtifact[];
	/** Raw transcript of the assignee. */
	transcript?: string;
	summary?: string;
	/** Why the task failed. */
	failure?: string;
	/** Set while the task's latest closing was a stop by its parent task, at the person's request. Cleared when it is reopened. */
	stoppedByParent?: true;
	/** Name of the trigger that started the task. Absent when a session delegated it. */
	origin?: string;
	/**
	 * The task whose session started this one with its delegate tool: this task is a subtask of it.
	 * Absent for a task the front session or a trigger started. There is one level: a subtask has no subtasks.
	 */
	parent?: string;
	/** For a subtask: the delegate tool call in the parent's session that started it, so the parent's conversation can show it there. */
	callId?: string;
	createdAt: string;
	updatedAt: string;
	finishedAt?: string;
	tokens: { input: number; output: number };
	questions: Question[];
	/** Closings and reopenings, oldest first. Absent in records from before M9. */
	events?: TaskEvent[];
	/** The latest progress note of the running task's session, with its time. Cleared when the task closes. */
	progress?: { text: string; at: string };
}

interface LedgerFile {
	nextTask: number;
	nextQuestion: number;
	tasks: Task[];
}

export type TaskOutcome = ({ status: "done"; summary: string } | { status: "failed"; failure: string; summary?: string; stoppedByParent?: true }) & { artifacts?: TaskArtifact[] };

export class Ledger {
	private data: LedgerFile = { nextTask: 1, nextQuestion: 1, tasks: [] };
	private readonly listeners = new Set<(task: Task) => void>();

	constructor(
		private readonly file: string,
		private readonly now: () => Date = () => new Date(),
	) {
		if (existsSync(file)) this.data = JSON.parse(readFileSync(file, "utf8")) as LedgerFile;
		else mkdirSync(dirname(file), { recursive: true });
	}

	/** Reserves a task id, so the result path and the session can be prepared before the task is recorded. */
	allocateTaskId(): string {
		const id = `t${this.data.nextTask++}`;
		this.save();
		return id;
	}

	createTask(input: Pick<Task, "id" | "requester" | "assignee" | "brief" | "resultPath"> & { transcript?: string; origin?: string; parent?: string; callId?: string }): Task {
		if (this.get(input.id)) throw new Error(`task ${input.id} already exists`);
		const time = this.now().toISOString();
		const task: Task = {
			...input,
			status: "running",
			createdAt: time,
			updatedAt: time,
			tokens: { input: 0, output: 0 },
			questions: [],
		};
		this.data.tasks.push(task);
		this.save();
		this.changed(task);
		return task;
	}

	/** Calls `listener` after every change to a task. Returns a function that stops it. */
	onChange(listener: (task: Task) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private changed(task: Task): void {
		for (const listener of this.listeners) listener(task);
	}

	get(id: string): Task | undefined {
		return this.data.tasks.find((task) => task.id === id);
	}

	list(): readonly Task[] {
		return this.data.tasks;
	}

	/** The task a session is currently working on, if any. */
	runningTaskOf(assignee: string): Task | undefined {
		return this.data.tasks.find((task) => task.assignee === assignee && task.status === "running");
	}

	requestedBy(requester: string): Task[] {
		return this.data.tasks.filter((task) => task.requester === requester);
	}

	/**
	 * The subtasks a task started, oldest first: in the order their delegate calls were made, which
	 * is the order of their ids. Delegate calls run at once, so they may be recorded in another order.
	 */
	subtasksOf(taskId: string): Task[] {
		const n = (task: Task) => Number(task.id.slice(1));
		return this.data.tasks.filter((task) => task.parent === taskId).sort((a, b) => n(a) - n(b));
	}

	/**
	 * Tokens a task and all its subtasks have spent, over all openings: what its token budget is
	 * measured against, since a subtask's spending counts against its parent's budget.
	 */
	treeTokens(taskId: string): number {
		const own = (task: Task) => task.tokens.input + task.tokens.output;
		return own(this.mustGet(taskId)) + this.subtasksOf(taskId).reduce((sum, task) => sum + own(task), 0);
	}

	addQuestion(taskId: string, text: string, toolCallId?: string): Question {
		const task = this.mustGet(taskId);
		const question: Question = { id: `q${this.data.nextQuestion++}`, text, askedAt: this.now().toISOString(), ...(toolCallId ? { toolCallId } : {}) };
		task.questions.push(question);
		this.touch(task);
		return question;
	}

	findQuestion(questionId: string): { task: Task; question: Question } | undefined {
		for (const task of this.data.tasks) {
			const question = task.questions.find((q) => q.id === questionId);
			if (question) return { task, question };
		}
		return undefined;
	}

	answerQuestion(questionId: string, answer: string, by: "requester" | "person" = "requester", options: { withPersonMessage?: boolean } = {}): void {
		const found = this.findQuestion(questionId);
		if (!found) throw new Error(`question ${questionId} does not exist`);
		found.question.answer = answer;
		found.question.answeredAt = this.now().toISOString();
		found.question.answeredBy = by;
		if (by === "requester" && options.withPersonMessage !== undefined) found.question.withPersonMessage = options.withPersonMessage;
		this.touch(found.task);
	}

	addTokens(taskId: string, usage: { input: number; output: number }): Task {
		const task = this.mustGet(taskId);
		task.tokens.input += usage.input;
		task.tokens.output += usage.output;
		this.touch(task);
		return task;
	}

	/** Sets the latest progress note of a running task. Returns the line as kept, or undefined when the task is not running. */
	setProgress(taskId: string, note: string): string | undefined {
		const task = this.mustGet(taskId);
		if (task.status !== "running") return undefined;
		const text = progressLine(note);
		task.progress = { text, at: this.now().toISOString() };
		this.touch(task);
		return text;
	}

	/**
	 * Closes a running task. Returns false when it was already closed, so the first outcome wins.
	 * `anchor` is the number of entries in the task's session file at this moment.
	 */
	finish(taskId: string, outcome: TaskOutcome, anchor?: number): boolean {
		const task = this.mustGet(taskId);
		if (task.status !== "running") return false;
		const time = this.now().toISOString();
		const next: Task = {
			...task,
			status: outcome.status,
			finishedAt: time,
			updatedAt: time,
			...(outcome.summary !== undefined ? { summary: outcome.summary } : {}),
			...(outcome.artifacts?.length ? { artifacts: [...(task.artifacts ?? []), ...outcome.artifacts] } : {}),
			...(outcome.status === "failed" ? { failure: outcome.failure } : {}),
			...(outcome.status === "failed" && outcome.stoppedByParent ? { stoppedByParent: true as const } : {}),
			events: [...(task.events ?? []), {
				kind: "closed",
				at: time,
				status: outcome.status,
				...(outcome.summary !== undefined ? { summary: outcome.summary } : {}),
				...(outcome.status === "failed" ? { failure: outcome.failure } : {}),
				...(anchor !== undefined ? { anchor } : {}),
				...(outcome.status === "failed" && outcome.stoppedByParent ? { stoppedByParent: true as const } : {}),
			}],
		};
		delete next.progress;
		// Commit the task and its artifact IDs before changing either the live object or
		// the task feed. A failed disk write leaves the running task available to retry.
		this.save({ ...this.data, tasks: this.data.tasks.map((other) => other === task ? next : other) });
		Object.assign(task, next);
		delete task.progress;
		this.changed(task);
		return true;
	}

	/**
	 * Opens a closed task again: same id, same session, same history. What its last closing
	 * said stays in its events. `by` says who wrote to it. `requester` is set when the result is
	 * to go to another session. Returns false when the task is running.
	 */
	reopen(taskId: string, options: { anchor: number; by: "person" | "requester"; requester?: string }): boolean {
		const task = this.mustGet(taskId);
		if (task.status === "running") return false;
		const time = this.now().toISOString();
		const events = (task.events ??= []);
		// A task closed before M9 has no record of that closing. It is added now, where it happened.
		if (!events.some((event) => event.kind === "closed")) {
			events.push({
				kind: "closed",
				at: task.finishedAt ?? time,
				status: task.status,
				...(task.summary !== undefined ? { summary: task.summary } : {}),
				...(task.failure !== undefined ? { failure: task.failure } : {}),
				anchor: options.anchor,
			});
		}
		const moved = options.requester !== undefined && options.requester !== task.requester;
		events.push({ kind: "reopened", at: time, anchor: options.anchor, by: options.by, ...(moved ? { requester: options.requester } : {}) });
		if (moved) task.requester = options.requester as string;
		task.status = "running";
		delete task.summary;
		delete task.failure;
		delete task.stoppedByParent;
		delete task.finishedAt;
		delete task.progress;
		this.touch(task);
		return true;
	}

	/**
	 * Gives a running task a new requester, so that its result and its questions reach that session
	 * from now on. The event keeps who it was before. Returns false when the task is not running
	 * or already has that requester.
	 */
	handOver(taskId: string, requester: string, anchor?: number): boolean {
		const task = this.mustGet(taskId);
		if (task.status !== "running" || task.requester === requester) return false;
		(task.events ??= []).push({ kind: "handed_over", at: this.now().toISOString(), from: task.requester, to: requester, ...(anchor !== undefined ? { anchor } : {}) });
		task.requester = requester;
		this.touch(task);
		return true;
	}

	private mustGet(id: string): Task {
		const task = this.get(id);
		if (!task) throw new Error(`task ${id} does not exist`);
		return task;
	}

	private touch(task: Task): void {
		task.updatedAt = this.now().toISOString();
		this.save();
		this.changed(task);
	}

	/** Writes through a temporary file so a crash cannot leave a half-written ledger. */
	private save(data: LedgerFile = this.data): void {
		const tmp = `${this.file}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
		renameSync(tmp, this.file);
	}
}
