// The user channel: the only path between the front session and the person.
// No Pi imports here.

/** Sent by a client. */
export type ClientMessage =
	| { type: "user_message"; text: string }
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
	| { type: "browser_handback" };

/** A ledger entry as shown to the person. */
export interface TaskView {
	id: string;
	status: "running" | "done" | "failed";
	brief: string;
	failure?: string;
	tokens: number;
	createdAt: string;
	updatedAt: string;
	finishedAt?: string;
	/** The trigger that started the task, when the user did not. */
	trigger?: string;
	/** The background session has asked something and is waiting for the answer. */
	waiting: boolean;
}

/** Everything about one task, for a detail view. */
export interface TaskDetail extends TaskView {
	/** What the background session reported when it finished. */
	summary?: string;
	questions: Array<{ id: string; text: string; askedAt: string; answer?: string; answeredAt?: string }>;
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
	brief: string;
	fired: number;
	dropped: number;
	lastFiredAt?: string;
}

/** Sent by the daemon. */
export type ServerMessage =
	/** First message on a connection. `lastMessageId` tells a client whether it has to fetch history. */
	| { type: "ready"; sessionId: string; lastMessageId?: number }
	| { type: "assistant_delta"; text: string }
	/** A finished message. `id` and `at` are its place in the conversation history. */
	| { type: "assistant_message"; text: string; id?: number; at?: string }
	/** What the user wrote, from any client or channel, so every open client shows the same conversation. */
	| { type: "user_message"; text: string; id: number; at: string }
	| { type: "tasks"; tasks: TaskView[] }
	/** One task changed: it started, asked, was answered, spent tokens or ended. */
	| { type: "task"; task: TaskView }
	| { type: "triggers"; triggers: TriggerView[] }
	/** Who operates the browser changed. */
	| { type: "browser"; control: BrowserView["control"]; task?: string }
	| { type: "notice"; text: string }
	| { type: "error"; message: string; id?: number; at?: string }
	/** The settings changed, or the Telegram bot's state did. Clients fetch GET /api/v1/settings again. */
	| { type: "settings" };

export interface UserChannel {
	readonly port: number;
	/** Delivers to every connected client. Dropped when nobody is connected. */
	send(message: ServerMessage): void;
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
	onHttp(request: Request): Response | Promise<Response>;
}

/** Turns a line a person typed into a client message. Commands never go through a model. */
export function parseUserLine(line: string): ClientMessage | undefined {
	const text = line.trim();
	if (!text) return undefined;
	const [command, argument] = text.split(/\s+/, 2);
	if (text === "/tasks") return { type: "list_tasks" };
	if (text === "/new") return { type: "new_session" };
	if (text === "/triggers") return { type: "list_triggers" };
	if (text === "/browser") return { type: "browser_view" };
	if (text === "/takeover") return { type: "browser_takeover" };
	if (text === "/handback") return { type: "browser_handback" };
	if (command === "/kill" && argument) return { type: "cancel_task", taskId: argument };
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
		case "tasks":
			if (message.tasks.length === 0) return "No tasks yet.";
			return message.tasks
				.map((task) => `${task.id} [${task.status}]${task.failure ? ` (${task.failure})` : ""} ${task.tokens} tokens: ${task.brief.slice(0, 100).replace(/\s+/g, " ")}`)
				.join("\n");
		case "triggers":
			if (message.triggers.length === 0) return "No triggers yet.";
			return message.triggers
				.map((trigger) => {
					const when = trigger.kind === "webhook" ? `POST /hooks/${trigger.name}` : (trigger.schedule ?? "");
					const last = trigger.lastFiredAt ? `, last ${trigger.lastFiredAt.slice(0, 16)}` : "";
					const title = trigger.title ? ` "${trigger.title}"` : "";
					return `${trigger.name}${title} [${trigger.kind} ${when}] started ${trigger.fired}, dropped ${trigger.dropped}${last}: ${trigger.brief.slice(0, 100).replace(/\s+/g, " ")}`;
				})
				.join("\n");
		default:
			return undefined;
	}
}

export function parseClientMessage(raw: string): ClientMessage | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	if (typeof parsed !== "object" || parsed === null) return undefined;
	const { type, text, taskId, name } = parsed as Record<string, unknown>;
	if (type === "user_message" && typeof text === "string" && text.trim() !== "") return { type, text };
	if (type === "list_tasks" || type === "new_session" || type === "list_triggers" || type === "browser_view") return { type };
	if (type === "browser_takeover" || type === "browser_handback") return { type };
	if (type === "fire_trigger" && typeof name === "string" && name !== "") return { type, name };
	if (type === "cancel_task" && typeof taskId === "string" && taskId !== "") return { type, taskId };
	return undefined;
}
