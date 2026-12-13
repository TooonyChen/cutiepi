// A voice message (or an audio file) from the bound Telegram chat: checked against the
// limits Telegram already reports, downloaded into memory, transcribed, echoed back in
// one short line so the person sees what was understood, and then handled exactly as
// if the person had typed the text. When voice is not set up or transcription fails,
// the bot says so in one line and nothing reaches the assistant. No Pi imports here.

import type { Transcription } from "./transcriber.ts";
import type { RecordingFacts } from "./voice.ts";

/** What the Telegram channel needs of speech to text. */
export interface TelegramVoice {
	precheck(facts: RecordingFacts): Transcription | undefined;
	transcribe(audio: Uint8Array, contentType: string | undefined): Promise<Transcription>;
	limits(): { maxBytes: number };
}

/** A voice message or audio file as Telegram describes it. */
export interface VoiceNote {
	fileId: string;
	bytes?: number | undefined;
	seconds?: number | undefined;
	contentType?: string | undefined;
}

export interface VoiceNoteDeps {
	voice: TelegramVoice | undefined;
	/** Fetches the file from Telegram into memory, refusing one larger than maxBytes. */
	download(fileId: string, maxBytes: number): Promise<Uint8Array>;
	/** One line to the chat. */
	say(text: string): Promise<void>;
	/** Hands the transcript on as the person's own message. */
	deliver(text: string): void;
	log(line: string): void;
}

/** The echo is one line: what was heard, cut so a long message does not come back whole. */
const ECHO_CHARS = 300;

export const VOICE_NOT_SET_UP = "Voice messages are not set up: choose a speech to text provider in the app's settings. Nothing was sent to the assistant.";

export function echoLine(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return `Heard: ${line.length > ECHO_CHARS ? `${line.slice(0, ECHO_CHARS)}...` : line}`;
}

function failureLine(outcome: Extract<Transcription, { ok: false }>): string {
	if (outcome.code === "not_configured") return VOICE_NOT_SET_UP;
	return `Could not transcribe the voice message, so nothing was sent to the assistant. ${outcome.reason}`;
}

export async function handleVoiceNote(note: VoiceNote, deps: VoiceNoteDeps): Promise<void> {
	const quietly = (text: string) => deps.say(text).catch((error: unknown) => deps.log(`telegram: could not send: ${error instanceof Error ? error.message : String(error)}`));
	const voice = deps.voice;
	if (!voice) return quietly(VOICE_NOT_SET_UP);
	// Refused before anything is downloaded where Telegram's own numbers already say no.
	const early = voice.precheck({ bytes: note.bytes, seconds: note.seconds, contentType: note.contentType });
	if (early && !early.ok) return quietly(failureLine(early));

	let audio: Uint8Array;
	try {
		audio = await deps.download(note.fileId, voice.limits().maxBytes);
	} catch (error) {
		deps.log(`telegram: could not download a voice message: ${error instanceof Error ? error.message : String(error)}`);
		return quietly("Could not download the voice message from Telegram, so nothing was sent to the assistant. Try again.");
	}
	const outcome = await voice.transcribe(audio, note.contentType);
	if (!outcome.ok) return quietly(failureLine(outcome));
	// The person sees what was understood before the reply to it.
	await quietly(echoLine(outcome.text));
	deps.deliver(outcome.text);
}
