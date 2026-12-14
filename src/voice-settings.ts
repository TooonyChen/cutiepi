// The speech to text part of the settings: which provider a recording goes to, how it
// is asked (style), the model, the key and an optional language. A value saved from
// the app wins over the environment, as for the models. The key goes in and never
// comes out. No Pi imports here.

import { isLanguageCode, type TranscriberTarget } from "./transcriber.ts";
import { VOICE_STYLES, type VoiceLimits, voiceLimits, type VoiceStyle } from "./voice-formats.ts";
import { parseModelFields } from "./settings.ts";

/** The hosted model the qwen style uses unless another is named. */
export const DEFAULT_QWEN_ASR_MODEL = "qwen3-asr-flash";

/** Speech to text as the environment describes it (CUTIEPI_VOICE_*). */
export interface VoiceDraft {
	style?: VoiceStyle;
	baseUrl?: string;
	apiKey?: string;
	id?: string;
	language?: string;
}

/** As saved. Absent comes from the environment; `null` was cleared on purpose. */
export interface StoredVoice {
	style?: VoiceStyle;
	baseUrl?: string | null;
	id?: string | null;
	apiKey?: string | null;
	language?: string | null;
}

/** In effect. Holds the key: never send it anywhere. */
export interface EffectiveVoice {
	style: VoiceStyle;
	baseUrl: string | null;
	id: string | null;
	apiKey: string | null;
	language: string | null;
}

/** What GET /api/v1/settings shows as `voice`. No key, only whether one is set. */
export interface VoiceView extends VoiceLimits {
	style: VoiceStyle;
	baseUrl: string | null;
	id: string | null;
	apiKeySet: boolean;
	language: string | null;
	ready: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isStyle = (value: unknown): value is VoiceStyle => VOICE_STYLES.includes(value as VoiceStyle);
const isText = (value: unknown): value is string | null => value === null || typeof value === "string";

/** Keeps only the fields of a saved file that have the right shape. */
export function cleanVoice(raw: unknown): StoredVoice | undefined {
	if (!isObject(raw)) return undefined;
	const voice: StoredVoice = {};
	if (isStyle(raw.style)) voice.style = raw.style;
	if (isText(raw.baseUrl)) voice.baseUrl = raw.baseUrl;
	if (isText(raw.id)) voice.id = raw.id;
	if (isText(raw.apiKey)) voice.apiKey = raw.apiKey;
	if (raw.language === null || isLanguageCode(raw.language)) voice.language = raw.language;
	return voice;
}

const pick = <T>(saved: T | null | undefined, fallback: T | undefined): T | null => (saved !== undefined ? saved : (fallback ?? null));

export function resolveVoice(env: VoiceDraft | undefined, stored: StoredVoice | undefined): EffectiveVoice {
	const saved = stored ?? {};
	const style = saved.style ?? env?.style ?? "qwen";
	return {
		style,
		baseUrl: pick(saved.baseUrl, env?.baseUrl),
		id: pick(saved.id, env?.id ?? (style === "qwen" ? DEFAULT_QWEN_ASR_MODEL : undefined)),
		apiKey: pick(saved.apiKey, env?.apiKey),
		language: pick(saved.language, env?.language),
	};
}

/**
 * Where a recording goes, or undefined while speech to text is not usable: it needs an
 * address and a model, and for the hosted qwen style a key. A self-hosted server may
 * take requests without one.
 */
export function voiceTarget(voice: EffectiveVoice): TranscriberTarget | undefined {
	const { style, baseUrl, id, apiKey, language } = voice;
	if (!baseUrl || !id || (style === "qwen" && !apiKey)) return undefined;
	return { style, baseUrl, id, apiKey, language };
}

export function voiceView(voice: EffectiveVoice): VoiceView {
	return {
		style: voice.style,
		baseUrl: voice.baseUrl,
		id: voice.id,
		apiKeySet: voice.apiKey !== null,
		language: voice.language,
		ready: voiceTarget(voice) !== undefined,
		...voiceLimits(voice.style),
	};
}

export type VoicePatch = { ok: true; next: StoredVoice } | { ok: false; error: string; field: string };

/**
 * Applies the `voice` part of a PATCH to what is saved. With an empty path it reads the
 * fields of a voice test, which are named without a prefix.
 */
export function parseVoicePatch(raw: unknown, base: StoredVoice, path = "voice"): VoicePatch {
	const prefix = path ? `${path}.` : "";
	const fail = (field: string, error: string): VoicePatch => ({ ok: false, field: `${prefix}${field}`, error: `${prefix}${error}` });
	if (!isObject(raw)) return { ok: false, field: path, error: `${path || "the body"} must be an object` };
	for (const key of Object.keys(raw)) {
		if (!["style", "baseUrl", "id", "apiKey", "language"].includes(key)) return fail(key, `${key} is not a setting`);
	}
	const next: StoredVoice = { ...base };
	if ("style" in raw) {
		if (!isStyle(raw.style)) return fail("style", 'style must be "qwen" (chat completions with the audio in a data URI) or "openai" (an /audio/transcriptions upload)');
		next.style = raw.style;
	}
	// The address, the model and the key follow the rules of the models, messages included.
	const fields = parseModelFields(raw, ["baseUrl", "id", "apiKey"]);
	if (!fields.ok) return fail(fields.field, fields.error);
	if ("baseUrl" in raw) next.baseUrl = fields.fields.baseUrl ?? null;
	if ("id" in raw) next.id = fields.fields.id ?? null;
	if ("apiKey" in raw) next.apiKey = fields.fields.apiKey ?? null;
	if ("language" in raw) {
		if (raw.language !== null && !isLanguageCode(raw.language)) return fail("language", "language must be a language code such as zh or en, or null to let the model detect it");
		next.language = raw.language;
	}
	return { ok: true, next };
}

/** The host of an address, for a log line. An address that is not one gives a fixed word: a log line never throws. */
function hostOf(address: string): string {
	try {
		return new URL(address).host || "an address without a host";
	} catch {
		return "an address that is not valid";
	}
}

/** One log line about what speech to text uses now. Never the key. */
export function voiceChangeLine(voice: EffectiveVoice): string {
	const target = voiceTarget(voice);
	return target
		? `settings: speech to text now uses ${target.id} at ${hostOf(target.baseUrl)} (${target.style} style${target.language ? `, language ${target.language}` : ""})`
		: "settings: speech to text is not configured";
}
