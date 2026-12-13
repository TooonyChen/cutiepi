// The message bus between sessions. Exactly four message types exist, and
// this module is the only place that turns one into text a model will read.
// No Pi imports here.

export type PeerMessage =
	| { type: "task"; taskId: string; from: string; to: string; brief: string; resultPath: string }
	| { type: "question"; taskId: string; questionId: string; from: string; to: string; text: string }
	/** The requester writes to its task again: to steer it while it works, or to reopen it once it has finished. */
	| { type: "message"; taskId: string; from: string; to: string; text: string }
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
				"- Only ask, progress and report reach the requester. It does not read your plain text replies.",
				"- When the work is long, call the progress tool with one short line at each main step (not at every command), so the requester can see where you are. It wakes nobody.",
				'- The requester may write to you again while you work, in a <peer_message type="message">. It updates this brief. It comes from the session that gave you the task, not from the person.',
			].join("\n");
		case "question":
			return peerEnvelope(
				{ type: "question", task: message.taskId, question: message.questionId, from: message.from },
				message.text,
			);
		case "message":
			return peerEnvelope({ type: "message", task: message.taskId, from: message.from }, message.text);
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

/** What the person said to a task directly, for the record the front session keeps of it. */
export interface TaskTalkRecord {
	taskId: string;
	/** message: the task was working. answer: it answered the task's question. reopen: the task had finished and was reopened. */
	kind: "message" | "answer" | "reopen";
	text: string;
	questionId?: string;
}

/**
 * The record of a direct exchange, as the front session reads it. It is a runtime notice,
 * because the runtime is what saw the exchange. The person's words stay inside their own
 * tag, neutralised like any envelope body, so they cannot pose as the runtime or a peer.
 */
export function renderTaskTalkRecord(record: TaskTalkRecord): string {
	const task = record.taskId.replace(/[^\w.:-]/g, "");
	const question = (record.questionId ?? "").replace(/[^\w.:-]/g, "");
	const what =
		record.kind === "answer"
			? `The person answered question ${question} of task ${task} themselves, in that task's own view. The task has the answer, so the question needs no reply from you.`
			: record.kind === "reopen"
				? `The person wrote to task ${task} in that task's own view. The task had finished, so it was reopened and is working again. Its result will reach you as before.`
				: `The person wrote to task ${task} in that task's own view while it was working. The task's session received it.`;
	let body = record.text;
	for (const tag of ["person_to_task", "peer_message", "runtime_notice"]) body = neutralise(body, tag);
	return [
		"<runtime_notice>",
		`${what} This is a record of what was said there, so that you know. It was not said to you, and nothing needs doing now.`,
		`<person_to_task ${attributes({ task })}>`,
		body,
		"</person_to_task>",
		"</runtime_notice>",
	].join("\n");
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

	/** Whether a session is live on the bus, so a message to it would arrive. */
	has(sessionId: string): boolean {
		return this.endpoints.has(sessionId);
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
