// The message bus between sessions. Exactly three message types exist, and
// this module is the only place that turns one into text a model will read.
// No Pi imports here.

export type PeerMessage =
	| { type: "task"; taskId: string; from: string; to: string; brief: string; resultPath: string }
	| { type: "question"; taskId: string; questionId: string; from: string; to: string; text: string }
	| {
			type: "result";
			taskId: string;
			from: string;
			to: string;
			status: "done" | "failed";
			summary: string;
			resultPath: string;
			/** Set when the task was started by a trigger and not by the receiver. */
			trigger?: string;
	  };

export interface DeliveryOptions {
	/** When false the message is stored for the receiver's next turn and does not wake it. */
	wake: boolean;
}

/** A session's inbox. The implementation decides how each message type enters the session. */
export interface Endpoint {
	deliver(message: PeerMessage, text: string, options: DeliveryOptions): void;
}

/** A summary longer than this is cut. The full result stays in the result file. */
export const MAX_SUMMARY_CHARS = 4000;

/** Makes sure a body cannot close its wrapper early or open a fake one. */
function neutralise(body: string, tag: string): string {
	return body.replace(new RegExp(`<(/?${tag})`, "gi"), "&lt;$1");
}

function attributes(values: Record<string, string>): string {
	return Object.entries(values)
		.map(([name, value]) => `${name}="${value.replace(/[^\w.:-]/g, "")}"`)
		.join(" ");
}

/**
 * The envelope every question and result is wrapped in. Pi delivers these to
 * the model with role "user", so the envelope is the only thing that tells
 * the model this is data from a peer and not the person talking.
 */
function peerEnvelope(attrs: Record<string, string>, body: string): string {
	// A peer must not be able to pose as the runtime either.
	return `<peer_message ${attributes(attrs)}>\n${neutralise(neutralise(body, "peer_message"), "runtime_notice")}\n</peer_message>`;
}

export function renderPeerMessage(message: PeerMessage): string {
	switch (message.type) {
		case "task":
			return [
				"You are a background session. Another session delegated this task to you.",
				"",
				`<task id="${message.taskId}">`,
				neutralise(message.brief, "task"),
				"</task>",
				"",
				"How to finish:",
				`- Write the full result to this file: ${message.resultPath}`,
				"- Then call the report tool with a short summary. That closes the task.",
				"- If you cannot proceed without a decision only the requester can make, call the ask tool with one specific question and wait for the answer.",
				"- Nobody reads your plain text replies. Only ask and report reach the requester.",
			].join("\n");
		case "question":
			return peerEnvelope(
				{ type: "question", task: message.taskId, question: message.questionId, from: message.from },
				message.text,
			);
		case "result": {
			const summary =
				message.summary.length > MAX_SUMMARY_CHARS
					? `${message.summary.slice(0, MAX_SUMMARY_CHARS)}\n[summary cut here; the full result is in the file below]`
					: message.summary;
			return peerEnvelope(
				{
					type: "result",
					task: message.taskId,
					status: message.status,
					from: message.from,
					...(message.trigger ? { trigger: message.trigger } : {}),
				},
				`${summary}\n\nFull result file: ${message.resultPath}`,
			);
		}
	}
}

export class Bus {
	private readonly endpoints = new Map<string, Endpoint>();
	private readonly observers = new Set<(message: PeerMessage, options: DeliveryOptions) => void>();

	/** Calls `observer` for every message that reaches an endpoint, before the endpoint gets it. */
	observe(observer: (message: PeerMessage, options: DeliveryOptions) => void): () => void {
		this.observers.add(observer);
		return () => this.observers.delete(observer);
	}

	/** Returns a function that removes the endpoint again. */
	register(sessionId: string, endpoint: Endpoint): () => void {
		this.endpoints.set(sessionId, endpoint);
		return () => {
			if (this.endpoints.get(sessionId) === endpoint) this.endpoints.delete(sessionId);
		};
	}

	/** Returns false when the receiving session is not live. */
	send(message: PeerMessage, options: DeliveryOptions = { wake: true }): boolean {
		const endpoint = this.endpoints.get(message.to);
		if (!endpoint) return false;
		for (const observer of this.observers) observer(message, options);
		endpoint.deliver(message, renderPeerMessage(message), options);
		return true;
	}
}
