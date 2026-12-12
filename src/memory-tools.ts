// The memory tools, as one Pi extension: notes read and write, history search
// and read, and the recall that runs on every user message.

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Claim, HandoffStore } from "./handoff.ts";
import { type Notes, StaleNotesError } from "./notes.ts";
import { search } from "./search.ts";
import { findTranscriptFile, listTranscriptFiles, loadTranscript, renderMessages } from "./transcript.ts";

export interface MemoryDeps {
	notes: Notes;
	handoffs: HandoffStore;
	sessionsDir: string;
	/** Session whose handoff is already in the system prompt in full. Its claims are not recalled again. */
	seededFromSession?: string | undefined;
}

const RECALL_HITS = 3;
/**
 * A recall is injected without being asked for, so one shared word is not enough.
 * BM25 scores are no use as a threshold here: with a handful of handoffs they are all small.
 */
const RECALL_MIN_MATCHED_TERMS = 2;
const SEARCH_HITS = 5;
const READ_MAX_MESSAGES = 40;
const READ_CHARS_PER_MESSAGE = 3000;

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: {} });
const pointer = (claim: Pick<Claim, "session" | "from" | "to">) =>
	`session ${claim.session} ${claim.from === claim.to ? `[m${claim.from}]` : `[m${claim.from}-m${claim.to}]`}`;

/** Handoff claims that share at least `minMatched` terms with the text, best first. */
export function recall(deps: MemoryDeps, query: string, limit: number, minMatched: number): Claim[] {
	const claims = deps.handoffs.claims().filter((claim) => claim.session !== deps.seededFromSession);
	return search(
		claims.map((claim) => ({ text: claim.text, value: claim })),
		query,
		limit * 4,
	)
		.filter((hit) => hit.matched >= minMatched)
		.slice(0, limit)
		.map((hit) => hit.value);
}

/**
 * Raw transcript messages that match the text, best first. Reads every transcript on each
 * call. The asking session is left out: it already has its own conversation, and the
 * question it is asking right now would otherwise be the best match.
 */
function searchTranscripts(deps: MemoryDeps, query: string, limit: number, askingSession: string) {
	const docs = listTranscriptFiles(deps.sessionsDir).flatMap((file) => {
		const transcript = loadTranscript(file);
		if (transcript.sessionId === askingSession) return [];
		return transcript.messages
			.filter((m) => m.role !== "memory")
			.map((m) => ({ text: m.text, value: { session: transcript.sessionId, message: m } }));
	});
	return search(docs, query, limit).map((hit) => hit.value);
}

export function createMemoryTools(deps: MemoryDeps): ExtensionFactory {
	return (pi) => {
		/** Claims already injected into this session, so the same memory is not repeated every turn. */
		const recalled = new Set<string>();

		// Recall: on every user message, look the message up in the handoffs and put the
		// best hits in front of the model. Stored in the transcript, so the prefix stays stable.
		pi.on("before_agent_start", (event) => {
			if (event.messageType !== "user") return;
			const hits = recall(deps, event.prompt, RECALL_HITS, RECALL_MIN_MATCHED_TERMS).filter(
				(claim) => !recalled.has(`${claim.session}:${claim.from}:${claim.text}`),
			);
			if (hits.length === 0) return;
			for (const claim of hits) recalled.add(`${claim.session}:${claim.from}:${claim.text}`);
			const lines = hits.map((claim) => `- ${claim.created.slice(0, 10)}: ${claim.text} (${pointer(claim)})`);
			return {
				message: {
					customType: "recall",
					content: `<recall>\n${lines.join("\n").replace(/<(\/?recall)/gi, "&lt;$1")}\n</recall>`,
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

		pi.registerTool({
			name: "history_search",
			label: "Search history",
			description:
				"Search earlier conversations. Returns matching handoff bullets and matching raw messages, each with a pointer (a session id and message numbers). Use history_read with a pointer to see the full messages.",
			parameters: Type.Object({
				query: Type.String({ description: "Words to look for." }),
			}),
			async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
				const claims = recall({ ...deps, seededFromSession: undefined }, params.query, SEARCH_HITS, 1);
				const messages = searchTranscripts(deps, params.query, SEARCH_HITS, ctx.sessionManager.getSessionId());
				if (claims.length === 0 && messages.length === 0) return text("Nothing found.");
				const parts: string[] = [];
				if (claims.length > 0) {
					parts.push("From handoffs:", ...claims.map((claim) => `- ${claim.created.slice(0, 10)}: ${claim.text} (${pointer(claim)})`));
				}
				if (messages.length > 0) {
					parts.push(
						"From raw transcripts:",
						...messages.map(
							({ session, message }) =>
								`- ${message.role}: ${message.text.slice(0, 300).replace(/\s+/g, " ")} (session ${session} [m${message.n}])`,
						),
					);
				}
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
	};
}

export const MEMORY_TOOLS = ["notes_read", "notes_write", "history_search", "history_read"];
