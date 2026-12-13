// The memory tools, as Pi extensions. The front session gets notes read and write,
// history search and read, and the recall that runs on every user message. A background
// session gets history search and read only.

import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Claim } from "./handoff.ts";
import { contentWords, type HistoryIndex } from "./history-index.ts";
import { type Notes, StaleNotesError } from "./notes.ts";
import { findTranscriptFile, loadTranscript, renderMessages } from "./transcript.ts";

/** What reading history needs. */
export interface HistoryDeps {
	index: HistoryIndex;
	sessionsDir: string;
}

export interface MemoryDeps extends HistoryDeps {
	notes: Notes;
	/** Session whose handoff is already in the system prompt in full. Its claims are not recalled again. */
	seededFromSession?: string | undefined;
	log?: (line: string) => void;
}

const RECALL_HITS = 3;
/**
 * A recall is injected without being asked for, so one shared word is not enough.
 * zg's BM25 score is no use as a threshold here: it counts words like "the" and "的",
 * and with a handful of handoffs every score is small.
 */
const RECALL_MIN_SHARED_WORDS = 2;
const SEARCH_HITS = 8;
const READ_MAX_MESSAGES = 40;
const READ_CHARS_PER_MESSAGE = 3000;

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: {} });
const pointer = (claim: Pick<Claim, "session" | "from" | "to">) =>
	`session ${claim.session} ${claim.from === claim.to ? `[m${claim.from}]` : `[m${claim.from}-m${claim.to}]`}`;
const claimLine = (claim: Claim) => `- ${claim.created.slice(0, 10)}: ${claim.text} (${pointer(claim)})`;

/** Handoff claims that share at least two content words with the text, best first. */
export async function recall(deps: MemoryDeps, query: string): Promise<Claim[]> {
	const words = contentWords(query);
	if (words.length < RECALL_MIN_SHARED_WORDS) return [];
	const hits = await deps.index.search(words.join(" "), {
		mode: "exact",
		kind: "claim",
		limit: RECALL_HITS * 4,
		// Recall runs before every reply, so it never waits for the index to be rebuilt.
		upToDate: false,
		excludeSessions: deps.seededFromSession ? [deps.seededFromSession] : [],
	});
	return hits
		.flatMap((hit) => {
			if (hit.kind !== "claim") return [];
			const claimText = hit.claim.text.toLowerCase();
			const shared = words.filter((word) => claimText.includes(word)).length;
			return shared >= RECALL_MIN_SHARED_WORDS ? [{ claim: hit.claim, shared, score: hit.score }] : [];
		})
		.sort((a, b) => b.shared - a.shared || b.score - a.score)
		.slice(0, RECALL_HITS)
		.map((hit) => hit.claim);
}

export function createMemoryTools(deps: MemoryDeps): ExtensionFactory {
	return (pi) => {
		/** Claims already injected into this session, so the same memory is not repeated every turn. */
		const recalled = new Set<string>();

		// Recall: on every user message, look the message up in the handoffs and put the
		// best hits in front of the model. Stored in the transcript, so the prefix stays stable.
		pi.on("before_agent_start", async (event) => {
			if (event.messageType !== "user") return;
			let found: Claim[];
			try {
				found = await recall(deps, event.prompt);
			} catch (error) {
				// A broken search must not stop the user from getting an answer.
				deps.log?.(`recall skipped: ${error instanceof Error ? error.message : String(error)}`);
				return;
			}
			const hits = found.filter((claim) => !recalled.has(`${claim.session}:${claim.from}:${claim.text}`));
			if (hits.length === 0) return;
			for (const claim of hits) recalled.add(`${claim.session}:${claim.from}:${claim.text}`);
			return {
				message: {
					customType: "recall",
					content: `<recall>\n${hits.map(claimLine).join("\n").replace(/<(\/?recall)/gi, "&lt;$1")}\n</recall>`,
					display: false,
				},
			};
		});

		pi.registerTool({
			name: "notes_read",
			label: "Read notes",
			description: "Read your durable notes and their current version number.",
			parameters: Type.Object({}),
			async execute() {
				const { version, text: body } = deps.notes.read();
				return text(`version: ${version}\n\n${body || "(the notes are empty)"}`);
			},
		});

		pi.registerTool({
			name: "notes_write",
			label: "Write notes",
			description:
				"Edit your durable notes. Use them for what should outlive this conversation: the user's preferences, decisions that were made, and ongoing projects. Make one small edit at a time and keep the notes short. The edit is refused if the notes changed since the version you name.",
			parameters: Type.Object({
				version: Type.Number({ description: "The version of the notes this edit is based on." }),
				action: Type.Union([Type.Literal("append"), Type.Literal("replace")], {
					description: "append adds a line at the end. replace swaps one exact piece of text for another.",
				}),
				text: Type.Optional(Type.String({ description: "For append: the line to add." })),
				old_text: Type.Optional(Type.String({ description: "For replace: text that occurs exactly once in the notes." })),
				new_text: Type.Optional(Type.String({ description: "For replace: what to put there. Empty deletes the old text." })),
			}),
			async execute(_toolCallId, params) {
				try {
					const result =
						params.action === "append"
							? deps.notes.edit(params.version, { action: "append", text: params.text ?? "" })
							: deps.notes.edit(params.version, {
									action: "replace",
									oldText: params.old_text ?? "",
									newText: params.new_text ?? "",
								});
					return text(`Saved. The notes are now at version ${result.version}.`);
				} catch (error) {
					if (error instanceof StaleNotesError) {
						throw new Error(`${error.message}\n\nversion: ${error.currentVersion}\n\n${error.currentText}`);
					}
					throw error;
				}
			},
		});

		registerHistoryTools(pi, deps);
	};
}

/**
 * History search and read only, for a background session: no notes tools are registered, and
 * no recall runs, since the person's messages to a task are about that task.
 */
export function createHistoryTools(deps: HistoryDeps): ExtensionFactory {
	return (pi) => registerHistoryTools(pi, deps);
}

function registerHistoryTools(pi: ExtensionAPI, deps: HistoryDeps): void {
	pi.registerTool({
		name: "history_search",
		label: "Search history",
		description:
			"Search earlier conversations by words or by meaning, in any language. Returns the closest handoff bullets and raw messages, best first, each with a pointer (a session id and message numbers). The search always returns its best guesses, so check that a result is about what you asked before you rely on it. Use history_read with a pointer to see the full messages.",
		parameters: Type.Object({
			query: Type.String({ description: "What to look for: a few words or a short question." }),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			// The asking session is left out: it already has its own conversation, and the
			// question it is asking right now would otherwise be the best match.
			const hits = await deps.index.search(params.query, {
				mode: "hybrid",
				limit: SEARCH_HITS,
				upToDate: true,
				excludeSessions: [ctx.sessionManager.getSessionId()],
			});
			if (hits.length === 0) return text("Nothing found.");
			const claims = hits.flatMap((hit) => (hit.kind === "claim" ? [claimLine(hit.claim)] : []));
			const messages = hits.flatMap((hit) =>
				hit.kind === "message"
					? [`- ${hit.message.role}: ${hit.message.text.slice(0, 300).replace(/\s+/g, " ")} (session ${hit.session} [m${hit.message.n}])`]
					: [],
			);
			const parts: string[] = [];
			if (claims.length > 0) parts.push("From handoffs:", ...claims);
			if (messages.length > 0) parts.push("From raw transcripts:", ...messages);
			return text(parts.join("\n"));
		},
	});

	pi.registerTool({
		name: "history_read",
		label: "Read history",
		description: "Read raw messages of an earlier conversation, given a pointer from a handoff or from history_search.",
		parameters: Type.Object({
			session: Type.String({ description: "The session id from the pointer." }),
			from: Type.Number({ description: "First message number, the N in [mN]." }),
			to: Type.Optional(Type.Number({ description: "Last message number. Defaults to the first." })),
		}),
		async execute(_toolCallId, params) {
			const file = findTranscriptFile(deps.sessionsDir, params.session.trim());
			if (!file) throw new Error(`No transcript found for session ${params.session}.`);
			const transcript = loadTranscript(file);
			const from = Math.max(1, Math.floor(params.from));
			const to = Math.min(transcript.messages.length, Math.floor(params.to ?? params.from), from + READ_MAX_MESSAGES - 1);
			const messages = transcript.messages.filter((m) => m.n >= from && m.n <= to && m.role !== "memory");
			if (messages.length === 0) {
				throw new Error(`Session ${transcript.sessionId} has messages m1 to m${transcript.messages.length}. Nothing in the range asked for.`);
			}
			return text(renderMessages(messages, READ_CHARS_PER_MESSAGE));
		},
	});
}

export const HISTORY_TOOLS = ["history_search", "history_read"];
export const MEMORY_TOOLS = ["notes_read", "notes_write", ...HISTORY_TOOLS];
