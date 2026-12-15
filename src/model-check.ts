// Checks that a model endpoint answers: one tiny chat completion with a short
// timeout, for the settings window's "test" button. It goes straight to the
// endpoint, not through a session, and asks for a single token. The key never
// appears in what comes back. No Pi imports here.

import type { Effort } from "./effort.ts";
import { redactSecrets } from "./settings.ts";

export interface ModelCheckTarget {
	baseUrl: string;
	id: string;
	apiKey: string;
	/** Sent as `reasoning_effort`, as a session sends it, so an endpoint that refuses it says so here. */
	effort?: Effort;
}

export type ModelCheckResult = { ok: true; ms: number } | { ok: false; error: string };

const ERROR_BODY_CHARS = 300;

/**
 * What an endpoint said about a failed request, in one line: the HTTP status, and the message of
 * a JSON error body (`error`, `error.message`, `message`). A body of any other kind is not
 * quoted: the address is whatever a request named, and a test must not read pages out of it.
 */
export function describeFailure(status: number, body: string): string {
	const detail = errorMessageOf(body, ["message"]).slice(0, ERROR_BODY_CHARS);
	const what = status === 401 || status === 403 ? "the endpoint refused the API key" : status === 404 ? "the endpoint or the model was not found" : "the endpoint answered with an error";
	return `${what} (HTTP ${status})${detail ? `: ${detail}` : ""}`;
}

/** The error message of a JSON error body, on one line. Empty for anything that is not one. */
export function errorMessageOf(body: string, fields: readonly string[]): string {
	try {
		const parsed = JSON.parse(body) as Record<string, unknown> | null;
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "";
		const error = parsed.error;
		const nested = typeof error === "object" && error !== null ? (error as { message?: unknown }).message : undefined;
		const message = [error, nested, ...fields.map((field) => parsed[field])].find((value) => typeof value === "string");
		return typeof message === "string" ? message.replace(/\s+/g, " ").trim() : "";
	} catch {
		return "";
	}
}

/**
 * Endpoints like to quote part of a wrong key ("Incorrect API key provided: sk-ab***yz").
 * Every word that shares six characters in a row with the key goes, with the key itself.
 */
export function scrubKey(text: string, key: string): string {
	const whole = redactSecrets(text, [key]);
	if (key.length < 6) return whole;
	const pieces = new Set<string>();
	for (let i = 0; i + 6 <= key.length; i++) pieces.add(key.slice(i, i + 6));
	return whole.replace(/\S+/g, (word) => ([...pieces].some((piece) => word.includes(piece)) ? "[redacted]" : word));
}

/**
 * The request: one token at most. With an effort it carries `reasoning_effort`, as a session's
 * requests do, and caps the answer with `max_completion_tokens`, the field Pi sends to such an
 * endpoint: reasoning models at OpenAI refuse `max_tokens`.
 */
export function checkBody(target: ModelCheckTarget): Record<string, unknown> {
	const base = { model: target.id, messages: [{ role: "user", content: "Say OK." }], stream: false };
	return target.effort ? { ...base, max_completion_tokens: 1, reasoning_effort: target.effort } : { ...base, max_tokens: 1 };
}

export async function checkModel(target: ModelCheckTarget, timeoutMs = 15_000): Promise<ModelCheckResult> {
	const started = performance.now();
	const url = `${target.baseUrl.replace(/\/+$/, "")}/chat/completions`;
	try {
		const response = await fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${target.apiKey}` },
			body: JSON.stringify(checkBody(target)),
			signal: AbortSignal.timeout(timeoutMs),
			redirect: "error",
		});
		// The answer is not read for content: any successful reply means the endpoint, the model and the key work.
		const body = await response.text().catch(() => "");
		if (!response.ok) return { ok: false, error: scrubKey(describeFailure(response.status, body), target.apiKey) };
		return { ok: true, ms: Math.round(performance.now() - started) };
	} catch (error) {
		const reason =
			error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")
				? `no answer within ${Math.round(timeoutMs / 1000)} seconds`
				: `could not reach the endpoint: ${error instanceof Error ? error.message : String(error)}`;
		return { ok: false, error: scrubKey(reason, target.apiKey) };
	}
}
