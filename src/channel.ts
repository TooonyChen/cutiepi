// The user channel: the only path between the front session and the person.
// No Pi imports here.

import type { TaskArtifact } from "./task-artifacts.ts";
import type { FollowupView } from "./followups.ts";
import type { ReviewView } from "./reviews.ts";
import { clientTimezone } from "./timezone.ts";

/** Sent by a client. */
export type ClientMessage =
	| { type: "user_message"; text: string; timezone?: string }
	/** Status view. The person reads the ledger; this never goes through a model. */
	| { type: "list_tasks" }
	/** The person stops a background task. Agents have no such power. */
	| { type: "cancel_task"; taskId: string }
	/** The person asks for a context rotation now, instead of waiting for the policy. */
	| { type: "new_session" }
	| { type: "list_triggers" }
	/** The person runs a trigger now, without waiting for its schedule. */
	| { type: "fire_trigger"; name: string }
	/** The person asks for the link to the browser's live view. It never goes through a model. */
	| { type: "browser_view" }
	/** The person operates the browser themselves from now on, and hands it back when done. */
	| { type: "browser_takeover" }
	| { type: "browser_handback" }
	/** The person says something to one task directly, from its view. Never goes to the front session. */
	| { type: "task_message"; taskId: string; text: string }
	/** This client wants the entries of a task's conversation as they happen, or no longer. */
	| { type: "follow_task"; taskId: string }
	| { type: "unfollow_task"; taskId: string }
	/** The follow-ups the assistant keeps an eye on. Answered with `followups`. */
	| { type: "list_followups" };

/** A ledger entry as shown to the person. */
export interface TaskView {
	id: string;
	artifacts?: readonly TaskArtifact[];
	status: "running" | "done" | "failed";
	brief: string;
	failure?: string;
	/** Tokens this task's own session spent, over all openings. A parent's subtasks are not in it: see `tokensWithSubtasks`. */
	tokens: number;
	createdAt: string;
	updatedAt: string;
	finishedAt?: string;
	/** The trigger that started the task, when the user did not. */
	trigger?: string;
	/** The background session has asked something and is waiting for the answer. */
	waiting: boolean;
	/** Exact live question, not an unanswered historical record; null when none is pending. */
	pendingQuestionId: string | null;
	/** How often the task was reopened after it had finished, by the person or by its requester. Absent when never. */
	reopened?: number;
	/** The latest progress note of a running task: one line its session wrote, and when. Absent once the task has closed. */
	progress?: { text: string; at: string };
	/** On a subtask: the id of the task that started it, which gets its result and its questions. */
	parent?: string;
	/** On a failed subtask: its parent stopped it, at the person's request. `failure` says why. Gone when it is reopened. */
	stoppedByParent?: true;
	/** On a task that started subtasks: each of them, oldest first. */
	subtasks?: SubtaskView[];
	/** On a task that started subtasks: its own tokens plus all of its subtasks', over all openings. The token budget is measured against this. */
	tokensWithSubtasks?: number;
	/**
	 * On a finished top-level task: what the review of it did (M22). `queued`, `running`, `nothing`
	 * (nothing was kept), or `kept` with the skills it changed. Absent: it was not reviewed.
	 */
	review?: ReviewView;
}

/** A subtask as its parent's view lists it. `brief` is cut at 200 characters, enough for a label. */
export interface SubtaskView {
	id: string;
	status: "running" | "done" | "failed";
	brief: string;
	waiting: boolean;
	/** Its parent stopped it, at the person's request. */
	stoppedByParent?: true;
}

/**
 * One entry of a task's conversation, as a person reads it. `n` counts up from 1 and
 * never changes for an entry; an entry that changes (a step that finishes) keeps its `n`.
 */
export type TaskEntryView =
	/** What the task was asked to do. Always the first entry. */
	| { n: number; at: string; kind: "brief"; text: string; truncated?: true }
	/** What the background session wrote. Only the person reads it, in the task's view. */
	| { n: number; at: string; kind: "assistant"; text: string; truncated?: true }
	/** One tool call. */
	| {
			n: number;
			at: string;
			kind: "step";
			/** The tool call's id, stable across updates. */
			id: string;
			tool: string;
			/** One line about what it was called with. */
			summary: string;
			/** interrupted: it never finished, and the session is no longer running. */
			status: "running" | "ok" | "error" | "interrupted";
			output?: string;
			/** The output was longer than the excerpt; `outputChars` is its full length. */
			outputTruncated?: true;
			outputChars?: number;
			finishedAt?: string;
	  }
	/** What the person said to the task directly. */
	| { n: number; at: string; kind: "person"; text: string; truncated?: true }
	/**
	 * What the session that gave the task (normally the assistant) wrote to it with the message tool.
	 * `withPersonMessage`: the runtime attached the person's latest message of the main conversation to it.
	 */
	| { n: number; at: string; kind: "requester"; text: string; truncated?: true; withPersonMessage?: true }
	| { n: number; at: string; kind: "question"; questionId?: string; text: string }
	/**
	 * `answeredBy`: the requester (normally the assistant, on the person's behalf), the person directly, or nobody (it timed out or the task ended; `text` says why).
	 * `withPersonMessage`: the requester answered, and the runtime attached the person's latest message of the main conversation to the answer.
	 */
	| { n: number; at: string; kind: "answer"; questionId?: string; text: string; answeredBy: "requester" | "person" | "nobody"; withPersonMessage?: true }
	/** The task closed. `stoppedByParent`: it was a subtask, and its parent stopped it at the person's request. */
	| { n: number; at: string; kind: "result"; status: "done" | "failed"; summary?: string; failure?: string; stoppedByParent?: true }
	/** The task had finished and was opened again. `by`: who wrote to it; absent in records from before M10, which were all the person. */
	| { n: number; at: string; kind: "reopened"; by?: "person" | "requester" }
	/** Something the runtime told the session, or a model request that failed. */
	| { n: number; at: string; kind: "notice"; text: string }
	/** The task started a subtask with its delegate tool. `text` is the subtask's brief. */
	| { n: number; at: string; kind: "subtask_started"; taskId: string; text: string; truncated?: true }
	/** A subtask asked this task something and waits; this task answers with its reply tool. */
	| { n: number; at: string; kind: "subtask_question"; taskId: string; questionId: string; text: string; truncated?: true }
	/** This task stopped a subtask at the person's request, with its stop_subtask tool. `text` is the short reason it gave. */
	| { n: number; at: string; kind: "subtask_stopped"; taskId: string; text: string }
	/** A subtask's result reached this task. `text` is its summary, or why it failed. */
	| { n: number; at: string; kind: "subtask_result"; taskId: string; status: "done" | "failed"; text: string; truncated?: true }
	/** A message from another session that is none of the above. */
	| { n: number; at: string; kind: "peer"; text: string; truncated?: true };

/** Everything about one task, for a detail view. */
export interface TaskDetail extends TaskView {
	/** What the background session reported when it finished. */
	summary?: string;
	questions: Array<{ id: string; text: string; askedAt: string; answer?: string; answeredAt?: string; answeredBy?: "requester" | "person"; withPersonMessage?: boolean }>;
	/** The full result the session wrote, cut when it is very long. */
	result?: string;
	resultTruncated?: boolean;
}

/** Who is operating the browser. */
export interface BrowserView {
	enabled: boolean;
	/** The link that signs in to the live view. Only in answers to the user's own request, never pushed. */
	viewLink?: string;
	/** "user" while the user has taken over, "assistant" while a task holds the browser, else "nobody". */
	control: "nobody" | "assistant" | "user";
	/** The task that holds the browser, also while the user has taken over. */
	task?: string;
}

/** An earlier conversation, as its handoff summarised it. */
export interface ConversationView {
	session: string;
	title: string;
	/** When the conversation was replaced by a fresh one. */
	endedAt: string;
	messages: number;
	/** The summary, one point at a time, each with the messages (m<from> to m<to>) it rests on. */
	points: Array<{ text: string; from: number; to: number }>;
}

/** One result of a search over earlier conversations. */
export type MemoryHitView =
	| { kind: "summary"; text: string; title: string; session: string; from: number; to: number; at: string }
	| { kind: "message"; role: string; text: string; session: string; n: number; at: string };

/** One line of the conversation as the user saw it. */
export interface MessageView {
	id: number;
	at: string;
	role: "user" | "assistant" | "error";
	text: string;
}

/** A trigger as shown to the person. Never carries a webhook secret. */
export interface TriggerView {
	name: string;
	/** A few words naming the trigger for the person. Absent when it has none. */
	title?: string;
	kind: "cron" | "at" | "webhook";
	schedule?: string;
	timezone?: string;
	/** UTC instant reported by the live recurring scheduler. */
	nextRunAt?: string;
	brief: string;
	fired: number;
	dropped: number;
	lastFiredAt?: string;
}

/** Sent by the daemon. */
export type ServerMessage =
	/** First message on a connection. `lastMessageId` tells a client whether it has to fetch history. */
	| { type: "ready"; sessionId: string; lastMessageId?: number; busy?: boolean }
	| { type: "assistant_delta"; text: string }
	/** A finished message. `id` and `at` are its place in the conversation history. */
	| { type: "assistant_message"; text: string; id?: number; at?: string }
	/** What the user wrote, from any client or channel, so every open client shows the same conversation. */
	| { type: "user_message"; text: string; id: number; at: string }
	| { type: "tasks"; tasks: TaskView[] }
	/** One task changed: it started, asked, was answered, spent tokens or ended. */
	| { type: "task"; task: TaskView }
	| { type: "triggers"; triggers: TriggerView[] }
	/** A saved schedule, next-run state or firing count changed. Clients refetch the list. */
	| { type: "triggers_changed" }
	/** Who operates the browser changed. */
	| { type: "browser"; control: BrowserView["control"]; task?: string }
	| { type: "notice"; text: string }
	| { type: "error"; message: string; id?: number; at?: string }
	/** The settings changed, or the Telegram bot's state did. Clients fetch GET /api/v1/settings again. */
	| { type: "settings" }
	/** A connector was added, changed or removed, its state or tools changed, or a sign-in started or ended. Clients fetch GET /api/v1/connectors again. */
	| { type: "connectors" }
	/** The skills on disk changed. Clients fetch GET /api/v1/skills again. */
	| { type: "skills" }
	/** Answer to follow_task. Entries up to `lastEntry` are fetched over HTTP; later ones arrive as task_entry. */
	| { type: "task_following"; taskId: string; lastEntry: number }
	/** A new entry of a followed task's conversation, or a changed one (same `n`). Only to clients that follow the task. */
	| { type: "task_entry"; taskId: string; entry: TaskEntryView }
	/** A piece of the text a followed task's session is writing. Not an entry; the next assistant entry replaces it. */
	| { type: "task_delta"; taskId: string; text: string }
	/** Every follow-up: the answer to list_followups. */
	| { type: "followups"; followups: FollowupView[] }
	/** A follow-up was added, changed, checked, ended or deleted. Carries the whole list, as `followups` does. */
	| { type: "followups_changed"; followups: FollowupView[] }
	/** Answer to task_message. */
	| ({ type: "task_message_outcome"; taskId: string } & ({ delivered: true; outcome: "answered" | "steered" | "reopened"; questionId?: string } | { delivered: false; code: string; reason: string }));

export interface UserChannel {
	readonly port: number;
	/** Delivers to every connected client. Dropped when nobody is connected. */
	send(message: ServerMessage): void;
	/** Delivers only to the clients that follow the task. */
	sendToFollowers(taskId: string, message: ServerMessage): void;
	/** Whether any connected client follows the task. */
	isFollowed(taskId: string): boolean;
	/** How many clients are connected right now. */
	clients(): number;
	stop(): Promise<void>;
}

export interface UserChannelHandlers {
	/** `respond` answers only the client that sent the message. */
	onClientMessage(message: ClientMessage, respond: (message: ServerMessage) => void): void;
	/** First message a client receives after connecting. */
	greeting(): ServerMessage;
	/** Called once a client is connected and has its greeting. */
	onConnect?(): void;
	/** Every request that is not a WebSocket handshake: the HTTP API and webhooks. */
	onHttp(request: Request, setIdleTimeout: (seconds: number) => void): Response | Promise<Response>;
}

/** Turns a line a person typed into a client message. Commands never go through a model. */
export function parseUserLine(line: string): ClientMessage | undefined {
	const text = line.trim();
	if (!text) return undefined;
	const [command, argument] = text.split(/\s+/, 2);
	if (text === "/tasks") return { type: "list_tasks" };
	if (text === "/new") return { type: "new_session" };
	if (text === "/triggers") return { type: "list_triggers" };
	if (text === "/followups") return { type: "list_followups" };
	if (text === "/browser") return { type: "browser_view" };
	if (text === "/takeover") return { type: "browser_takeover" };
	if (text === "/handback") return { type: "browser_handback" };
	if (command === "/kill" && argument) return { type: "cancel_task", taskId: argument };
	const toTask = /^\/task\s+(\S+)\s+(\S[\s\S]*)$/.exec(text);
	if (toTask?.[1] && toTask[2]) return { type: "task_message", taskId: toTask[1], text: toTask[2] };
	if (command === "/fire" && argument) return { type: "fire_trigger", name: argument };
	return { type: "user_message", text };
}

/** Plain text for a daemon message, for channels that show text only. Undefined for streaming pieces. */
export function renderServerMessage(message: ServerMessage): string | undefined {
	switch (message.type) {
		case "assistant_message":
		case "notice":
			return message.text;
		case "error":
			return `Error: ${message.message}`;
		case "task_message_outcome":
			if (!message.delivered) return `Not sent to task ${message.taskId}: ${message.reason}`;
			if (message.outcome === "answered") return `Task ${message.taskId} has your answer to ${message.questionId ?? "its question"}.`;
			return message.outcome === "reopened" ? `Task ${message.taskId} had finished. It is reopened with your message.` : `Task ${message.taskId} has your message.`;
		case "tasks":
			if (message.tasks.length === 0) return "No tasks yet.";
			return message.tasks
				.map((task) => {
					const progress = task.progress ? `\n  now: ${task.progress.text} (${task.progress.at.slice(11, 16)} UTC)` : "";
					return `${task.id} [${task.status}]${task.failure ? ` (${task.failure})` : ""} ${task.tokens} tokens: ${task.brief.slice(0, 100).replace(/\s+/g, " ")}${progress}`;
				})
				.join("\n");
		case "triggers":
			if (message.triggers.length === 0) return "No triggers yet.";
			return message.triggers
				.map((trigger) => {
					const when = trigger.kind === "webhook" ? `POST /hooks/${trigger.name}` : (trigger.schedule ?? "");
					const zone = trigger.timezone ? ` (${trigger.timezone})` : "";
					const next = trigger.nextRunAt ? `, next ${trigger.nextRunAt}` : "";
					const last = trigger.lastFiredAt ? `, last ${trigger.lastFiredAt.slice(0, 16)}` : "";
					const title = trigger.title ? ` "${trigger.title}"` : "";
					return `${trigger.name}${title} [${trigger.kind} ${when}${zone}] started ${trigger.fired}, dropped ${trigger.dropped}${last}${next}: ${trigger.brief.slice(0, 100).replace(/\s+/g, " ")}`;
				})
				.join("\n");
		case "followups":
			return renderFollowups(message.followups);
		default:
			return undefined;
	}
}

/** The follow-ups as a text channel shows them: the active ones, and the last few that ended. */
function renderFollowups(items: readonly FollowupView[]): string {
	if (items.length === 0) return "No follow-ups yet.";
	const active = items.filter((item) => item.status === "active");
	const ended = items.filter((item) => item.status !== "active").slice(-5);
	return [...active, ...ended]
		.map((item) => {
			const state = item.status === "active" ? `next ${item.nextDueAt.slice(0, 16)} UTC` : `${item.status}${item.endReason ? `: ${item.endReason}` : ""}`;
			const seen = item.lastObservation ? `\n  seen: ${item.lastObservation.slice(0, 150).replace(/\s+/g, " ")}` : "";
			const unknown = item.unknownStreak > 0 ? `\n  could not check the last ${item.unknownStreak} time(s)${item.backoffMinutes ? `, so it is looked at only every ${Math.round(item.backoffMinutes / 60)} h` : ""}` : "";
			return `${item.id} "${item.title}" [${state}]${seen}${unknown}`;
		})
		.join("\n");
}

export function parseClientMessage(raw: string): ClientMessage | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	if (typeof parsed !== "object" || parsed === null) return undefined;
	const { type, text, taskId, name, timezone } = parsed as Record<string, unknown>;
	if (type === "user_message" && typeof text === "string" && text.trim() !== "") {
		const zone = clientTimezone(timezone);
		return { type, text, ...(zone ? { timezone: zone } : {}) };
	}
	if (type === "list_tasks" || type === "new_session" || type === "list_triggers" || type === "browser_view") return { type };
	if (type === "list_followups") return { type };
	if (type === "browser_takeover" || type === "browser_handback") return { type };
	if (type === "fire_trigger" && typeof name === "string" && name !== "") return { type, name };
	if (type === "cancel_task" && typeof taskId === "string" && taskId !== "") return { type, taskId };
	if ((type === "follow_task" || type === "unfollow_task") && typeof taskId === "string" && taskId !== "") return { type, taskId };
	if (type === "task_message" && typeof taskId === "string" && taskId !== "" && typeof text === "string" && text.trim() !== "") return { type, taskId, text };
	return undefined;
}
