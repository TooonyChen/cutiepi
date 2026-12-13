// What a background session keeps word for word when Pi compacts its context: the task's first
// prompt, the person's direct messages, the requester's messages and the answers that hold the
// person's own words. Pi's compaction replaces
// everything before a cut point with a summary (measured in docs/pi-facts.md, M14), so these
// would otherwise survive only as a paraphrase. After a compaction, every request carries them
// again right after the summary, in one runtime notice built by the bus module.

import type { ExtensionFactory, SessionEntry } from "@earendil-works/pi-coding-agent";
import { type CarriedContext, renderCarriedContext } from "./bus.ts";
import { LEGACY_REPORT_REMINDER } from "./task-talk.ts";

const textOf = (content: unknown): string => {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((block: { type?: string; text?: string }) => (block.type === "text" && block.text ? [block.text] : [])).join("\n");
};

/**
 * What of a background session's entries the compaction summary stands for and must be carried:
 * the messages before the latest compaction's first kept entry. Undefined when the session was
 * never compacted. The first user message is the task prompt; every later user message is the
 * person's own words (nothing else enters a background session as a plain user message, except
 * the reminder of sessions from before M9); a `peer.message` is the requester's; an answer to a
 * question of the session's is carried when the runtime attached the person's words to it.
 */
export function carriedContext(entries: readonly SessionEntry[]): CarriedContext | undefined {
	let compaction = -1;
	entries.forEach((entry, index) => {
		if (entry.type === "compaction") compaction = index;
	});
	if (compaction < 0) return undefined;
	const firstKeptId = (entries[compaction] as Extract<SessionEntry, { type: "compaction" }>).firstKeptEntryId;
	const firstKept = entries.findIndex((entry) => entry.id === firstKeptId);
	// A kept entry that cannot be found: everything before the compaction is carried, as the summary stands for it.
	const end = firstKept >= 0 && firstKept < compaction ? firstKept : compaction;

	let taskPrompt: string | undefined;
	let seenPrompt = false;
	const messages: Array<CarriedContext["messages"][number]> = [];
	for (const [index, entry] of entries.entries()) {
		const summarised = index < end;
		if (entry.type === "custom_message") {
			if (summarised && entry.customType === "peer.message") messages.push({ by: "requester", text: textOf(entry.content) });
			continue;
		}
		// An answer to one of the session's questions that holds the person's own words: the tag is
		// built by the bus module alone and neutralised in every answer text, so its presence means
		// the runtime attached the words (M15). Such an answer may be the approval of an outward step.
		if (entry.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "ask") {
			const answer = textOf(entry.message.content);
			if (summarised && answer.includes("<person_message>")) messages.push({ by: "answer", text: answer });
			continue;
		}
		if (entry.type !== "message" || entry.message.role !== "user") continue;
		const text = textOf(entry.message.content);
		if (!seenPrompt) {
			seenPrompt = true;
			if (summarised) taskPrompt = text;
			continue;
		}
		if (summarised && text !== LEGACY_REPORT_REMINDER) messages.push({ by: "person", text });
	}
	return { ...(taskPrompt !== undefined ? { taskPrompt } : {}), messages };
}

/**
 * Puts the carried block right after the compaction summary in every request of a compacted
 * session. Nothing is written to the session file: the block is rebuilt from the file's own
 * entries each time, so it is the same after a resume, and a later compaction never summarises it.
 */
export const keepAcrossCompaction: ExtensionFactory = (pi) => {
	pi.on("context", (event, ctx) => {
		const at = event.messages.findIndex((message) => message.role === "compactionSummary");
		if (at < 0) return undefined;
		const carried = carriedContext(ctx.sessionManager.getBranch());
		const text = carried ? renderCarriedContext(carried) : "";
		if (!text) return undefined;
		const messages = [...event.messages];
		messages.splice(at + 1, 0, { role: "custom", customType: "runtime.notice", content: text, display: false, timestamp: Date.now() });
		return { messages };
	});
};
