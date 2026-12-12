// Reads raw transcripts: Pi session JSONL files, kept forever. Messages get a
// stable number (m1, m2, ...) so a handoff can point back at them.
// No Pi imports here: the file format is documented in Pi's docs/session-format.md.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

/** Custom messages that our own memory layer injected. They are not part of the conversation. */
const MEMORY_TYPES = new Set(["recall"]);

export function loadTranscript(file: string): Transcript {
	const messages: TranscriptMessage[] = [];
	let sessionId = "";
	let startedAt = "";
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (!line.trim()) continue;
		let entry: Record<string, unknown>;
		try {
			entry = JSON.parse(line) as Record<string, unknown>;
		} catch {
			continue; // A torn last line after a crash must not make the transcript unreadable.
		}
		const time = typeof entry.timestamp === "string" ? entry.timestamp : "";
		if (entry.type === "session" && typeof entry.id === "string") {
			sessionId = entry.id;
			startedAt = time;
		} else if (entry.type === "message") {
			const message = entry.message as { role?: string; content?: unknown; toolName?: string } | undefined;
			const role = message?.role;
			if (role !== "user" && role !== "assistant" && role !== "toolResult") continue;
			const text = textOf(message?.content);
			if (!text) continue;
			messages.push({
				n: messages.length + 1,
				role: role === "toolResult" ? "tool" : role,
				text: role === "toolResult" ? `[result of ${message?.toolName ?? "tool"}] ${text}` : text,
				time,
			});
		} else if (entry.type === "custom_message") {
			const text = textOf(entry.content);
			if (!text) continue;
			const customType = typeof entry.customType === "string" ? entry.customType : "";
			messages.push({ n: messages.length + 1, role: MEMORY_TYPES.has(customType) ? "memory" : "peer", text, time });
		}
	}
	return { sessionId, file, startedAt, messages };
}

/** Finds a transcript by session id, or by a prefix of it that matches exactly one file. */
export function findTranscriptFile(sessionsDir: string, sessionId: string): string | undefined {
	if (!existsSync(sessionsDir) || !sessionId) return undefined;
	const matches = readdirSync(sessionsDir).filter(
		(name) => name.endsWith(".jsonl") && (name.split("_")[1] ?? "").startsWith(sessionId),
	);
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
