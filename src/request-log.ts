// Development aid: append every outgoing model request to a JSONL file,
// so the real prompt and message roles can be inspected.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

export function requestLogExtension(file: string, sessionLabel: string): ExtensionFactory {
	mkdirSync(dirname(file), { recursive: true });
	return (pi) => {
		pi.on("before_provider_request", (event) => {
			const line = { time: new Date().toISOString(), session: sessionLabel, payload: event.payload };
			appendFileSync(file, `${JSON.stringify(line)}\n`);
		});
	};
}
