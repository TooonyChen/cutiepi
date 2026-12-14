// Speech to text for the daemon's entry points: the app's microphone (through the API)
// and Telegram voice messages. It checks a recording against the limits before anything
// leaves the machine, sends it to the provider in the settings of this moment, and logs
// one line without the audio, the transcript or the key. The recording is held in
// memory only. No Pi imports here.

import { type Transcription, type TranscriptionCode, transcribe } from "./transcriber.ts";
import { checkFormat, testTone, voiceLimits, type VoiceLimits, wavSeconds } from "./voice-formats.ts";
import { SAVED_KEY_STAYS, sameOrigin } from "./settings.ts";
import { type EffectiveVoice, parseVoicePatch, voiceTarget } from "./voice-settings.ts";

export const NOT_CONFIGURED_REASON = "Speech to text is not set up. Choose a provider under voice in the app's settings.";

export type VoiceTestOutcome = { ok: true; ms: number } | { ok: false; code: TranscriptionCode; error: string } | { invalid: true; error: string; field: string };

/** What is known about a recording before it is downloaded: Telegram says its size, length and type. */
export interface RecordingFacts {
	bytes?: number | undefined;
	seconds?: number | undefined;
	contentType?: string | undefined;
}

export interface VoiceServiceOptions {
	/** The settings in effect now: a change applies to the next recording, without a restart. */
	settings(): EffectiveVoice;
	log(line: string): void;
	timeoutMs?: number;
	testTimeoutMs?: number;
}

const refused = (code: TranscriptionCode, reason: string): Transcription => ({ ok: false, code, reason });
const kilobytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

export class VoiceService {
	constructor(private readonly options: VoiceServiceOptions) {}

	ready(): boolean {
		return voiceTarget(this.options.settings()) !== undefined;
	}

	limits(): VoiceLimits {
		return voiceLimits(this.options.settings().style);
	}

	/** Refuses what can be refused before the audio is read or downloaded. Undefined: go on. */
	precheck(facts: RecordingFacts): Transcription | undefined {
		const voice = this.options.settings();
		if (!voiceTarget(voice)) return refused("not_configured", NOT_CONFIGURED_REASON);
		const { maxBytes, maxSeconds } = voiceLimits(voice.style);
		if (facts.bytes !== undefined && facts.bytes > maxBytes) return refused("too_large", `The recording is larger than ${maxBytes / 1024 / 1024} MB, the most one request may carry.`);
		if (maxSeconds !== null && facts.seconds !== undefined && facts.seconds > maxSeconds) return refused("too_large", tooLong(maxSeconds));
		if (facts.contentType !== undefined) {
			// The type alone, before there are bytes to look at; an empty recording passes here.
			const format = checkFormat(voice.style, facts.contentType, new Uint8Array(0));
			if (!format.ok && !format.unknown) return refused("unsupported_format", format.reason);
		}
		return undefined;
	}

	/** Transcribes one recording. `via` names the entry point in the log line. */
	async transcribe(audio: Uint8Array, contentType: string | null | undefined, via: "app" | "telegram"): Promise<Transcription> {
		const outcome = await this.run(audio, contentType);
		this.options.log(
			outcome.ok
				? `voice: transcribed ${kilobytes(audio.length)} from ${via}${outcome.language ? ` (${outcome.language})` : ""}`
				: `voice: did not transcribe ${kilobytes(audio.length)} from ${via}: ${outcome.code}: ${outcome.reason}`,
		);
		return outcome;
	}

	private async run(audio: Uint8Array, contentType: string | null | undefined): Promise<Transcription> {
		const voice = this.options.settings();
		const target = voiceTarget(voice);
		if (!target) return refused("not_configured", NOT_CONFIGURED_REASON);
		if (audio.length === 0) return refused("empty", "The request held no audio.");
		const early = this.precheck({ bytes: audio.length });
		if (early) return early;
		const format = checkFormat(voice.style, contentType, audio);
		if (!format.ok) return refused("unsupported_format", format.reason);
		const { maxSeconds } = voiceLimits(voice.style);
		const seconds = format.format === "wav" ? wavSeconds(audio) : undefined;
		if (maxSeconds !== null && seconds !== undefined && seconds > maxSeconds) return refused("too_large", tooLong(maxSeconds));
		return transcribe(target, audio, format.format, this.options.timeoutMs ?? 60_000);
	}

	/**
	 * Sends a short tone made in code to the provider, with the saved settings and the
	 * fields of the body over them for this check only. Nothing is saved. An address on
	 * another server than the saved one never gets the saved key. Any transcript,
	 * an empty one included, means the address, the model and the key work.
	 */
	async test(body: unknown): Promise<VoiceTestOutcome> {
		const parsed = parseVoicePatch(body ?? {}, {}, "");
		if (!parsed.ok) return { invalid: true, error: parsed.error, field: parsed.field };
		const saved = this.options.settings();
		const given = parsed.next;
		// The saved key goes to the saved address only: another server gets the key the request brings, or none.
		const elsewhere = typeof given.baseUrl === "string" && !sameOrigin(given.baseUrl, saved.baseUrl);
		if (elsewhere && given.apiKey === undefined && saved.apiKey) {
			const style = given.style ?? saved.style;
			if (style === "qwen") return { invalid: true, error: `apiKey: ${SAVED_KEY_STAYS}`, field: "apiKey" };
			given.apiKey = null;
		}
		const voice: EffectiveVoice = {
			style: given.style ?? saved.style,
			baseUrl: given.baseUrl !== undefined ? given.baseUrl : saved.baseUrl,
			id: given.id !== undefined ? given.id : saved.id,
			apiKey: given.apiKey !== undefined ? given.apiKey : saved.apiKey,
			language: given.language !== undefined ? given.language : saved.language,
		};
		const target = voiceTarget(voice);
		if (!target) {
			const missing = !voice.baseUrl ? "no provider address is set" : !voice.id ? "no model is set" : "no API key is set";
			return { ok: false, code: "not_configured", error: `Speech to text is not set up: ${missing}.` };
		}
		const started = performance.now();
		const outcome = await transcribe(target, testTone(), "wav", this.options.testTimeoutMs ?? 15_000);
		if (outcome.ok || outcome.code === "empty") return { ok: true, ms: Math.round(performance.now() - started) };
		this.options.log(`voice: the test failed: ${outcome.code}: ${outcome.reason}`);
		return { ok: false, code: outcome.code, error: outcome.reason };
	}
}

const tooLong = (maxSeconds: number) => `The recording is longer than ${maxSeconds / 60} minutes, the most the speech to text model takes.`;
