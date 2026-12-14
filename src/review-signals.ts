// Whether a finished task did enough to learn from, so that a review of it is worth its cost
// (M22). Measured on what the task's session files hold, never asked of a model. Hermes Agent
// starts its background skill review after a set number of tool-calling iterations since the last
// review or skill write (`skills.creation_nudge_interval`, 10 by default); cutiepi reviews a task
// once it has ended, so the same idea is counted over the task's run: its tool calls, a tool that
// failed and then worked, and the person's own words reaching it (a direct message, an answer to
// its question, a requester's message that carried them) or a reopening. Writing a skill itself
// starts the count again, as Hermes's counter starts again at each skill write: what came before
// it is what the task already saved. No Pi imports here.

import { isAbsolute, relative, resolve } from "node:path";
import { carriesPersonWords } from "./bus.ts";
import type { Task } from "./ledger.ts";
import { LEGACY_REPORT_REMINDER } from "./task-talk.ts";

/** Tool calls that make a review worth it on their own: Hermes's default nudge interval. */
export const REVIEW_MIN_TOOL_CALLS = 10;
/** A tool that failed and then worked counts once the task made at least this many calls. */
export const REVIEW_MIN_CALLS_WITH_RECOVERY = 3;
/** The person's words or a reopening count once the task did at least this much work. */
export const REVIEW_MIN_CALLS_WITH_CORRECTION = 1;

/** Calls that are bookkeeping, not work: the result, a progress line, a question (its answer counts as the person's words when it is theirs). */
const NOT_WORK = new Set(["report", "progress", "ask"]);
/** Tools that write files: a call of one into the skills directory starts the count again. */
const FILE_WRITERS = new Set(["write", "edit"]);

export interface ReviewSignals {
	/** Tool calls of the task and its subtasks, bookkeeping left out. */
	toolCalls: number;
	/** Times a tool failed and the same tool then worked, in one session. */
	recovered: number;
	/** The person's own words that reached the task's sessions after their first prompt. */
	personWords: number;
	/** Times the task was reopened. */
	reopened: number;
}

export type ReviewReason = "tool_calls" | "recovered" | "corrected";

/** The parts of a Pi session entry this module reads. */
interface EntryLike {
	type: string;
	timestamp: string;
}

interface Block {
	type?: string;
	id?: string;
	name?: string;
	text?: string;
	arguments?: unknown;
}

interface MessageLike {
	role?: string;
	content?: unknown;
	toolCallId?: string;
	toolName?: string;
	isError?: boolean;
}

const blocks = (content: unknown): Block[] => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? (content as Block[]) : []);
const textOf = (content: unknown) =>
	blocks(content)
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("\n");

const inside = (path: string, root: string) => {
	const rel = relative(root, path);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Whether a tool call writes into the skills directory, as far as its arguments say. */
function writesSkills(block: Block, skillsDir: string, cwd: string): boolean {
	const args = (block.arguments ?? {}) as Record<string, unknown>;
	if (block.name && FILE_WRITERS.has(block.name) && typeof args.path === "string") return inside(resolve(cwd, args.path.replace(/^@/, "")), skillsDir);
	return block.name === "bash" && typeof args.command === "string" && args.command.includes(skillsDir);
}

/**
 * What one session did that counts, from entries timestamped after `since` and after its own last
 * write into the skills directory. Its first user message is its task prompt, never the person.
 */
export function sessionSignals(entries: readonly EntryLike[], options: { since?: number; skillsDir: string; cwd: string }): Omit<ReviewSignals, "reopened"> {
	const at = (entry: EntryLike) => Date.parse(entry.timestamp);
	const message = (entry: EntryLike) => (entry as { message?: MessageLike }).message ?? {};
	let from = options.since ?? Number.NEGATIVE_INFINITY;
	for (const entry of entries) {
		if (entry.type !== "message" || message(entry).role !== "assistant") continue;
		if (blocks(message(entry).content).some((block) => block.type === "toolCall" && writesSkills(block, options.skillsDir, options.cwd))) from = Math.max(from, at(entry));
	}
	const counted = { toolCalls: 0, recovered: 0, personWords: 0 };
	const failed = new Set<string>();
	let promptSeen = false;
	for (const entry of entries) {
		const after = at(entry) > from;
		if (entry.type === "custom_message") {
			const custom = entry as { customType?: string; content?: unknown };
			if (after && custom.customType === "peer.message" && carriesPersonWords("message", textOf(custom.content))) counted.personWords++;
			continue;
		}
		if (entry.type !== "message") continue;
		const { role, content, toolName, isError } = message(entry);
		if (role === "user") {
			// The first user message is the task prompt the runtime wrote; a later one is the person's own, from the task's view.
			if (!promptSeen) promptSeen = true;
			else if (after && textOf(content) !== LEGACY_REPORT_REMINDER) counted.personWords++;
			continue;
		}
		if (!after) continue;
		if (role === "assistant") {
			counted.toolCalls += blocks(content).filter((block) => block.type === "toolCall" && !NOT_WORK.has(block.name ?? "")).length;
		} else if (role === "toolResult" && toolName) {
			if (toolName === "ask") {
				if (!isError && carriesPersonWords("answer", textOf(content))) counted.personWords++;
				continue;
			}
			if (NOT_WORK.has(toolName)) continue;
			if (isError) failed.add(toolName);
			else if (failed.delete(toolName)) counted.recovered++;
		}
	}
	return counted;
}

/** The signals of a task and its subtasks, counted after `since` (a review's earlier look at it). */
export function treeSignals(
	tree: ReadonlyArray<{ task: Task; entries: readonly EntryLike[] }>,
	options: { since?: string; skillsDir: string; cwd: string },
): ReviewSignals {
	const since = options.since ? Date.parse(options.since) : undefined;
	const total: ReviewSignals = { toolCalls: 0, recovered: 0, personWords: 0, reopened: 0 };
	for (const { task, entries } of tree) {
		const counted = sessionSignals(entries, { ...(since !== undefined ? { since } : {}), skillsDir: options.skillsDir, cwd: options.cwd });
		total.toolCalls += counted.toolCalls;
		total.recovered += counted.recovered;
		total.personWords += counted.personWords;
		total.reopened += (task.events ?? []).filter((event) => event.kind === "reopened" && (since === undefined || Date.parse(event.at) > since)).length;
	}
	return total;
}

/** Why these signals make a review worth it. Empty: the task did too little to learn from. */
export function reviewReasons(signals: ReviewSignals): ReviewReason[] {
	const reasons: ReviewReason[] = [];
	if (signals.toolCalls >= REVIEW_MIN_TOOL_CALLS) reasons.push("tool_calls");
	if (signals.recovered > 0 && signals.toolCalls >= REVIEW_MIN_CALLS_WITH_RECOVERY) reasons.push("recovered");
	if (signals.personWords + signals.reopened > 0 && signals.toolCalls >= REVIEW_MIN_CALLS_WITH_CORRECTION) reasons.push("corrected");
	return reasons;
}
