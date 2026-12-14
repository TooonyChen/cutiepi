// What audio a speech to text provider takes, and how to tell what a recording is.
// A media type such as "audio/webm;codecs=opus" or "audio/x-wav" is reduced to one
// format; the first bytes of a recording, where they say what it is, win over its type.
// Nothing here transcodes: a format the configured style cannot take is refused with
// a reason that tells the client to record another one. No Pi imports here.

/** How the provider is called: Qwen's chat completions with a data URI, or OpenAI's multipart upload. */
export type VoiceStyle = "qwen" | "openai";
export const VOICE_STYLES: readonly VoiceStyle[] = ["qwen", "openai"];

export type AudioFormat = "webm" | "ogg" | "opus" | "wav" | "mp3" | "aac" | "flac" | "amr" | "aiff" | "wma" | "mp4";

/** The media type sent with each format: in the data URI (qwen) or on the uploaded file (openai). */
export const FORMAT_MEDIA_TYPE: Record<AudioFormat, string> = {
	webm: "audio/webm",
	ogg: "audio/ogg",
	opus: "audio/opus",
	wav: "audio/wav",
	mp3: "audio/mpeg",
	aac: "audio/aac",
	flac: "audio/flac",
	amr: "audio/amr",
	aiff: "audio/aiff",
	wma: "audio/x-ms-wma",
	mp4: "audio/mp4",
};

/** File name extensions for the multipart upload, which some servers read the format from. */
export const FORMAT_EXTENSION: Record<AudioFormat, string> = {
	webm: "webm",
	ogg: "ogg",
	opus: "opus",
	wav: "wav",
	mp3: "mp3",
	aac: "aac",
	flac: "flac",
	amr: "amr",
	aiff: "aiff",
	wma: "wma",
	mp4: "m4a",
};

const MEDIA_TYPES: Record<string, AudioFormat> = {
	"audio/webm": "webm",
	"video/webm": "webm",
	"audio/ogg": "ogg",
	"application/ogg": "ogg",
	"audio/x-ogg": "ogg",
	"audio/opus": "opus",
	"audio/wav": "wav",
	"audio/x-wav": "wav",
	"audio/wave": "wav",
	"audio/vnd.wave": "wav",
	"audio/x-pn-wav": "wav",
	"audio/mpeg": "mp3",
	"audio/mp3": "mp3",
	"audio/mpeg3": "mp3",
	"audio/x-mpeg": "mp3",
	"audio/aac": "aac",
	"audio/x-aac": "aac",
	"audio/aacp": "aac",
	"audio/flac": "flac",
	"audio/x-flac": "flac",
	"audio/amr": "amr",
	"audio/aiff": "aiff",
	"audio/x-aiff": "aiff",
	"audio/x-ms-wma": "wma",
	// What Safari records by default, and what an iPhone's voice memo is.
	"audio/mp4": "mp4",
	"audio/x-m4a": "mp4",
	"audio/m4a": "mp4",
	"video/mp4": "mp4",
	"video/quicktime": "mp4",
};

/** Types that say nothing about the audio: the bytes decide. */
const GENERIC_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream", "audio/*"]);

/** The formats each style takes. Qwen3-ASR-Flash refuses mp4, m4a and mov; a self-hosted server decides for itself. */
const STYLE_FORMATS: Record<VoiceStyle, readonly AudioFormat[]> = {
	qwen: ["webm", "ogg", "opus", "wav", "mp3", "aac", "flac", "amr", "aiff", "wma"],
	openai: ["webm", "ogg", "opus", "wav", "mp3", "aac", "flac", "amr", "aiff", "wma", "mp4"],
};

/** One recording per request, at most this large. The hosted Qwen model's own limit, kept for both styles. */
export const VOICE_MAX_BYTES = 10 * 1024 * 1024;
/** The hosted Qwen model takes at most five minutes. A self-hosted server has its own limit. */
const STYLE_MAX_SECONDS: Record<VoiceStyle, number | null> = { qwen: 300, openai: null };

export interface VoiceLimits {
	maxBytes: number;
	/** null: not checked here, the server says. */
	maxSeconds: number | null;
	/** The media types this style takes, one per format. */
	accepts: string[];
}

export function voiceLimits(style: VoiceStyle): VoiceLimits {
	return { maxBytes: VOICE_MAX_BYTES, maxSeconds: STYLE_MAX_SECONDS[style], accepts: STYLE_FORMATS[style].map((format) => FORMAT_MEDIA_TYPE[format]) };
}

/** The bare media type: lowercase, without parameters such as `codecs=opus`. */
export function bareMediaType(contentType: string | null | undefined): string {
	return (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** What the first bytes say the recording is. Undefined when they say nothing known. */
export function sniffFormat(audio: Uint8Array): AudioFormat | undefined {
	const ascii = (start: number, text: string) => text.split("").every((char, i) => audio[start + i] === char.charCodeAt(0));
	if (ascii(0, "RIFF") && ascii(8, "WAVE")) return "wav";
	if (ascii(0, "OggS")) return "ogg";
	if (audio[0] === 0x1a && audio[1] === 0x45 && audio[2] === 0xdf && audio[3] === 0xa3) return "webm";
	if (ascii(0, "fLaC")) return "flac";
	if (ascii(0, "#!AMR")) return "amr";
	if (ascii(0, "FORM") && (ascii(8, "AIFF") || ascii(8, "AIFC"))) return "aiff";
	if (ascii(4, "ftyp")) return "mp4";
	if (ascii(0, "ID3")) return "mp3";
	// An MPEG audio frame (mp3) or an ADTS frame (aac): eleven set bits, then the layer says which.
	if (audio[0] === 0xff && audio[1] !== undefined && (audio[1] & 0xe0) === 0xe0) return (audio[1] & 0x06) === 0 ? "aac" : "mp3";
	return undefined;
}

/** `unknown`: neither the type nor the bytes said what the recording is. */
export type FormatCheck = { ok: true; format: AudioFormat; mediaType: string } | { ok: false; reason: string; unknown?: true };

/**
 * The format of a recording and whether the style takes it. What the first bytes say wins
 * over the media type when they say something: a label is whatever the client wrote, and the
 * provider reads the bytes. So a recording whose bytes are mp4 is refused for Qwen whatever its
 * label says (a mislabelled Safari recording), and a WAV under another label is still measured.
 * Bytes that say nothing leave it to the media type.
 */
export function checkFormat(style: VoiceStyle, contentType: string | null | undefined, audio: Uint8Array): FormatCheck {
	const bare = bareMediaType(contentType);
	const sniffed = sniffFormat(audio);
	const declared = MEDIA_TYPES[bare];
	if (!declared && !GENERIC_TYPES.has(bare)) {
		return { ok: false, reason: `Audio of type ${bare.slice(0, 80)} cannot be transcribed. Record webm with opus where the browser offers it, else wav.` };
	}
	const format = sniffed ?? declared;
	if (!format) return { ok: false, unknown: true, reason: "The recording's format is not known. Send it with its media type, such as audio/webm or audio/wav." };
	if (!STYLE_FORMATS[style].includes(format)) {
		return {
			ok: false,
			reason: `The speech to text model does not take ${format === "mp4" ? "mp4, m4a or mov" : format} recordings. Record webm with opus where the browser offers it, else wav.`,
		};
	}
	return { ok: true, format, mediaType: FORMAT_MEDIA_TYPE[format] };
}

/** The length of a WAV recording in seconds, read from its header. Undefined for anything else or a header that does not add up. */
export function wavSeconds(audio: Uint8Array): number | undefined {
	if (audio.length < 12) return undefined;
	const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
	const tag = (at: number) => String.fromCharCode(audio[at] ?? 0, audio[at + 1] ?? 0, audio[at + 2] ?? 0, audio[at + 3] ?? 0);
	if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return undefined;
	let byteRate: number | undefined;
	for (let at = 12; at + 8 <= audio.length; ) {
		const id = tag(at);
		const size = view.getUint32(at + 4, true);
		if (id === "fmt " && at + 20 <= audio.length) byteRate = view.getUint32(at + 16, true);
		if (id === "data") {
			if (!byteRate) return undefined;
			// A recorder that streams writes a placeholder size (0, or all ones); what is there counts.
			const rest = audio.length - at - 8;
			const bytes = size === 0 || size === 0xffffffff ? rest : Math.min(size, rest);
			return bytes / byteRate;
		}
		at += 8 + size + (size % 2);
	}
	return undefined;
}

/**
 * A short WAV made in code, for the settings test: half a second of a soft tone,
 * 16 kHz, 16-bit, mono. No recording of a person is shipped with the daemon.
 */
export function testTone(seconds = 0.5, sampleRate = 16_000): Uint8Array {
	const samples = Math.round(seconds * sampleRate);
	const bytes = new Uint8Array(44 + samples * 2);
	const view = new DataView(bytes.buffer);
	const ascii = (at: number, text: string) => {
		for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
	};
	ascii(0, "RIFF");
	view.setUint32(4, 36 + samples * 2, true);
	ascii(8, "WAVE");
	ascii(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	ascii(36, "data");
	view.setUint32(40, samples * 2, true);
	for (let i = 0; i < samples; i++) {
		// 440 Hz at a fifth of full scale, faded in and out so it does not click.
		const fade = Math.min(1, i / 800, (samples - i) / 800);
		view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 6500 * fade), true);
	}
	return bytes;
}
