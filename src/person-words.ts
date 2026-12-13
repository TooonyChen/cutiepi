// Whether a background session has received the person's own words (M15), read from its own
// entries. They are exactly what OUTWARD_STEPS_NOTE names: a plain user message after the task
// prompt (the person wrote in the task's view), and a <person_message> block the runtime
// attached to the task prompt, to an answer to the session's question (what `ask` returned) or
// to a requester's message (`peer.message`). The bus module alone builds that block and
// neutralises the tag in every other text that reaches these three places, so its presence
// there means the runtime attached it. A tag in a file, a page or a connector's result does not
// count: those are other entries, and they are not looked at.

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { LEGACY_REPORT_REMINDER } from "./task-talk.ts";

const textOf = (content: unknown): string => {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((block: { type?: string; text?: string }) => (block.type === "text" && block.text ? [block.text] : [])).join("\n");
};

const TAG = "<person_message>";

export function hasPersonWords(entries: readonly SessionEntry[]): boolean {
	let seenPrompt = false;
	for (const entry of entries) {
		if (entry.type === "custom_message") {
			if (entry.customType === "peer.message" && textOf(entry.content).includes(TAG)) return true;
			continue;
		}
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role === "toolResult") {
			if (message.toolName === "ask" && textOf(message.content).includes(TAG)) return true;
			continue;
		}
		if (message.role !== "user") continue;
		const text = textOf(message.content);
		if (!seenPrompt) {
			seenPrompt = true;
			if (text.includes(TAG)) return true;
			continue;
		}
		if (text !== LEGACY_REPORT_REMINDER) return true;
	}
	return false;
}
