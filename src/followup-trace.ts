// The record of what one follow-up check did: each tool call with a one-line summary,
// whether it worked, and the start of its output, cut and redacted the way a task's
// conversation is. It is read by the person, never by a model.

import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { TraceStep } from "./followups.ts";
import { STEP_OUTPUT_CHARS, summariseCall } from "./task-conversation.ts";

/** The text of a tool result: its text blocks, joined. */
function resultText(result: unknown): string {
	const content = result && typeof result === "object" ? (result as { content?: unknown }).content : undefined;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) => (block && typeof block === "object" && (block as { type?: unknown }).type === "text" ? String((block as { text?: unknown }).text ?? "") : ""))
		.filter(Boolean)
		.join("\n");
}

/**
 * Listens to a check session and keeps its tool calls, in the order they were made. A call the
 * guard refused, or one to a tool the session does not have, is a step with status error, and so
 * is one that never finished because the session was stopped.
 */
export function traceRecorder(redact: (text: string) => string) {
	const steps: TraceStep[] = [];
	/** Steps whose call has started and not finished, by tool call id. */
	const open = new Map<string, TraceStep>();
	const stepFor = (id: string, tool: string, args: unknown): TraceStep => {
		const step: TraceStep = { tool, summary: redact(summariseCall(args)), status: "error", output: "(it never finished)" };
		steps.push(step);
		open.set(id, step);
		return step;
	};
	return {
		attach(session: AgentSession): () => void {
			return session.subscribe((event) => {
				if (event.type === "tool_execution_start") {
					stepFor(event.toolCallId, event.toolName, event.args);
				} else if (event.type === "tool_execution_end") {
					const step = open.get(event.toolCallId) ?? stepFor(event.toolCallId, event.toolName, undefined);
					open.delete(event.toolCallId);
					const output = redact(resultText(event.result));
					step.status = event.isError ? "error" : "ok";
					step.output = output.slice(0, STEP_OUTPUT_CHARS);
					if (output.length > STEP_OUTPUT_CHARS) {
						step.outputTruncated = true;
						step.outputChars = output.length;
					}
				}
			});
		},
		steps: (): TraceStep[] => steps.map((step) => ({ ...step })),
	};
}
