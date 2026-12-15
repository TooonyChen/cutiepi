// What the app records in (data/recorder.ts) and how dictated text joins what is typed.

import { expect, test } from "nsh/test";
import { RecorderError, downsample, encodeWav, pickFormat, wavFromPcm } from "../data/recorder";
import { type BrowserGlobals, createWebRecorder } from "../data/webRecorder";
import { withDictated } from "../screens/voice";

const qwen = ["audio/webm", "audio/ogg", "audio/opus", "audio/wav", "audio/mpeg"];

test("format: WebM Opus where the recorder makes it, else Ogg Opus, else WAV; never mp4", () => {
  expect(pickFormat(qwen, (t) => t === "audio/webm;codecs=opus" || t === "audio/mp4")).toBe("audio/webm;codecs=opus");
  expect(pickFormat(qwen, (t) => t === "audio/ogg;codecs=opus")).toBe("audio/ogg;codecs=opus");
  // Safari: its recorder makes mp4 only, so the app builds WAV itself.
  expect(pickFormat(qwen, (t) => t === "audio/mp4")).toBe("wav");
  // A style that takes neither Opus nor WAV: nothing to record in.
  expect(pickFormat(["audio/mpeg"], () => true)).toBe(null);
  // What the daemon does not take is not recorded, even if the recorder makes it.
  expect(pickFormat(["audio/wav"], () => true)).toBe("wav");
});

test("WAV: a 16-bit mono file with the right header and length", () => {
  const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]), 16000);
  const text = (from: number) => String.fromCharCode(...wav.slice(from, from + 4));
  expect(wav.length).toBe(44 + 8);
  expect(text(0)).toBe("RIFF");
  expect(text(8)).toBe("WAVE");
  const view = new DataView(wav.buffer);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getInt16(46, true)).toBe(32767);
  expect(view.getInt16(48, true)).toBe(-32768);
  expect(downsample(new Float32Array(48), 48000, 16000).length).toBe(16);
});

test("dictated text goes after what is typed, with a space where none is", () => {
  expect(withDictated("", "你好")).toBe("你好");
  expect(withDictated("提醒我", "你好")).toBe("提醒我 你好");
  expect(withDictated("提醒我 ", "你好")).toBe("提醒我 你好");
});

test("WAV from the microphone: brought down to 16 kHz, or kept at a lower rate with that rate in the header", () => {
  const rate = (wav: Uint8Array) => new DataView(wav.buffer).getUint32(24, true);
  const byteRate = (wav: Uint8Array) => new DataView(wav.buffer).getUint32(28, true);
  const fast = wavFromPcm(new Float32Array(480), 48000);
  expect(rate(fast)).toBe(16000);
  expect(fast.length).toBe(44 + 160 * 2);
  // A headset that gives 8 kHz: every sample kept, and the file says 8 kHz, so it plays at its own speed.
  const slow = wavFromPcm(new Float32Array(80), 8000);
  expect(rate(slow)).toBe(8000);
  expect(byteRate(slow)).toBe(16000);
  expect(slow.length).toBe(44 + 80 * 2);
});

/** A microphone whose tracks say when they were stopped. */
function fakeMicrophone() {
  const track = { stopped: 0, stop() { this.stopped++; } };
  const navigator = { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } };
  return { track, navigator };
}

test("the microphone is released when the recorder cannot be made", async () => {
  const failed = async (globals: BrowserGlobals, accepts: string[]) => {
    try {
      await createWebRecorder(globals).start(accepts);
      return "started";
    } catch (error) {
      return error instanceof RecorderError ? error.kind : "other";
    }
  };
  // The browser says it records Opus, then its recorder refuses the options.
  const opus = fakeMicrophone();
  class Refusing {
    static isTypeSupported = () => true;
    constructor() {
      throw new Error("NotSupportedError");
    }
  }
  expect(await failed({ navigator: opus.navigator, MediaRecorder: Refusing as unknown as NonNullable<BrowserGlobals["MediaRecorder"]> }, qwen)).toBe("unsupported");
  expect(opus.track.stopped).toBe(1);
  // WAV: the audio context cannot take the stream; the context made for it is closed too.
  const pcm = fakeMicrophone();
  let closedContexts = 0;
  class Context {
    sampleRate = 48000;
    destination = { connect() {}, disconnect() {} };
    createMediaStreamSource(): never {
      throw new Error("InvalidStateError");
    }
    createScriptProcessor(): never {
      throw new Error("unreachable");
    }
    async close() {
      closedContexts++;
    }
  }
  expect(await failed({ navigator: pcm.navigator, AudioContext: Context as unknown as NonNullable<BrowserGlobals["AudioContext"]> }, ["audio/wav"])).toBe("unsupported");
  expect(pcm.track.stopped).toBe(1);
  expect(closedContexts).toBe(1);
});
