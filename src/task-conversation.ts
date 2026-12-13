// A task's conversation as the person reads it: the brief, what the background session
// wrote, each tool call as a step, what the person and the requester said to it, its questions and their
// answers, and how it ended. Built from the session file, which Pi appends to as the
// session works, so a running task is read the same way as one that ended long ago,
// without touching the session. The ledger adds what happened outside the session.

import type { TaskEntryView } from "./channel.ts";
import type { Question, Task, TaskEvent } from "./ledger.ts";
import { LEGACY_REPORT_REMINDER } from "./task-talk.ts";
import { readSessionFile } from "./transcript.ts";

/** A text entry longer than this is cut. */
export const ENTRY_TEXT_CHARS = 20_000;
/** A step shows at most this much of its output. */
export const STEP_OUTPUT_CHARS = 2_000;
/** The one-line summary of a tool call is at most this long. */
export const STEP_SUMMARY_CHARS = 160;

/** Tools whose calls are shown in another form than a step: ask as a question and its answer, report by the result it closes with. */
const NOT_STEPS = new Set(["ask", "report"]);

interface Block {
	type?: string;
	text?: string;
	id?: string;
	name?: string;
	arguments?: unknown;
}

interface PiMessage {
	role?: string;
	content?: unknown;
	toolCallId?: string;
	toolName?: string;
	isError?: boolean;
	stopReason?: string;
	errorMessage?: string;
}

type Entry = ReturnType<typeof readSessionFile>[number];

function blocks(content: unknown): Block[] {
	if (typeof content === "string") return [{ type: "text", text: content }];
	return Array.isArray(content) ? (content as Block[]) : [];
}

const textOf = (content: unknown) =>
	blocks(content)
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("\n");

const oneLine = (text: string, max: number) => {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > max ? `${line.slice(0, max - 3)}...` : line;
};

/** Arguments that say best what a call was about, in this order. A tool's other arguments only show when none of these is there. */
const TELLING_ARGUMENTS = ["command", "path", "file_path", "url", "query", "pattern", "brief", "question", "element", "text", "name"];

/** One line about what a tool was called with: the command, the file, the page, or the arguments. */
export function summariseCall(args: unknown): string {
	const values = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
	for (const name of TELLING_ARGUMENTS) {
		const value = values[name];
		if (typeof value === "string" && value.trim()) return oneLine(value, STEP_SUMMARY_CHARS);
	}
	const json = JSON.stringify(values);
	return json === "{}" ? "" : oneLine(json, STEP_SUMMARY_CHARS);
}

function cut(text: string): { text: string; truncated?: true } {
	return text.length > ENTRY_TEXT_CHARS ? { text: text.slice(0, ENTRY_TEXT_CHARS), truncated: true } : { text };
}

/** A runtime notice as the person reads it: without its wrapper. */
const unwrapNotice = (text: string) => text.replace(/^\s*<runtime_notice>\s*/, "").replace(/\s*<\/runtime_notice>\s*$/, "");

/** A peer message as the person reads it: its body, without the envelope. */
const unwrapPeer = (text: string) => text.replace(/^\s*<peer_message[^>]*>\n?/, "").replace(/\n?<\/peer_message>\s*$/, "");

/**
 * The requester's message as the person reads it, and whether the runtime attached the person's
 * message after its envelope. The body is neutralised, so the first closing tag is the envelope's.
 */
function requesterMessage(text: string): { text: string; withPersonMessage: boolean } {
	const close = text.indexOf("</peer_message>");
	if (close < 0) return { text: unwrapPeer(text), withPersonMessage: false };
	const end = close + "</peer_message>".length;
	return { text: unwrapPeer(text.slice(0, end)), withPersonMessage: text.slice(end).includes("<person_message>") };
}

type Draft = TaskEntryView extends infer E ? (E extends TaskEntryView ? Omit<E, "n"> : never) : never;

export interface ConversationOptions {
	/** The task's session is running in the daemon now. A step without a result is then still running. */
	live: boolean;
	/** Applied to every text the view returns. */
	redact: (text: string) => string;
	/** The subtasks the task started, so their start, questions and results show as such. */
	subtasks?: readonly Task[];
}

/** The attributes of a peer envelope, which the bus module wrote and cleaned. */
function envelopeAttributes(text: string): Record<string, string> {
	const open = /^\s*<peer_message ([^>]*)>/.exec(text)?.[1] ?? "";
	return Object.fromEntries([...open.matchAll(/(\w+)="([^"]*)"/g)].map((match) => [match[1] as string, match[2] as string]));
}

/**
 * A peer message from one of the task's subtasks as an entry: its question, or its result
 * without the line that names the result file. Undefined for anything else.
 */
function subtaskEntry(text: string, at: string, subtaskIds: ReadonlySet<string>): Draft | undefined {
	const attrs = envelopeAttributes(text);
	const taskId = attrs.task;
	if (!taskId || !subtaskIds.has(taskId)) return undefined;
	const body = unwrapPeer(text);
	if (attrs.type === "question" && attrs.question) return { at, kind: "subtask_question", taskId, questionId: attrs.question, ...cut(body) };
	if (attrs.type === "result" && (attrs.status === "done" || attrs.status === "failed")) {
		return { at, kind: "subtask_result", taskId, status: attrs.status, ...cut(body.replace(/\n*Full result file: [^\n]*$/, "")) };
	}
	return undefined;
}

/** Builds the whole conversation of a task, oldest first. */
export function taskConversation(task: Task, options: ConversationOptions): TaskEntryView[] {
	const entries = task.transcript ? readSessionFile(task.transcript).filter((entry) => entry.type !== "session") : [];
	return buildConversation(task, entries, options);
}

export function buildConversation(task: Task, entries: readonly Entry[], options: ConversationOptions): TaskEntryView[] {
	const drafts: Draft[] = [{ at: task.createdAt, kind: "brief", ...cut(task.brief) }];
	const subtasks = options.subtasks ?? [];
	const subtaskIds = new Set(subtasks.map((subtask) => subtask.id));

	// Tool results by call, and the last assistant message: a call in it may still be running.
	const results = new Map<string, { message: PiMessage; at: string }>();
	let lastAssistant = -1;
	entries.forEach((entry, index) => {
		if (entry.type !== "message") return;
		const message = entry.message as PiMessage;
		if (message.role === "toolResult" && message.toolCallId) results.set(message.toolCallId, { message, at: entry.timestamp });
		if (message.role === "assistant") lastAssistant = index;
	});

	const questions = task.questions;
	const usedQuestions = new Set<Question>();
	/** The ledger's record of the question an ask call asked. Records from before M9 carry no call id and are matched by text. */
	const questionOf = (callId: string, text: string): Question | undefined => {
		const found = questions.find((q) => q.toolCallId === callId) ?? questions.find((q) => !q.toolCallId && !usedQuestions.has(q) && q.text === text);
		if (found) usedQuestions.add(found);
		return found;
	};
	const askCalls = new Map<string, Question | undefined>();

	// The ledger's events, placed where the session file stood when they happened. A handover to a
	// new front session changes where the result goes, not what the session did, so it is not shown.
	const events = (task.events ?? []).filter((event): event is Exclude<TaskEvent, { kind: "handed_over" }> => event.kind !== "handed_over");
	const eventDraft = (event: Exclude<TaskEvent, { kind: "handed_over" }>): Draft =>
		event.kind === "reopened"
			? { at: event.at, kind: "reopened", ...(event.by ? { by: event.by } : {}) }
			: {
					at: event.at,
					kind: "result",
					status: event.status,
					...(event.summary !== undefined ? { summary: event.summary } : {}),
					...(event.failure !== undefined ? { failure: event.failure } : {}),
					...(event.stoppedByParent ? { stoppedByParent: true as const } : {}),
				};
	const placeEvents = (position: number) => {
		while (events[0] && (events[0].anchor ?? Number.POSITIVE_INFINITY) <= position) drafts.push(eventDraft(events.shift() as (typeof events)[number]));
	};

	let briefSeen = false;
	entries.forEach((entry, index) => {
		placeEvents(index);
		const at = entry.timestamp;
		if (entry.type === "custom_message") {
			const text = textOf(entry.content);
			if (!text) return;
			if (entry.customType === "runtime.notice") drafts.push({ at, kind: "notice", text: unwrapNotice(text) });
			// The requester's own words to this task, with the message tool.
			else if (entry.customType === "peer.message") {
				const written = requesterMessage(text);
				drafts.push({ at, kind: "requester", ...cut(written.text), ...(written.withPersonMessage ? { withPersonMessage: true as const } : {}) });
			}
			else drafts.push(subtaskEntry(text, at, subtaskIds) ?? { at, kind: "peer", ...cut(text) });
			return;
		}
		if (entry.type !== "message") return;
		const message = entry.message as PiMessage;
		if (message.role === "user") {
			const text = textOf(message.content);
			// The first user message is the task prompt, shown as the brief above.
			if (!briefSeen) {
				briefSeen = true;
				return;
			}
			if (text === LEGACY_REPORT_REMINDER) drafts.push({ at, kind: "notice", text });
			else drafts.push({ at, kind: "person", ...cut(text) });
			return;
		}
		if (message.role === "assistant") {
			const text = textOf(message.content).trim();
			if (text) drafts.push({ at, kind: "assistant", ...cut(text) });
			if (message.stopReason === "error") drafts.push({ at, kind: "notice", text: `The model request failed: ${message.errorMessage ?? "unknown error"}` });
			for (const block of blocks(message.content)) {
				if (block.type !== "toolCall" || !block.id) continue;
				const tool = block.name ?? "?";
				const args = (block.arguments ?? {}) as Record<string, unknown>;
				if (tool === "ask") {
					const question = questionOf(block.id, typeof args.question === "string" ? args.question : "");
					askCalls.set(block.id, question);
					drafts.push({ at, kind: "question", ...(question ? { questionId: question.id } : {}), text: question?.text ?? String(args.question ?? "") });
					continue;
				}
				if (NOT_STEPS.has(tool)) continue;
				// A delegate call that started a subtask shows as the subtask's start. One that was refused stays a step, with its error.
				const started = tool === "delegate" ? subtasks.find((subtask) => subtask.callId === block.id) : undefined;
				if (started) {
					drafts.push({ at, kind: "subtask_started", taskId: started.id, ...cut(started.brief) });
					continue;
				}
				// A stop the runtime carried out shows as the subtask's stop. One that was refused stays a step, with its error.
				const stopped = tool === "stop_subtask" ? results.get(block.id) : undefined;
				const stoppedId = typeof args.taskId === "string" ? args.taskId : "";
				if (stopped && !stopped.message.isError && subtaskIds.has(stoppedId)) {
					drafts.push({ at, kind: "subtask_stopped", taskId: stoppedId, text: oneLine(typeof args.reason === "string" ? args.reason : "", 200) });
					continue;
				}
				const result = results.get(block.id);
				const output = result ? textOf(result.message.content) : undefined;
				drafts.push({
					at,
					kind: "step",
					id: block.id,
					tool,
					summary: summariseCall(args),
					status: result ? (result.message.isError ? "error" : "ok") : options.live && index === lastAssistant ? "running" : "interrupted",
					...(output !== undefined ? { output: output.slice(0, STEP_OUTPUT_CHARS) } : {}),
					...(output !== undefined && output.length > STEP_OUTPUT_CHARS ? { outputTruncated: true as const, outputChars: output.length } : {}),
					...(result ? { finishedAt: result.at } : {}),
				});
			}
			return;
		}
		if (message.role === "toolResult" && message.toolCallId && askCalls.has(message.toolCallId)) {
			const question = askCalls.get(message.toolCallId);
			const text = textOf(message.content);
			const answered = question?.answer !== undefined && !message.isError;
			drafts.push({
				at,
				kind: "answer",
				...(question ? { questionId: question.id } : {}),
				text: answered ? (question?.answer as string) : text,
				answeredBy: message.isError ? "nobody" : (question?.answeredBy ?? "requester"),
				...(answered && question?.answeredBy !== "person" && question?.withPersonMessage ? { withPersonMessage: true as const } : {}),
			});
		}
	});
	placeEvents(Number.POSITIVE_INFINITY);
	// A task closed before M9 has no closing event. Its outcome is shown at the end.
	if (task.status !== "running" && !(task.events ?? []).some((event) => event.kind === "closed")) {
		drafts.push({
			at: task.finishedAt ?? task.updatedAt,
			kind: "result",
			status: task.status,
			...(task.summary !== undefined ? { summary: task.summary } : {}),
			...(task.failure !== undefined ? { failure: task.failure } : {}),
		});
	}

	return drafts.map((draft, index) => redactEntry({ ...draft, n: index + 1 } as TaskEntryView, options.redact));
}

/** The text fields of an entry, with the daemon's own secrets taken out. */
function redactEntry(entry: TaskEntryView, redact: (text: string) => string): TaskEntryView {
	const copy = { ...entry } as Record<string, unknown>;
	for (const field of ["text", "summary", "output", "failure"]) {
		const value = copy[field];
		if (typeof value === "string") copy[field] = redact(value);
	}
	return copy as unknown as TaskEntryView;
}

/** Replaces each of the given secrets, wherever it appears, with [redacted]. Short values are left alone, as they would match ordinary text. */
export function redactor(secrets: () => readonly (string | null | undefined)[]): (text: string) => string {
	return (text) => {
		let out = text;
		for (const secret of secrets()) if (secret && secret.length >= 8 && out.includes(secret)) out = out.split(secret).join("[redacted]");
		return out;
	};
}

/** Up to `limit` entries, oldest first: the newest ones, or the ones just before `before`, or the ones after `after`. As GET /messages pages. */
export function pageConversation(entries: readonly TaskEntryView[], options: { limit: number; before?: number; after?: number }): { entries: TaskEntryView[]; hasMore: boolean } {
	const limit = Math.max(1, Math.min(options.limit, 200));
	if (options.after !== undefined) {
		const after = options.after;
		const newer = entries.filter((entry) => entry.n > after);
		return { entries: newer.slice(0, limit), hasMore: newer.length > limit };
	}
	const before = options.before;
	const older = before === undefined ? entries : entries.filter((entry) => entry.n < before);
	return { entries: older.slice(-limit), hasMore: older.length > limit };
}
