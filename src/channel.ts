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
	| { type: "new_session" };

/** A ledger entry as shown to the person. */
export interface TaskView {
	id: string;
	status: "running" | "done" | "failed";
	brief: string;
	failure?: string;
	tokens: number;
}

/** Sent by the daemon. */
export type ServerMessage =
	| { type: "ready"; sessionId: string }
	| { type: "assistant_delta"; text: string }
	| { type: "assistant_message"; text: string }
	| { type: "tasks"; tasks: TaskView[] }
	| { type: "notice"; text: string }
	| { type: "error"; message: string };

export interface UserChannel {
	readonly port: number;
	/** Delivers to every connected client. Dropped when nobody is connected. */
	send(message: ServerMessage): void;
	stop(): Promise<void>;
}

export interface UserChannelHandlers {
	/** `respond` answers only the client that sent the message. */
	onClientMessage(message: ClientMessage, respond: (message: ServerMessage) => void): void;
	/** First message a client receives after connecting. */
	greeting(): ServerMessage;
}

export function parseClientMessage(raw: string): ClientMessage | undefined {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}
	if (typeof parsed !== "object" || parsed === null) return undefined;
	const { type, text, taskId } = parsed as Record<string, unknown>;
	if (type === "user_message" && typeof text === "string" && text.trim() !== "") return { type, text };
	if (type === "list_tasks" || type === "new_session") return { type };
	if (type === "cancel_task" && typeof taskId === "string" && taskId !== "") return { type, taskId };
	return undefined;
}
