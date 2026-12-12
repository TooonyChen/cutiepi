// When to give up on a model that has stopped answering. Pi ends a request that
// never gets an HTTP answer, but only after five minutes, and it does not notice
// a stream that starts and then goes quiet. No Pi imports here.

export interface GuardLimits {
	/** A model call with no sign of life for this long is given up on. 0 turns the check off. */
	modelSilenceMs: number;
	/** The front session may not stay in one turn longer than this. 0 turns the check off. */
	frontTurnTimeoutMs: number;
}

export type GuardVerdict = { reason: "silence"; afterMs: number } | { reason: "too long"; afterMs: number };

/** Whether an open model call has been quiet for too long. */
export function silenceVerdict(silentForMs: number | undefined, limits: Pick<GuardLimits, "modelSilenceMs">): GuardVerdict | undefined {
	if (limits.modelSilenceMs > 0 && silentForMs !== undefined && silentForMs >= limits.modelSilenceMs) {
		return { reason: "silence", afterMs: silentForMs };
	}
	return undefined;
}

/**
 * Whether the front session's current turn has to be stopped. Silence is checked
 * first: it is the likelier cause, and a silent turn is worth one more try, while a
 * turn that kept working for too long is not.
 */
export function turnVerdict(turn: { ranForMs: number; silentForMs: number | undefined }, limits: GuardLimits): GuardVerdict | undefined {
	const silent = silenceVerdict(turn.silentForMs, limits);
	if (silent) return silent;
	if (limits.frontTurnTimeoutMs > 0 && turn.ranForMs >= limits.frontTurnTimeoutMs) return { reason: "too long", afterMs: turn.ranForMs };
	return undefined;
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;

export function describeVerdict(verdict: GuardVerdict): string {
	return verdict.reason === "silence" ? `the model sent nothing for ${seconds(verdict.afterMs)}` : `the turn ran for ${seconds(verdict.afterMs)}`;
}

/** What the front session is told when its turn is started again after the model went quiet. */
export const RETRY_NOTICE = `<runtime_notice>
Your last turn was stopped because the model stopped responding. Whatever you were writing at that moment was not shown to the user. Look at the conversation above and finish what is still open: answer the user's last message, or pass on what a background session sent. Do not mention this notice.
</runtime_notice>`;

/** Explains runtime notices to the front session. */
export const RUNTIME_NOTICE_NOTE =
	"A message wrapped in <runtime_notice>...</runtime_notice> comes from the program that runs you. It is not from the user and not from a background session. Do what it says and do not mention it to the user.";
