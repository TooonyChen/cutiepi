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
	| { type: "browser_view" };

/** A ledger entry as shown to the person. */
export interface TaskView {
	id: string;
	status: "running" | "done" | "failed";
	brief: string;
	failure?: string;
	tokens: number;
}

/** A trigger as shown to the person. Never carries a webhook secret. */
export interface TriggerView {
	name: string;
	kind: "cron" | "at" | "webhook";
	schedule?: string;
	brief: string;
	fired: number;
	dropped: number;
	lastFiredAt?: string;
}

/** Sent by the daemon. */
export type ServerMessage =
	| { type: "ready"; sessionId: string }
	| { type: "assistant_delta"; text: string }
	| { type: "assistant_message"; text: string }
	| { type: "tasks"; tasks: TaskView[] }
	| { type: "triggers"; triggers: TriggerView[] }
	| { type: "notice"; text: string }
	| { type: "error"; message: string };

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
	/** Plain HTTP requests (webhooks). Return undefined to let the request fall through. */
	onHttp?(request: Request, url: URL): Promise<Response | undefined>;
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
					return `${trigger.name} [${trigger.kind} ${when}] started ${trigger.fired}, dropped ${trigger.dropped}${last}: ${trigger.brief.slice(0, 100).replace(/\s+/g, " ")}`;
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
	if (type === "fire_trigger" && typeof name === "string" && name !== "") return { type, name };
	if (type === "cancel_task" && typeof taskId === "string" && taskId !== "") return { type, taskId };
	return undefined;
}
