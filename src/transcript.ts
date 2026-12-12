// Reads raw transcripts: Pi session JSONL files, kept forever. Messages get a
// stable number (m1, m2, ...) so a handoff can point back at them.
// The file itself is parsed by Pi (parseSessionEntries), so a change of the
// session format arrives with the Pi version that makes it.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";

export type TranscriptRole = "user" | "assistant" | "tool" | "peer" | "memory";

export interface TranscriptMessage {
	/** Position in the transcript, starting at 1. Stable because the file is append-only. */
	n: number;
	role: TranscriptRole;
	text: string;
	time: string;
}

export interface Transcript {
	sessionId: string;
	file: string;
	/** When the session was created, from the file header. Empty when unknown. */
	startedAt: string;
	messages: TranscriptMessage[];
}

interface ContentBlock {
	type?: string;
	text?: string;
	name?: string;
	arguments?: unknown;
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return (content as ContentBlock[])
		.map((block) => {
			if (block.type === "text") return block.text ?? "";
			if (block.type === "toolCall") return `[tool call ${block.name ?? "?"} ${JSON.stringify(block.arguments ?? {})}]`;
			return "";
		})
		.filter(Boolean)
		.join("\n");
}

/** Every entry of a session file, the header first, as Pi parses it. Empty when there is no file. */
export function readSessionFile(file: string): ReturnType<typeof parseSessionEntries> {
	if (!existsSync(file)) return [];
	// Pi skips lines it cannot parse, so a torn last line after a crash is harmless.
	return parseSessionEntries(readFileSync(file, "utf8"));
}

/** How many entries a session file holds, the header not counted: the same count as Pi's getEntryCount() for a session opened on it. */
export function sessionEntryCount(file: string | undefined): number {
	return file ? readSessionFile(file).filter((entry) => entry.type !== "session").length : 0;
}

/** Custom messages that our own memory layer injected. They are not part of the conversation. */
const MEMORY_TYPES = new Set(["recall"]);

export function loadTranscript(file: string): Transcript {
	const messages: TranscriptMessage[] = [];
	let sessionId = "";
	let startedAt = "";
	for (const entry of readSessionFile(file)) {
		const time = typeof entry.timestamp === "string" ? entry.timestamp : "";
		if (entry.type === "session") {
			sessionId = entry.id;
			startedAt = time;
		} else if (entry.type === "message") {
			const message = entry.message as { role?: string; content?: unknown; toolName?: string };
			const role = message.role;
			if (role !== "user" && role !== "assistant" && role !== "toolResult") continue;
			const text = textOf(message.content);
			if (!text) continue;
			messages.push({
				n: messages.length + 1,
				role: role === "toolResult" ? "tool" : role,
				text: role === "toolResult" ? `[result of ${message.toolName ?? "tool"}] ${text}` : text,
				time,
			});
		} else if (entry.type === "custom_message") {
			const text = textOf(entry.content);
			if (!text) continue;
			messages.push({ n: messages.length + 1, role: MEMORY_TYPES.has(entry.customType) ? "memory" : "peer", text, time });
		}
	}
	return { sessionId, file, startedAt, messages };
}

/** The session id in a transcript file name ("<time>_<id>.jsonl"), or undefined for other files. */
export function sessionIdOfFile(name: string): string | undefined {
	if (!name.endsWith(".jsonl")) return undefined;
	return name.slice(0, -".jsonl".length).split("_")[1] || undefined;
}

/** Finds a transcript by session id, or by a prefix of it that matches exactly one file. */
export function findTranscriptFile(sessionsDir: string, sessionId: string): string | undefined {
	if (!existsSync(sessionsDir) || !sessionId) return undefined;
	const matches = readdirSync(sessionsDir).filter((name) => sessionIdOfFile(name)?.startsWith(sessionId));
	return matches.length === 1 ? join(sessionsDir, matches[0] as string) : undefined;
}

export function listTranscriptFiles(sessionsDir: string): string[] {
	if (!existsSync(sessionsDir)) return [];
	return readdirSync(sessionsDir)
		.filter((name) => name.endsWith(".jsonl"))
		.sort()
		.map((name) => join(sessionsDir, name));
}

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)} [cut, ${text.length - max} more characters]` : text;
}

/** Renders messages as numbered lines, for a model to read. */
export function renderMessages(messages: readonly TranscriptMessage[], maxCharsPerMessage: number): string {
	return messages.map((m) => `[m${m.n}] ${m.role}: ${clip(m.text, maxCharsPerMessage)}`).join("\n\n");
}

/** The last few things the person and the assistant said to each other, oldest first. */
export function recentTurns(transcript: Transcript, count: number): TranscriptMessage[] {
	if (count <= 0) return [];
	const spoken = transcript.messages.filter((m) => (m.role === "user" || m.role === "assistant") && !m.text.startsWith("[tool call"));
	return spoken.slice(-count);
}
