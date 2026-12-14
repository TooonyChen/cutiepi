// Mounts the real Main screen on the in-memory daemon, with the calls the app
// made shown in a line at the bottom so tests can read them. `controls` are buttons
// under it that make the daemon do something (a live entry, a dropped connection)
// when a test presses them; they sit at the top, where no toast covers them.

import { Text, View, mount, signal } from "nsh";
import { Button } from "nsh/base";
import { createApi } from "../../data/api";
import type { StepEntry } from "../../data/types";
import { type PrefsStore, loadPrefs } from "../../data/prefs";
import { createStore } from "../../data/store";
import { type Page, Main } from "../../screens/Main";
import type { SettingsKey } from "../../screens/settings/Settings";
import { baseText } from "../../theme/tokens";
import { createFakeDaemon, fromNow } from "./fakeDaemon";

export function mountApp(
  options: {
    page?: Page;
    settings?: SettingsKey;
    /** Open this task's page at start. */
    task?: string;
    /** Open this follow-up's page at start. */
    followup?: string;
    setup?: (daemon: ReturnType<typeof createFakeDaemon>) => void;
    controls?: Record<string, (daemon: ReturnType<typeof createFakeDaemon>) => void>;
    /** Give the app the fake microphone (speech to text). */
    microphone?: boolean;
    /** The browser keeps the microphone from the page: it is not in a secure context. */
    insecure?: boolean;
  } = {},
) {
  const daemon = createFakeDaemon();
  options.setup?.(daemon);
  const connection = { address: "http://127.0.0.1:4717", token: "secret" };
  const store = createStore({
    api: createApi(connection, daemon.fetchImpl),
    openSocket: daemon.openSocket,
    ...(options.microphone ? { recorder: daemon.recorder.recorder } : {}),
    ...(options.insecure ? { recorderMissing: "insecure" as const } : {}),
  });
  const calls = signal("");
  // What the app asked the daemon for, and what it asked of the app around it (save, forget).
  const events: string[] = [];
  setInterval(() => {
    const mic = daemon.recorder;
    const recorded = options.microphone ? [`mic started ${mic.started} stopped ${mic.stopped} cancelled ${mic.cancelled}`] : [];
    calls.set([...daemon.calls.filter((c) => !c.startsWith("GET")), ...events, ...recorded].join(" | "));
  }, 30);
  // Prefs come from the test's storage, so a test can reopen the app and find them.
  const prefs = signal<PrefsStore | null>(null);
  void loadPrefs().then((loaded) => prefs.set(loaded));
  mount(() => (
    <View testID="app-root" class={`flex-1 bg-canvas ${baseText}`}>
      {/* At the top, where a toast never covers them. */}
      <View class="flex-row flex-wrap gap-1">
        {Object.entries(options.controls ?? {}).map(([name, run]) => (
          <Button testID={`ctl-${name}`} onPress={() => run(daemon)} class="h-4 px-1">
            <Text class="text-[8px]">{`ctl ${name}`}</Text>
          </Button>
        ))}
      </View>
      <If when={prefs()}>
        {(loaded) => (
          <Main
            store={store}
            prefs={loaded()}
            connection={connection}
            initialPage={options.page ?? "chat"}
            {...(options.settings ? { initialSettings: options.settings } : {})}
            {...(options.task ? { initialTask: options.task } : {})}
            {...(options.followup ? { initialFollowup: options.followup } : {})}
            onSaveConnection={async (next) => {
              events.push(`save ${next.address}`);
              return { ok: true };
            }}
            onForget={() => events.push("forget")}
          />
        )}
      </If>
      <Text class="h-5 text-[9px]" testID="calls">{`calls: ${calls()}`}</Text>
    </View>
  ));
  return daemon;
}

type Daemon = ReturnType<typeof createFakeDaemon>;

/** Finishes the running step of the long task and starts the next one. */
function nextStep(daemon: Daemon, output: string) {
  const list = daemon.taskEntries.t4 ?? [];
  const running = [...list].reverse().find((e): e is StepEntry => e.kind === "step" && e.status === "running");
  const at = new Date().toISOString();
  if (running) daemon.putEntry("t4", { ...running, status: "ok", output, finishedAt: at });
  const n = daemon.nextN("t4");
  daemon.putEntry("t4", { n, at, kind: "step", id: `call_${n}`, tool: "mcp__browser__browser_snapshot", summary: `https://example.com/page/${n}`, status: "running" });
}

/** Ends the long task's step in progress. */
function endStep(daemon: Daemon, status: "ok" | "error") {
  const list = daemon.taskEntries.t4 ?? [];
  const running = [...list].reverse().find((e): e is StepEntry => e.kind === "step" && e.status === "running");
  if (running) daemon.putEntry("t4", { ...running, status, output: status === "ok" ? "done" : "exit 1", finishedAt: new Date().toISOString() });
}

/** What the task page tests make the daemon do. */
export const appControls: Record<string, (daemon: Daemon) => void> = {
  // The long task's session writes; the finished text then replaces the pieces.
  delta: (daemon) => {
    daemon.taskDelta("t4", "我比较了三家，");
    daemon.taskDelta("t4", "A 最便宜。");
  },
  // A message that is a tool call alone often starts with a line break and no words.
  blankDelta: (daemon) => daemon.taskDelta("t4", "\n\n"),
  said: (daemon) => daemon.putEntry("t4", { n: daemon.nextN("t4"), at: new Date().toISOString(), kind: "assistant", text: "我比较了三家，A 最便宜。" }),
  step: (daemon) => nextStep(daemon, "<script>alert(1)</script> & **not bold**"),
  // The connection drops; while it is down the task writes two entries nobody is told about.
  drop: (daemon) => {
    daemon.dropSocket();
    const at = new Date().toISOString();
    daemon.taskEntries.t4?.push({ n: daemon.nextN("t4"), at, kind: "assistant", text: "断线时写的第一句。" });
    daemon.taskEntries.t4?.push({ n: daemon.nextN("t4"), at, kind: "assistant", text: "断线时写的第二句。" });
  },
  dropAndCompleteStep: (daemon) => {
    daemon.dropSocket();
    endStep(daemon, "ok");
  },
  finish: (daemon) => {
    const task = daemon.tasks.find((t) => t.id === "t4");
    if (!task) return;
    nextStep(daemon, "done");
    const list = daemon.taskEntries.t4 ?? [];
    const last = list[list.length - 1];
    if (last?.kind === "step") daemon.putEntry("t4", { ...last, status: "ok", output: "ok", finishedAt: new Date().toISOString() });
    daemon.putEntry("t4", { n: daemon.nextN("t4"), at: new Date().toISOString(), kind: "result", status: "done", summary: "A 最便宜，每晚 700 元。" });
    task.status = "done";
    task.finishedAt = new Date().toISOString();
    daemon.touchTask("t4");
  },
  ...Object.fromEntries(
    ["unknown_task", "task_not_live", "task_busy", "shutting_down", "no_model", "live_sessions_full", "transcript_missing", "reopen_failed", "brand_new_code"].map(
      (code) => [`refuse-${code}`, (daemon: Daemon) => (daemon.state.refuseTask = code)],
    ),
  ),
  "refuse-off": (daemon) => delete daemon.state.refuseTask,
  // (Last, so the controls a phone reaches stay the same.) The step in progress ends, ok or failed, and no other starts: the run is over.
  stepDone: (daemon) => endStep(daemon, "ok"),
  stepFail: (daemon) => endStep(daemon, "error"),
  // A word from the session, then a new run of one step in progress.
  single: (daemon) => {
    endStep(daemon, "ok");
    const at = new Date().toISOString();
    daemon.putEntry("t4", { n: daemon.nextN("t4"), at, kind: "assistant", text: "再看最后一家。" });
    const n = daemon.nextN("t4");
    daemon.putEntry("t4", { n, at, kind: "step", id: `call_${n}`, tool: "bash", summary: "curl -s https://example.com/last", status: "running" });
  },
};

/** What the subtask tests make the daemon do. */
export const subtaskControls: Record<string, (daemon: Daemon) => void> = {
  // The first subtask reports; its result's first line shows in the parent's row.
  "sub-done": (daemon) => daemon.finishSubtask("t6", "上半年合计 1,204,300 元。\n明细在 result.md。"),
  // The parent stops the second at the person's request.
  "sub-stop": (daemon) => daemon.stopSubtask("t7", "你说下半年不用算了"),
  // The parent finishes; talking to its finished subtask is refused then.
  "parent-done": (daemon) => daemon.finishParent("t5"),
};

/** What the voice tests make the daemon and the microphone do. */
export const voiceControls: Record<string, (daemon: Daemon) => void> = {
  ...Object.fromEntries(
    ["denied", "no_device", "unsupported"].map((mode) => [`mic-${mode}`, (daemon: Daemon) => (daemon.recorder.mode = mode as "denied" | "no_device" | "unsupported")]),
  ),
  "mic-ok": (daemon) => (daemon.recorder.mode = "ok"),
  // A recording that grows fast, so the byte limit is near.
  "mic-big": (daemon) => (daemon.recorder.bytesPerSecond = 4_000_000),
  // A short time limit, so it stops by itself.
  "limit-3s": (daemon) => daemon.voiceChanged((voice) => (voice.maxSeconds = 3)),
  ...Object.fromEntries(
    ["not_configured", "too_large", "unsupported_format", "empty", "provider_refused", "provider_unreachable", "brand_new_code"].map((code) => [
      `refuse-${code}`,
      (daemon: Daemon) => (daemon.state.refuseVoice = code),
    ]),
  ),
  "refuse-off": (daemon) => delete daemon.state.refuseVoice,
  "heard-nothing": (daemon) => (daemon.state.transcript = ""),
};

/** What the follow-up tests make the daemon do. */
export const followupControls: Record<string, (daemon: Daemon) => void> = {
  // The assistant adds a follow-up in the conversation.
  "fu-add": (daemon) =>
    daemon.addFollowup({
      id: "f9",
      title: "东京酒店价格",
      goal: "新宿站附近三晚的酒店价格。",
      check: "https://example.com/hotels/shinjuku",
      endWhen: "订好了。",
      everyMinutes: 720,
      nextDueAt: fromNow(720),
      history: [],
      unknownStreak: 0,
      unknownReported: false,
      status: "active",
      createdAt: fromNow(0),
      updatedAt: fromNow(0),
    }),
  // The check asked for now ends, and finds a change.
  "fu-done": (daemon) =>
    daemon.finishCheck("changed", "已到驿站，取件码 6-2-1031", { note: "快递到驿站了。", evidence: ["https://example.com/track/SF1234"] }),
  // The daemon starts a check of its own on the fare (it was due), then records an unchanged verdict.
  "fu-due": (daemon) => daemon.startDaemonCheck("f1"),
  "fu-due-done": (daemon) => daemon.finishCheck("unchanged", "经济舱最低 1980 元"),
  // The follow-up is deleted in another client.
  "fu-gone": (daemon) => daemon.dropFollowup("f2"),
  ...Object.fromEntries(
    ["checking", "not_active", "no_model", "unknown_followup", "brand_new_code"].map((code) => [`refuse-${code}`, (daemon: Daemon) => (daemon.state.refuseCheck = code)]),
  ),
  "refuse-off": (daemon) => delete daemon.state.refuseCheck,
  // A check asked for now is accepted and never starts.
  "fu-never": (daemon) => (daemon.state.checkNeverStarts = true),
};
