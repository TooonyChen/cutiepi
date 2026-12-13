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
import { createFakeDaemon } from "./fakeDaemon";

export function mountApp(
  options: {
    page?: Page;
    settings?: SettingsKey;
    /** Open this task's page at start. */
    task?: string;
    setup?: (daemon: ReturnType<typeof createFakeDaemon>) => void;
    controls?: Record<string, (daemon: ReturnType<typeof createFakeDaemon>) => void>;
  } = {},
) {
  const daemon = createFakeDaemon();
  options.setup?.(daemon);
  const connection = { address: "http://127.0.0.1:4717", token: "secret" };
  const store = createStore({ api: createApi(connection, daemon.fetchImpl), openSocket: daemon.openSocket });
  const calls = signal("");
  // What the app asked the daemon for, and what it asked of the app around it (save, forget).
  const events: string[] = [];
  setInterval(() => calls.set([...daemon.calls.filter((c) => !c.startsWith("GET")), ...events].join(" | ")), 30);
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
  said: (daemon) => daemon.putEntry("t4", { n: daemon.nextN("t4"), at: new Date().toISOString(), kind: "assistant", text: "我比较了三家，A 最便宜。" }),
  step: (daemon) => nextStep(daemon, "<script>alert(1)</script> & **not bold**"),
  // The connection drops; while it is down the task writes two entries nobody is told about.
  drop: (daemon) => {
    daemon.dropSocket();
    const at = new Date().toISOString();
    daemon.taskEntries.t4?.push({ n: daemon.nextN("t4"), at, kind: "assistant", text: "断线时写的第一句。" });
    daemon.taskEntries.t4?.push({ n: daemon.nextN("t4"), at, kind: "assistant", text: "断线时写的第二句。" });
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
