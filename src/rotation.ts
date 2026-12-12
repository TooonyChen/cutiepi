// Context rotation: when to replace the front session with a fresh one, and
// what the fresh one starts with. No Pi imports here.

import { type Handoff, handoffIndex } from "./handoff.ts";
import { renderMessages, type TranscriptMessage } from "./transcript.ts";

export interface RotationPolicy {
	/** Rotate once the front session's context holds this many tokens. */
	atTokens: number;
	/** Nothing is rotated until the conversation has been quiet for this long. */
	quietMs: number;
	/** Rotate after this much time without any activity. */
	idleMs: number;
	/** Local hour (0 to 23) of the nightly fallback. -1 turns it off. */
	nightlyHour: number;
}

export interface RotationInputs {
	now: Date;
	/** Tokens in the front session's context, when known. */
	contextTokens: number | null;
	/** The front session is in the middle of a turn. */
	frontBusy: boolean;
	/** Tasks the front session delegated that are still running. Their results are addressed to it. */
	runningTasks: number;
	lastActivityAt: Date;
	sessionStartedAt: Date;
	/** User messages this session has received. A session nobody talked to has nothing to hand off. */
	userTurns: number;
}

export type RotationReason = "tokens" | "idle" | "nightly";

/** Decides whether to rotate now. Never in the middle of an exchange with the user. */
export function rotationReason(policy: RotationPolicy, inputs: RotationInputs): RotationReason | undefined {
	if (inputs.frontBusy || inputs.runningTasks > 0 || inputs.userTurns === 0) return undefined;
	const quietFor = inputs.now.getTime() - inputs.lastActivityAt.getTime();
	if (quietFor < policy.quietMs) return undefined;

	if (inputs.contextTokens !== null && inputs.contextTokens >= policy.atTokens) return "tokens";
	if (quietFor >= policy.idleMs) return "idle";
	if (policy.nightlyHour >= 0) {
		const lastNightly = new Date(inputs.now);
		lastNightly.setHours(policy.nightlyHour, 0, 0, 0);
		if (lastNightly > inputs.now) lastNightly.setDate(lastNightly.getDate() - 1);
		if (inputs.sessionStartedAt < lastNightly) return "nightly";
	}
	return undefined;
}

/** How many older handoffs are listed by title in the system prompt. */
const INDEX_LIMIT = 30;
const RECENT_TURN_CHARS = 1500;

const escapeTag = (text: string, tag: string) => text.replace(new RegExp(`<(/?${tag})`, "gi"), "&lt;$1");

/**
 * What a front session starts with: the base prompt, then the durable notes,
 * the index of older handoffs, the latest handoff in full, and the last few
 * raw turns of the session it replaces.
 */
export function buildFrontPrompt(input: {
	base: string;
	/** Instructions that depend on how the daemon is set up. They follow the base prompt. */
	extra?: string;
	notes: { version: number; text: string };
	handoffs: readonly Handoff[];
	/** Handoff of the session this one replaces. */
	latest: Handoff | undefined;
	recent: readonly TranscriptMessage[];
}): string {
	const parts = input.extra ? [input.base, input.extra] : [input.base];
	parts.push(
		`<notes version="${input.notes.version}">\n${escapeTag(input.notes.text.trim() || "(empty)", "notes")}\n</notes>`,
	);
	const older = input.handoffs.filter((handoff) => handoff.session !== input.latest?.session);
	if (older.length > 0) {
		parts.push(`<handoff_index>\n${escapeTag(handoffIndex(older, INDEX_LIMIT), "handoff_index")}\n</handoff_index>`);
	}
	if (input.latest) {
		parts.push(
			`<latest_handoff session="${input.latest.session}" created="${input.latest.created}">\n${escapeTag(`${input.latest.title}\n\n${input.latest.body}`, "latest_handoff")}\n</latest_handoff>`,
		);
		if (input.recent.length > 0) {
			parts.push(
				`<recent_turns session="${input.latest.session}">\n${escapeTag(renderMessages(input.recent, RECENT_TURN_CHARS), "recent_turns")}\n</recent_turns>`,
			);
		}
	}
	return parts.join("\n\n");
}
