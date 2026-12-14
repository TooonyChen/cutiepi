// Speech to text: one recording in, its text out. Two ways of asking, chosen by a
// setting: "qwen" sends the audio as a Base64 data URI through the OpenAI-compatible
// chat completions route, as Alibaba Cloud Model Studio's Qwen3-ASR-Flash takes it;
// "openai" uploads it to /audio/transcriptions, as OpenAI and a vLLM server of the
// open Qwen3-ASR weights take it. The audio stays in memory and is never logged; the
// key never appears in what comes back. Of the provider's answer only the transcript
// and its language are used. No Pi imports here.

import { scrubKey } from "./model-check.ts";
import { type AudioFormat, FORMAT_EXTENSION, FORMAT_MEDIA_TYPE, type VoiceStyle } from "./voice-formats.ts";

export interface TranscriberTarget {
	style: VoiceStyle;
	/** The provider's base URL, such as https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1 */
	baseUrl: string;
	/** The model, such as qwen3-asr-flash. */
	id: string;
	/** Sent as a bearer token. A self-hosted server may need none. */
	apiKey: string | null;
	/** The language of the recording when known, such as zh or en. null: the provider detects it. */
	language: string | null;
}

/** Why a recording was not transcribed. One value per cause; clients may rely on them. */
export type TranscriptionCode = "not_configured" | "too_large" | "unsupported_format" | "provider_refused" | "provider_unreachable" | "empty";

export type Transcription = { ok: true; text: string; language?: string } | { ok: false; code: TranscriptionCode; reason: string };

/** A transcript longer than this is cut. Five minutes of speech is far less. */
const MAX_TEXT_CHARS = 20_000;
const DETAIL_CHARS = 200;

/** A language code as providers give it: zh, en, yue, zh-CN. Anything else is not passed on. */
export const isLanguageCode = (value: unknown): value is string => typeof value === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(value);

/**
 * The qwen request body. The audio goes in a data URI with its media type; `asr_options`
 * carries the language only when it is set, since a mixed or unknown language is best
 * left to the model, and keeps inverse text normalisation off, as in the provider's example.
 */
export function qwenBody(target: Pick<TranscriberTarget, "id" | "language">, audio: Uint8Array, format: AudioFormat): Record<string, unknown> {
	const data = `data:${FORMAT_MEDIA_TYPE[format]};base64,${Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).toString("base64")}`;
	return {
		model: target.id,
		messages: [{ role: "user", content: [{ type: "input_audio", input_audio: { data } }] }],
		stream: false,
		asr_options: { enable_itn: false, ...(target.language ? { language: target.language } : {}) },
	};
}

/** The openai request body: the file, the model, and the language when it is set. */
export function openaiForm(target: Pick<TranscriberTarget, "id" | "language">, audio: Uint8Array, format: AudioFormat): FormData {
	const form = new FormData();
	form.append("file", new Blob([audio], { type: FORMAT_MEDIA_TYPE[format] }), `audio.${FORMAT_EXTENSION[format]}`);
	form.append("model", target.id);
	form.append("response_format", "json");
	if (target.language) form.append("language", target.language);
	return form;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The transcript and language in a qwen answer: `choices[0].message.content` and its `audio_info` annotation. */
function readQwen(body: unknown): { text: string; language?: string } | undefined {
	const choice = isObject(body) && Array.isArray(body.choices) ? body.choices[0] : undefined;
	const message = isObject(choice) ? choice.message : undefined;
	if (!isObject(message)) return undefined;
	const content = message.content;
	const text =
		typeof content === "string"
			? content
			: Array.isArray(content)
				? content.map((part) => (isObject(part) && typeof part.text === "string" ? part.text : "")).join("")
				: undefined;
	if (text === undefined) return undefined;
	const info = Array.isArray(message.annotations) ? message.annotations.find((note) => isObject(note) && note.type === "audio_info") : undefined;
	const language = isObject(info) && isLanguageCode(info.language) ? info.language : undefined;
	return { text, ...(language ? { language } : {}) };
}

/** The transcript in an openai answer: `{"text": "..."}`, with `language` when the server gives one. */
function readOpenai(body: unknown): { text: string; language?: string } | undefined {
	if (!isObject(body) || typeof body.text !== "string") return undefined;
	return { text: body.text, ...(isLanguageCode(body.language) ? { language: body.language } : {}) };
}

/** What the provider said about a failure, in one short line. Long runs that could be audio are dropped. */
function detailOf(body: string, key: string | null): string {
	let detail = body.trim();
	try {
		const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown; detail?: unknown };
		const message = typeof parsed.error === "string" ? parsed.error : (parsed.error?.message ?? parsed.message ?? parsed.detail);
		if (typeof message === "string") detail = message;
	} catch {
		// Not JSON: the text itself.
	}
	detail = detail.replace(/[A-Za-z0-9+/=]{40,}/g, "[...]").replace(/\s+/g, " ").slice(0, DETAIL_CHARS);
	return key ? scrubKey(detail, key) : detail;
}

/** A refusal by HTTP status, and by the provider's words where the status says little. */
function refusal(status: number, detail: string): { code: TranscriptionCode; reason: string } {
	const said = detail ? `: ${detail}` : "";
	if (status === 401 || status === 403) return { code: "provider_refused", reason: `The provider refused the API key (HTTP ${status})${said}` };
	if (status === 404) return { code: "provider_refused", reason: `The provider's address or the model was not found (HTTP 404)${said}` };
	if (status === 413) return { code: "too_large", reason: `The provider says the recording is too large (HTTP 413)${said}` };
	if (status === 429) return { code: "provider_refused", reason: `The provider is limiting requests, or the account has no quota left (HTTP 429)${said}` };
	if (status >= 500) return { code: "provider_unreachable", reason: `The provider failed on its side (HTTP ${status})${said}. Try again later.` };
	if (/duration|too long|longer than|exceed|length/i.test(detail)) return { code: "too_large", reason: `The provider says the recording is too long (HTTP ${status})${said}` };
	if (/format|decod|codec|unsupported|invalid audio|not a valid audio/i.test(detail)) {
		return { code: "unsupported_format", reason: `The provider could not read the recording's format (HTTP ${status})${said}. Record webm with opus, else wav.` };
	}
	return { code: "provider_refused", reason: `The provider refused the request (HTTP ${status})${said}` };
}

/** Sends one recording. The format was checked by the caller (see voice-formats.ts). */
export async function transcribe(target: TranscriberTarget, audio: Uint8Array, format: AudioFormat, timeoutMs = 60_000): Promise<Transcription> {
	const base = target.baseUrl.replace(/\/+$/, "");
	const auth: Record<string, string> = target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {};
	const scrub = (text: string) => (target.apiKey ? scrubKey(text, target.apiKey) : text);
	let response: Response;
	try {
		response =
			target.style === "qwen"
				? await fetch(`${base}/chat/completions`, {
						method: "POST",
						headers: { "content-type": "application/json", accept: "application/json", ...auth },
						body: JSON.stringify(qwenBody(target, audio, format)),
						signal: AbortSignal.timeout(timeoutMs),
						redirect: "error",
					})
				: await fetch(`${base}/audio/transcriptions`, {
						method: "POST",
						headers: { accept: "application/json", ...auth },
						body: openaiForm(target, audio, format),
						signal: AbortSignal.timeout(timeoutMs),
						redirect: "error",
					});
	} catch (error) {
		const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
		return {
			ok: false,
			code: "provider_unreachable",
			reason: timedOut
				? `The provider did not answer in time (${timeoutMs / 1000} s).`
				: scrub(`Could not reach the provider: ${error instanceof Error ? error.message : String(error)}`).slice(0, 300),
		};
	}
	let text: string;
	try {
		text = await response.text();
	} catch {
		return { ok: false, code: "provider_unreachable", reason: "The provider's answer broke off." };
	}
	if (!response.ok) return { ok: false, ...refusal(response.status, detailOf(text, target.apiKey)) };
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return { ok: false, code: "provider_refused", reason: "The provider's answer was not JSON, so it held no transcript." };
	}
	const read = target.style === "qwen" ? readQwen(body) : readOpenai(body);
	if (!read) return { ok: false, code: "provider_refused", reason: "The provider's answer held no transcript." };
	const transcript = read.text.trim().slice(0, MAX_TEXT_CHARS);
	if (!transcript) return { ok: false, code: "empty", reason: "No speech was recognised in the recording." };
	return { ok: true, text: transcript, ...(read.language ? { language: read.language } : {}) };
}
