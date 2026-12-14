// One task's own conversation as the app keeps it while the task's page is open: its
// entries by number (a page from the HTTP API, older pages on demand, live entries
// over the socket), the text its session is writing, and what the person says to it.
// The store creates one per open page and routes the socket's task events to it.
// No UI here.

import { batch, signal } from "nsh";
import { type Api, ApiError } from "./api";
import type { ClientEvent, TaskEntry, TaskView } from "./types";

/**
 * `too_old`: the daemon has no task conversations (404 for a task it lists).
 * `not_found`: the daemon knows no such task.
 */
export type TaskPageState = "loading" | "ready" | "too_old" | "not_found" | "error";

export type TaskOutcome = "answered" | "steered" | "reopened";

/** What a message to the task came to. On a refusal `code` is the daemon's (docs/api.md) and `reason` its English text. */
export type TaskSendResult =
  | { ok: true; outcome: TaskOutcome; questionId?: string }
  | { ok: false; code?: string; reason: string; tooOld?: boolean };

/** A message the person sent that no entry shows yet. */
export interface PendingTaskMessage {
  key: string;
  text: string;
}

export interface TaskConversationDeps {
  api: Api;
  /** Sends on the socket; false while it is not open (the store follows again once it is). */
  send(event: ClientEvent): boolean;
  /** A refused token and the like: the store's own handling. */
  fail(error: unknown): void;
  /** The daemon turned out to have no task conversations. */
  onTooOld(): void;
  pageSize?: number;
}

export type TaskConversation = ReturnType<typeof createTaskConversation>;

const byN = (a: TaskEntry, b: TaskEntry) => a.n - b.n;

/** The person's own words, as an entry shows them: a direct message, or an answer they gave. */
function personText(entry: TaskEntry): string | undefined {
  if (entry.kind === "person") return entry.text;
  if (entry.kind === "answer" && entry.answeredBy === "person") return entry.text;
  return undefined;
}

export function createTaskConversation(deps: TaskConversationDeps, id: string) {
  const pageSize = deps.pageSize ?? 50;
  const state = signal<TaskPageState>("loading");
  const error = signal<string | null>(null);
  const task = signal<TaskView | null>(null);
  const live = signal(false);
  const entries = signal<TaskEntry[]>([]);
  const hasOlder = signal(false);
  const loadingOlder = signal(false);
  /** What the session is writing now, from the deltas; the next assistant entry replaces it. */
  const streaming = signal<string | null>(null);
  const pending = signal<PendingTaskMessage[]>([]);
  let closed = false;
  let loading: Promise<void> | null = null;
  let catching = false;
  let reconnectPending = false;
  let seq = 0;

  const maxN = () => {
    const list = entries();
    return list.length ? (list[list.length - 1] as TaskEntry).n : 0;
  };

  /** Keeps the newest of each entry by `n`, and settles the person's messages an entry now shows. */
  function merge(incoming: readonly TaskEntry[]) {
    if (incoming.length === 0) return;
    batch(() => {
      const known = new Map(entries().map((e) => [e.n, e]));
      let waiting = pending();
      for (const entry of incoming) {
        if (typeof entry?.n !== "number") continue;
        const previous = known.get(entry.n);
        // A page requested before a live completion may arrive after it.
        if (previous?.kind === "step" && previous.status !== "running" &&
            entry.kind === "step" && entry.status === "running") continue;
        const fresh = previous === undefined;
        known.set(entry.n, entry);
        const text = fresh ? personText(entry) : undefined;
        if (text !== undefined) {
          const i = waiting.findIndex((p) => p.text === text.trim());
          if (i >= 0) waiting = [...waiting.slice(0, i), ...waiting.slice(i + 1)];
        }
      }
      entries.set([...known.values()].sort(byN));
      pending.set(waiting);
    });
  }

  async function refused(err: unknown) {
    if (err instanceof ApiError && err.status === 404) {
      // The task itself answers on every daemon: when it does, the conversation's route is what is missing.
      try {
        await deps.api.task(id);
        state.set("too_old");
        deps.onTooOld();
      } catch (again) {
        if (again instanceof ApiError && again.status === 404) state.set("not_found");
        else {
          error.set(again instanceof Error ? again.message : String(again));
          state.set("error");
        }
      }
      return;
    }
    if (err instanceof ApiError && err.status === 401) deps.fail(err);
    error.set(err instanceof Error ? err.message : String(err));
    state.set("error");
  }

  /** A later request failed (catching up, an older page): the page shown stays; a missing route still says so. */
  async function failedLater(err: unknown) {
    if (err instanceof ApiError && err.status === 404) await refused(err);
    else if (err instanceof ApiError && err.status === 401) deps.fail(err);
  }

  async function loadFirst() {
    try {
      const page = await deps.api.taskMessages(id, { limit: pageSize });
      if (closed) return;
      batch(() => {
        task.set(page.task);
        live.set(page.live);
        merge(page.entries);
        hasOlder.set(page.hasMore);
        error.set(null);
        state.set("ready");
      });
    } catch (err) {
      await refused(err);
    }
  }

  function load(): Promise<void> {
    if (!loading) loading = loadFirst().finally(() => (loading = null));
    return loading;
  }

  /** Fetch missed entries, revisiting any still-running steps when reconnecting. */
  async function catchUp(reconnect = false) {
    if (state() !== "ready") {
      await load();
      return;
    }
    if (catching) {
      if (reconnect) reconnectPending = true;
      return;
    }
    catching = true;
    try {
      let after = maxN();
      if (reconnect) {
        const running = entries().find((entry) => entry.kind === "step" && entry.status === "running");
        if (running) after = running.n - 1;
      }
      let guard = 0;
      for (;;) {
        const page = await deps.api.taskMessages(id, { after, limit: 200 });
        if (closed) return;
        batch(() => {
          task.set(page.task);
          live.set(page.live);
          merge(page.entries);
        });
        const last = page.entries.at(-1);
        if (!page.hasMore || !last || last.n <= after || ++guard >= 50) break;
        // A live event can move maxN() while the missed pages are loading.
        after = last.n;
      }
    } catch (err) {
      await failedLater(err);
    } finally {
      catching = false;
      if (reconnectPending && !closed) {
        reconnectPending = false;
        void catchUp(true);
      }
    }
  }

  return {
    id,
    state,
    error,
    task,
    live,
    entries,
    hasOlder,
    loadingOlder,
    streaming,
    pending,

    /** Follows the task on the socket and fetches its newest page. */
    start() {
      deps.send({ type: "follow_task", taskId: id });
      void load();
    },
    /** Tries again after an error. */
    retry() {
      state.set("loading");
      void load();
    },
    async loadOlder() {
      const first = entries()[0];
      if (!hasOlder() || loadingOlder() || !first || state() !== "ready") return;
      loadingOlder.set(true);
      try {
        const page = await deps.api.taskMessages(id, { before: first.n, limit: pageSize });
        merge(page.entries);
        hasOlder.set(page.hasMore);
      } catch (err) {
        await failedLater(err);
      } finally {
        loadingOlder.set(false);
      }
    },
    async send(raw: string): Promise<TaskSendResult> {
      const text = raw.trim();
      if (!text) return { ok: false, reason: "empty" };
      const key = `tp${++seq}`;
      pending.set([...pending(), { key, text }]);
      try {
        const answer = await deps.api.postTaskMessage(id, text);
        // The entry that shows it arrives on the socket; without one, the next catch-up brings it.
        return { ok: true, outcome: answer.outcome, ...(answer.questionId ? { questionId: answer.questionId } : {}) };
      } catch (err) {
        pending.set(pending().filter((p) => p.key !== key));
        if (err instanceof ApiError && err.status === 401) deps.fail(err);
        if (err instanceof ApiError) {
          // A 404 without a code is a daemon that has no such route.
          if (err.status === 404 && !err.code) {
            deps.onTooOld();
            return { ok: false, reason: err.message, tooOld: true };
          }
          return { ok: false, reason: err.message, ...(err.code ? { code: err.code } : {}) };
        }
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    },
    /** Stops following. */
    close() {
      closed = true;
      deps.send({ type: "unfollow_task", taskId: id });
    },

    // The store's socket events for this task.
    onFollowing(lastEntry: number) {
      if (state() === "ready" && lastEntry > maxN()) void catchUp();
    },
    onEntry(entry: TaskEntry) {
      batch(() => {
        merge([entry]);
        if (entry.kind === "assistant") streaming.set(null);
      });
    },
    onDelta(text: string) {
      streaming.set((streaming() ?? "") + text);
    },
    onTask(view: TaskView) {
      task.set(view);
    },
    /** The socket is open again: follow again and fetch what was missed. */
    onReconnect() {
      streaming.set(null);
      deps.send({ type: "follow_task", taskId: id });
      void catchUp(true);
    },
    onDisconnect() {
      streaming.set(null);
    },
  };
}
