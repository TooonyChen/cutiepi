import { expect, test } from "nsh/test";
import { createApi } from "../data/api";
import type { Recorder, Recording, RecordingSession } from "../data/recorder";
import { createVoice } from "../data/voice";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

const sample: Recording = { data: new Uint8Array([0, 1, 2]), type: "audio/wav" };
const text = "Synthetic words";
function observer() {
  const heard: string[] = [];
  const listener = { onText: (transcript: string) => { heard.push(transcript); }, onLimit() {}, onFailure() {} };
  return { heard, listener };
}
function setup(recorder: Recorder, hold?: { reply: Promise<void>; started(): void }) {
  const transcriptions: string[] = [];
  const api = createApi({ address: "https://voice.example.test", token: "synthetic-key" }, async (url, request) => {
    transcriptions.push(request.method + " " + new URL(url).pathname);
    if (hold) {
      hold.started();
      await hold.reply;
    }
    return { status: 200, text: async () => JSON.stringify({ text }) };
  });
  const voice = createVoice({
    api,
    recorder,
    settings: () => ({ ready: true, style: "openai", baseUrl: null, id: "fixture", apiKeySet: true, language: null, maxSeconds: null, maxBytes: 1000, accepts: ["audio/wav"] }),
    clock: { now: () => 0, setTimeout: () => 1, clearTimeout() {} },
  });
  return { voice, transcriptions };
}

test("voice ownership: cancelling during permission setup releases the late recorder, not a different owner", async () => {
  const permission = deferred<RecordingSession>();
  const a = observer();
  const b = observer();
  let cancels = 0;
  let stops = 0;
  let opened = 0;
  const session = { bytes: () => 3, stop: async () => { stops++; return sample; }, cancel: () => { cancels++; } };
  const { voice, transcriptions } = setup({ start: () => opened++ === 0 ? permission.promise : Promise.resolve(session) });
  const starting = voice.start(a.listener);
  expect(voice.phase()).toBe("starting");
  voice.cancel(b.listener);
  expect(voice.phase()).toBe("starting");
  voice.cancel(a.listener);
  expect(voice.phase()).toBe("idle");

  await voice.start(b.listener);
  expect(voice.phase()).toBe("recording");
  permission.resolve(session);
  await starting;
  expect(cancels).toBe(1);
  expect(voice.phase()).toBe("recording");
  voice.cancel(a.listener);
  await voice.stop(a.listener);
  expect(stops).toBe(0);
  expect(voice.phase()).toBe("recording");
  expect(transcriptions).toEqual([]);

  await voice.stop(b.listener);
  expect(stops).toBe(1);
  expect(b.heard).toEqual([text]);
  expect(a.heard).toEqual([]);
  expect(transcriptions).toEqual(["POST /api/v1/voice/transcriptions"]);
});

test("voice ownership: cancel during recorder finalization prevents a not-yet-dispatched upload", async () => {
  const finishing = deferred<Recording>();
  const a = observer();
  const b = observer();
  let opened = 0;
  const { voice, transcriptions } = setup({ start: async () => {
    const id = ++opened;
    return { bytes: () => 3, stop: () => id === 1 ? finishing.promise : Promise.resolve(sample), cancel() {} };
  } });
  await voice.start(a.listener);
  const stopping = voice.stop(a.listener);
  expect(voice.phase()).toBe("transcribing");
  expect(transcriptions).toEqual([]);
  voice.cancel(a.listener);
  await voice.start(b.listener);
  finishing.resolve(sample);
  await stopping;
  expect(a.heard).toEqual([]);
  expect(transcriptions).toEqual([]);
  expect(voice.phase()).toBe("recording");

  await voice.stop(b.listener);
  expect(transcriptions).toEqual(["POST /api/v1/voice/transcriptions"]);
  expect(b.heard).toEqual([text]);
  expect(voice.phase()).toBe("idle");
});

test("voice ownership: a draft scope can cancel its own transcription but not a live microphone", async () => {
  const scope = {};
  const otherScope = {};
  const reply = deferred<void>();
  const dispatched = deferred<void>();
  const seen = observer();
  const who = { ...seen.listener, transcriptionScope: scope };
  let hardwareCancels = 0;
  const { voice, transcriptions } = setup({
    start: async () => ({ bytes: () => 3, stop: async () => sample, cancel() { hardwareCancels++; } }),
  }, { reply: reply.promise, started: () => dispatched.resolve(undefined) });
  const starting = voice.start(who);
  expect(voice.phase()).toBe("starting");
  expect(voice.ownsTranscription(scope)).toBe(false);
  voice.cancelTranscription(scope);
  await starting;
  expect(voice.phase()).toBe("recording");
  expect(voice.ownsTranscription(scope)).toBe(false);
  voice.cancelTranscription(scope);
  expect(hardwareCancels).toBe(0);

  const stopping = voice.stop(who);
  await dispatched.promise;
  expect(voice.ownsTranscription(scope)).toBe(true);
  expect(voice.ownsTranscription(otherScope)).toBe(false);
  voice.cancelTranscription(otherScope);
  expect(voice.phase()).toBe("transcribing");
  voice.cancelTranscription(scope);
  expect(voice.ownsTranscription(scope)).toBe(false);
  reply.resolve(undefined);
  await stopping;
  expect(voice.phase()).toBe("idle");
  expect(seen.heard).toEqual([]);
  expect(hardwareCancels).toBe(0);
  expect(transcriptions).toEqual(["POST /api/v1/voice/transcriptions"]);
});
