// A compact record of every model call: when it was sent, what the HTTP answer
// was, when the first piece of the stream arrived, how the message ended, and
// every automatic retry. No prompts and no replies, so it is always on and a
// slow or stuck turn can be explained afterwards.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentSession, ExtensionFactory } from "@earendil-works/pi-coding-agent";

export type ModelLogLine =
	| { event: "request" }
	| { event: "response"; status: number; ms: number; retryAfter?: string }
	| { event: "first_chunk"; ms: number }
	| { event: "message"; ms: number; stopReason: string; chunks: number; quietMs: number; error?: string }
	| { event: "retry"; attempt: number; maxAttempts: number; delayMs: number; error: string }
	| { event: "retry_end"; success: boolean; attempt: number; error?: string }
	| { event: "turn_timeout"; afterMs: number; reason: string }
	| { event: "search"; via: "endpoint" | "search API" | "none"; ms: number; input?: number; output?: number; searches?: number; fellBack?: string };

export interface ModelLog {
	/** Goes into the session's extensions. */
	extension: ExtensionFactory;
	/** Call once the session exists. Returns a function that stops listening. */
	attach(session: AgentSession): () => void;
	/** Milliseconds since the model last showed a sign of life in a call that is still open. Undefined between calls. */
	silentForMs(): number | undefined;
	write(line: ModelLogLine): void;
}

export function createModelLog(file: string, sessionLabel: string, now: () => number = Date.now): ModelLog {
	mkdirSync(dirname(file), { recursive: true });
	let requestedAt: number | undefined;
	let lastSignAt: number | undefined;
	let chunks = 0;
	/** The longest gap between two signs of life within the current call. */
	let quietMs = 0;

	const write = (line: ModelLogLine) => {
		appendFileSync(file, `${JSON.stringify({ time: new Date(now()).toISOString(), session: sessionLabel, ...line })}\n`);
	};
	const sign = () => {
		const at = now();
		if (lastSignAt !== undefined) quietMs = Math.max(quietMs, at - lastSignAt);
		lastSignAt = at;
	};

	return {
		write,
		silentForMs: () => (requestedAt !== undefined && lastSignAt !== undefined ? now() - lastSignAt : undefined),
		extension(pi) {
			pi.on("before_provider_request", () => {
				requestedAt = now();
				lastSignAt = requestedAt;
				chunks = 0;
				quietMs = 0;
				write({ event: "request" });
			});
			pi.on("after_provider_response", (event) => {
				sign();
				const retryAfter = event.headers["retry-after"];
				write({ event: "response", status: event.status, ms: now() - (requestedAt ?? now()), ...(retryAfter ? { retryAfter } : {}) });
			});
			pi.on("provider_stream_event", () => {
				sign();
				if (chunks++ === 0) write({ event: "first_chunk", ms: now() - (requestedAt ?? now()) });
			});
		},
		attach(session) {
			return session.subscribe((event) => {
				if (event.type === "message_end" && event.message.role === "assistant") {
					sign();
					const message = event.message;
					write({
						event: "message",
						ms: now() - (requestedAt ?? now()),
						stopReason: message.stopReason,
						chunks,
						quietMs,
						...(message.stopReason === "error" ? { error: message.errorMessage ?? "unknown error" } : {}),
					});
					requestedAt = undefined;
					lastSignAt = undefined;
				} else if (event.type === "auto_retry_start") {
					write({ event: "retry", attempt: event.attempt, maxAttempts: event.maxAttempts, delayMs: event.delayMs, error: event.errorMessage });
				} else if (event.type === "auto_retry_end") {
					write({ event: "retry_end", success: event.success, attempt: event.attempt, ...(event.finalError ? { error: event.finalError } : {}) });
				}
			});
		},
	};
}
