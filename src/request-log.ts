// Development aid: append every outgoing model request to a JSONL file,
// so the real prompt and message roles can be inspected.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

/** One request as a line of the file. Also for a model request made outside a session (the endpoint's web search). */
export function logRequest(file: string, sessionLabel: string, payload: unknown): void {
	mkdirSync(dirname(file), { recursive: true });
	appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), session: sessionLabel, payload })}\n`);
}

export function requestLogExtension(file: string, sessionLabel: string): ExtensionFactory {
	mkdirSync(dirname(file), { recursive: true });
	return (pi) => {
		pi.on("before_provider_request", (event) => logRequest(file, sessionLabel, event.payload));
	};
}
