// What the app records in (data/recorder.ts) and how dictated text joins what is typed.

import { expect, test } from "nsh/test";
import { downsample, encodeWav, pickFormat } from "../data/recorder";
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
