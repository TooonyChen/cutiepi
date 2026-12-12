// The user channel: the only path between the front session and the person.
// No Pi imports here.

/** Sent by a client. */
export type ClientMessage = { type: "user_message"; text: string };

/** Sent by the daemon. */
export type ServerMessage =
	| { type: "ready"; sessionId: string }
	| { type: "assistant_delta"; text: string }
	| { type: "assistant_message"; text: string }
	| { type: "error"; message: string };

export interface UserChannel {
	readonly port: number;
	/** Delivers to every connected client. Dropped when nobody is connected. */
	send(message: ServerMessage): void;
	stop(): Promise<void>;
}

export interface UserChannelHandlers {
	onUserMessage(text: string): void;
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
	const { type, text } = parsed as Record<string, unknown>;
	if (type === "user_message" && typeof text === "string" && text.trim() !== "") return { type, text };
	return undefined;
}
