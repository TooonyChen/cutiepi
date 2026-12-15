// Recording the person's voice for speech to text: what the app asks of a recorder, which
// format to record in, and a WAV file built from PCM where the platform cannot record a
// format the daemon takes. A recording lives in memory only: it is never stored on the
// device and never logged. No UI here.

/** Why recording could not start. */
export type RecorderFailure = "denied" | "no_device" | "unsupported";

export class RecorderError extends Error {
  constructor(readonly kind: RecorderFailure) {
    super(kind);
  }
}

/** Why the app has no recorder at all on this device: the page is not in a secure context (https or localhost). */
export type RecorderMissing = "insecure";

export interface Recording {
  data: Blob | Uint8Array;
  /** Its media type, sent as the request's Content-Type. */
  type: string;
}

/** A recording under way. */
export interface RecordingSession {
  /** How many bytes it holds so far (an estimate while it records). */
  bytes(): number;
  /** Stops and gives the recording; the microphone is released. */
  stop(): Promise<Recording>;
  /** Stops and drops what was recorded; the microphone is released. */
  cancel(): void;
}

export interface Recorder {
  /** Starts recording in a format `accepts` (the daemon's `voice.accepts`) lists. Rejects with a RecorderError. */
  start(accepts: readonly string[]): Promise<RecordingSession>;
}

/** Recorded with the platform's recorder, in this order of preference. Never mp4 or m4a. */
const RECORDED = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus"];

/**
 * The format to record in: Opus in WebM or Ogg where the platform's recorder makes it and the
 * daemon takes it, else 16 kHz mono WAV built from PCM (`"wav"`), else null.
 */
export function pickFormat(accepts: readonly string[], recorderMakes: (type: string) => boolean): string | "wav" | null {
  const takes = (type: string) => accepts.includes(type.split(";")[0] as string);
  for (const type of RECORDED) if (takes(type) && recorderMakes(type)) return type;
  return takes("audio/wav") ? "wav" : null;
}

/** 16-bit mono PCM samples (-1 to 1) as a WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] as number));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** Samples at `from` Hz brought down to `to` Hz by averaging. */
export function downsample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from <= to) return samples;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j] as number;
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

/** The rate the app's own WAV is recorded at, where the microphone gives more. */
export const WAV_RATE = 16_000;

/**
 * The microphone's PCM as a WAV file: brought down to 16 kHz when it came faster, else as it
 * came, and the header says the rate the samples really have (a headset may give 8 kHz).
 */
export function wavFromPcm(samples: Float32Array, sampleRate: number): Uint8Array {
  return encodeWav(downsample(samples, sampleRate, WAV_RATE), Math.min(sampleRate, WAV_RATE));
}
