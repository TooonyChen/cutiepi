// The task ledger: who asked whom to do what, and how it ended.
// Direction lives here, on tasks, not on sessions. No Pi imports here.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type TaskStatus = "running" | "done" | "failed";

export interface Question {
	id: string;
	text: string;
	askedAt: string;
	answer?: string;
	answeredAt?: string;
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
	/** Raw transcript of the assignee. */
	transcript?: string;
	summary?: string;
	/** Why the task failed. */
	failure?: string;
	/** Name of the trigger that started the task. Absent when a session delegated it. */
	origin?: string;
	createdAt: string;
	updatedAt: string;
	finishedAt?: string;
	tokens: { input: number; output: number };
	questions: Question[];
}

interface LedgerFile {
	nextTask: number;
	nextQuestion: number;
	tasks: Task[];
}

export type TaskOutcome = { status: "done"; summary: string } | { status: "failed"; failure: string; summary?: string };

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

	createTask(input: Pick<Task, "id" | "requester" | "assignee" | "brief" | "resultPath"> & { transcript?: string; origin?: string }): Task {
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

	addQuestion(taskId: string, text: string): Question {
		const task = this.mustGet(taskId);
		const question: Question = { id: `q${this.data.nextQuestion++}`, text, askedAt: this.now().toISOString() };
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

	answerQuestion(questionId: string, answer: string): void {
		const found = this.findQuestion(questionId);
		if (!found) throw new Error(`question ${questionId} does not exist`);
		found.question.answer = answer;
		found.question.answeredAt = this.now().toISOString();
		this.touch(found.task);
	}

	addTokens(taskId: string, usage: { input: number; output: number }): Task {
		const task = this.mustGet(taskId);
		task.tokens.input += usage.input;
		task.tokens.output += usage.output;
		this.touch(task);
		return task;
	}

	/** Closes a running task. Returns false when it was already closed, so the first outcome wins. */
	finish(taskId: string, outcome: TaskOutcome): boolean {
		const task = this.mustGet(taskId);
		if (task.status !== "running") return false;
		task.status = outcome.status;
		if (outcome.summary !== undefined) task.summary = outcome.summary;
		if (outcome.status === "failed") task.failure = outcome.failure;
		task.finishedAt = this.now().toISOString();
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
	private save(): void {
		const tmp = `${this.file}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
		renameSync(tmp, this.file);
	}
}
