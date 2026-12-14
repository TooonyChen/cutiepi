// The microphone on the web target. NSH 0.9.0 has no microphone API of its own (nothing in
// its core, nsh/base or nsh/web records audio), but on the web the app runs in a same-origin
// frame of the page, where the browser's getUserMedia and MediaRecorder are reachable. They
// are not in NSH's type declarations, so the few members used are declared here.
// Opus in WebM or Ogg comes from MediaRecorder; where it makes neither (Safari records mp4,
// which the daemon refuses for Qwen), 16 kHz mono WAV is built from the microphone's PCM with
// a ScriptProcessorNode (an AudioWorklet would load a module, which the page's
// Content-Security-Policy, script-src 'self', does not allow from a blob). Nothing is stored
// or logged; the recording stays in memory until it is sent.

import { type Recorder, RecorderError, type Recording, type RecordingSession, WAV_RATE, pickFormat, wavFromPcm } from "./recorder";

interface Track {
  stop(): void;
}
interface Stream {
  getTracks(): Track[];
}
interface BlobEvent {
  data: Blob;
}
interface MediaRecorderLike {
  start(timeslice?: number): void;
  stop(): void;
  state: string;
  ondataavailable: ((event: BlobEvent) => void) | null;
  onstop: (() => void) | null;
}
interface MediaRecorderClass {
  new (stream: Stream, options: { mimeType: string; audioBitsPerSecond?: number }): MediaRecorderLike;
  isTypeSupported(type: string): boolean;
}
interface AudioProcessEvent {
  inputBuffer: { getChannelData(channel: number): Float32Array };
}
interface AudioNodeLike {
  connect(node: AudioNodeLike): void;
  disconnect(): void;
}
interface ProcessorLike extends AudioNodeLike {
  onaudioprocess: ((event: AudioProcessEvent) => void) | null;
}
interface AudioContextLike {
  sampleRate: number;
  destination: AudioNodeLike;
  createMediaStreamSource(stream: Stream): AudioNodeLike;
  createScriptProcessor(size: number, inputs: number, outputs: number): ProcessorLike;
  close(): Promise<void>;
}
export interface BrowserGlobals {
  /** False on a page loaded over plain http from anywhere but localhost: the browser then hides the microphone. */
  isSecureContext?: boolean;
  navigator?: { mediaDevices?: { getUserMedia(constraints: { audio: boolean }): Promise<Stream> } };
  MediaRecorder?: MediaRecorderClass;
  AudioContext?: new () => AudioContextLike;
}

const browser = globalThis as unknown as BrowserGlobals;

/** The browser can capture the microphone at all. */
export function webRecorderAvailable(globals: BrowserGlobals = browser): boolean {
  return typeof globals.navigator?.mediaDevices?.getUserMedia === "function";
}

/**
 * The browser keeps the microphone from this page because it was not loaded over https or
 * from localhost (no secure context): there is nothing to record with, and the person can be
 * told why.
 */
export function webRecorderBlocked(globals: BrowserGlobals = browser): boolean {
  return !webRecorderAvailable(globals) && globals.isSecureContext === false;
}

async function microphone(globals: BrowserGlobals): Promise<Stream> {
  const media = globals.navigator?.mediaDevices;
  if (!media) throw new RecorderError("no_device");
  try {
    return await media.getUserMedia({ audio: true });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === "NotAllowedError" || name === "SecurityError") throw new RecorderError("denied");
    throw new RecorderError("no_device");
  }
}

const release = (stream: Stream) => {
  for (const track of stream.getTracks()) track.stop();
};

function withMediaRecorder(stream: Stream, type: string, Rec: MediaRecorderClass): RecordingSession {
  const recorder = new Rec(stream, { mimeType: type, audioBitsPerSecond: 32_000 });
  const chunks: Blob[] = [];
  let size = 0;
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) {
      chunks.push(event.data);
      size += event.data.size;
    }
  };
  // Pieces every half second, so the size is known while it records.
  recorder.start(500);
  return {
    bytes: () => size,
    stop: () =>
      new Promise<Recording>((resolve) => {
        recorder.onstop = () => {
          release(stream);
          resolve({ data: new Blob(chunks, { type }), type });
        };
        if (recorder.state === "inactive") recorder.onstop();
        else recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      if (recorder.state !== "inactive") recorder.stop();
      chunks.length = 0;
      release(stream);
    },
  };
}

function withPcm(stream: Stream, Ctx: new () => AudioContextLike): RecordingSession {
  const context = new Ctx();
  let source: AudioNodeLike;
  let processor: ProcessorLike;
  try {
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(4096, 1, 1);
  } catch (error) {
    // The caller releases the microphone; the context made here is this function's to close.
    void context.close().catch(() => undefined);
    throw error;
  }
  const parts: Float32Array[] = [];
  let samples = 0;
  processor.onaudioprocess = (event) => {
    const data = event.inputBuffer.getChannelData(0);
    parts.push(new Float32Array(data));
    samples += data.length;
  };
  source.connect(processor);
  processor.connect(context.destination);
  const close = () => {
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    void context.close();
    release(stream);
  };
  return {
    // What the WAV will hold: 16-bit, at 16 kHz or the microphone's own rate when that is lower.
    bytes: () => 44 + Math.round((samples * Math.min(context.sampleRate, WAV_RATE)) / context.sampleRate) * 2,
    stop: async () => {
      close();
      const all = new Float32Array(samples);
      let at = 0;
      for (const part of parts) {
        all.set(part, at);
        at += part.length;
      }
      parts.length = 0;
      return { data: wavFromPcm(all, context.sampleRate), type: "audio/wav" };
    },
    cancel: () => {
      close();
      parts.length = 0;
    },
  };
}

/** A recorder on the given browser globals (the tests give their own). */
export function createWebRecorder(globals: BrowserGlobals): Recorder {
  return {
    async start(accepts) {
      const Rec = globals.MediaRecorder;
      const format = pickFormat(accepts, (type) => !!Rec && Rec.isTypeSupported(type));
      if (format === null || (format === "wav" && !globals.AudioContext)) throw new RecorderError("unsupported");
      const stream = await microphone(globals);
      try {
        if (format !== "wav" && Rec) return withMediaRecorder(stream, format, Rec);
        return withPcm(stream, globals.AudioContext as new () => AudioContextLike);
      } catch {
        // The microphone was opened and nothing records from it: it must not stay on.
        release(stream);
        throw new RecorderError("unsupported");
      }
    },
  };
}

export const webRecorder: Recorder = createWebRecorder(browser);
