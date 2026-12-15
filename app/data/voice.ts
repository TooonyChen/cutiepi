// Speech to text in the composer: record, stop (by hand, or by itself before the daemon's
// limits), send the recording to POST /voice/transcriptions, and hand the text back to the
// composer that asked. Nothing is sent to the assistant: the person reads the text in the
// input box and sends it themselves. The recording is never stored or logged. No UI here.

import { computed, signal } from "nsh";
import { type Api, ApiError } from "./api";
import { type Recorder, RecorderError, type RecorderMissing, type RecordingSession } from "./recorder";
import type { Scheduler } from "./store";
import type { VoiceView } from "./types";

export type VoicePhase = "idle" | "starting" | "recording" | "transcribing";

/** Why it did not come to text: the recorder's reasons, or the daemon's refusal `code` (any other code too). */
export type VoiceFailure = { kind: "denied" | "no_device" | "unsupported" } | { kind: "refused"; code?: string; reason: string };

export interface VoiceListener {
  /** A stable draft that may show/cancel this transcription after a composer remount. */
  transcriptionScope?: object;
  onText(text: string): void;
  onFailure(failure: VoiceFailure): void;
  /** It stopped by itself before a limit; the recording is being transcribed. */
  onLimit(): void;
}

/** It stops this many seconds before `maxSeconds`, and at this share of `maxBytes`. */
const SECONDS_MARGIN = 1;
const BYTES_SHARE = 0.95;

export type Voice = ReturnType<typeof createVoice>;

export function createVoice(deps: {
  api: Api;
  recorder: Recorder | undefined;
  /** Why there is no recorder, when the person can do something about it. */
  missing?: RecorderMissing | undefined;
  settings: () => VoiceView | undefined;
  clock: Scheduler;
}) {
  const phase = signal<VoicePhase>("idle");
  /** Seconds recorded so far. */
  const seconds = signal(0);
  let session: RecordingSession | null = null;
  let listener: VoiceListener | null = null;
  let timer: unknown = undefined;
  let startedAt = 0;
  let run = 0;

  const clearTimer = () => {
    if (timer !== undefined) deps.clock.clearTimeout(timer);
    timer = undefined;
  };

  function tick(mine: number) {
    if (mine !== run || phase() !== "recording" || !session) return;
    const elapsed = (deps.clock.now() - startedAt) / 1000;
    seconds.set(Math.floor(elapsed));
    const view = deps.settings();
    const max = view?.maxSeconds;
    const overTime = max !== null && max !== undefined && elapsed >= Math.max(1, max - SECONDS_MARGIN);
    const overSize = !!view && session.bytes() >= view.maxBytes * BYTES_SHARE;
    if (overTime || overSize) {
      listener?.onLimit();
      void stop();
      return;
    }
    timer = deps.clock.setTimeout(() => tick(mine), 250);
  }

  async function stop(owner?: VoiceListener) {
    if (owner !== undefined && owner !== listener) return;
    const current = session;
    if (!current || phase() !== "recording") return;
    const mine = run;
    session = null;
    clearTimer();
    phase.set("transcribing");
    const to = listener;
    try {
      const recording = await current.stop();
      // Cancel may have won while the recorder was still finishing its bytes.
      if (mine !== run) return;
      const result = await deps.api.transcribe(recording.data, recording.type);
      if (mine === run) to?.onText(result.text.trim());
    } catch (error) {
      if (mine !== run) return;
      if (error instanceof ApiError) to?.onFailure({ kind: "refused", reason: error.message, ...(error.code ? { code: error.code } : {}) });
      else to?.onFailure({ kind: "refused", reason: error instanceof Error ? error.message : String(error) });
    } finally {
      if (mine === run) {
        listener = null;
        phase.set("idle");
      }
    }
  }

  const ownsTranscription = (scope: object) => phase() === "transcribing" && listener?.transcriptionScope === scope;

  /** Drops this owner's recording. Without an owner, the connection is closing. */
  function cancel(owner?: VoiceListener) {
    if (owner !== undefined && owner !== listener) return;
    run++;
    clearTimer();
    session?.cancel();
    session = null;
    listener = null;
    phase.set("idle");
  }

  return {
    phase,
    seconds,
    /** The daemon has speech to text (its settings say so) and this platform can record. */
    available: computed(() => !!deps.recorder && deps.settings() !== undefined),
    /**
     * The daemon has speech to text, but the browser keeps the microphone from this page: it
     * was not loaded over https or from localhost. The composer says so instead of showing nothing.
     */
    blocked: computed(() => !deps.recorder && deps.missing === "insecure" && deps.settings() !== undefined),
    /** Speech to text is set up on the daemon. */
    ready: computed(() => deps.settings()?.ready === true),
    owns: (owner: VoiceListener) => listener === owner,
    ownsTranscription,
    /** A shared draft may cancel only its already stopped dictation, never a capture. */
    cancelTranscription(scope: object) {
      if (ownsTranscription(scope)) cancel();
    },
    /** Starts recording; the outcome goes to `to`. */
    async start(to: VoiceListener) {
      if (!deps.recorder || phase() !== "idle") return;
      const mine = ++run;
      listener = to;
      phase.set("starting");
      seconds.set(0);
      try {
        const started = await deps.recorder.start(deps.settings()?.accepts ?? []);
        if (mine !== run) {
          started.cancel();
          return;
        }
        session = started;
        startedAt = deps.clock.now();
        phase.set("recording");
        timer = deps.clock.setTimeout(() => tick(mine), 250);
      } catch (error) {
        if (mine !== run) return;
        listener = null;
        phase.set("idle");
        to.onFailure(error instanceof RecorderError ? { kind: error.kind } : { kind: "no_device" });
      }
    },
    /** Stops and transcribes. */
    stop,
    cancel,
  };
}
