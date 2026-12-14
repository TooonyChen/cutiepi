// One task's own conversation as the app keeps it while the task's page is open: its
// entries by number (a page from the HTTP API, older pages on demand, live entries
// over the socket), the text its session is writing, and what the person says to it.
// The store creates one per open page and routes the socket's task events to it.
// No UI here.

import { batch, computed, signal } from "nsh";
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
  /** The newest entry known when it was sent: only a later entry can be the one that shows it. */
  after: number;
  /** The question it answers, when it was sent as an answer. */
  questionId?: string;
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

/** What the daemon puts in place of one of its own secrets in an entry's text. */
const REDACTED = "[redacted]";

/**
 * Whether an entry's text can be what was sent. The daemon cuts a long text (`truncated`) and
 * replaces its own secrets with [redacted], so the entry may hold less than was sent: the parts
 * between the replacements must be there in order, from the start, and to the end unless cut.
 */
export function showsSent(entryText: string, truncated: boolean, sent: string): boolean {
  if (entryText.trim() === sent) return true;
  const parts = (truncated ? entryText.trimStart() : entryText.trim()).split(REDACTED);
  if (parts.length === 1 && !truncated) return false;
  const first = parts[0] as string;
  if (!sent.startsWith(first)) return false;
  let at = first.length;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i] as string;
    const last = i === parts.length - 1;
    // A secret is never empty, so the next part starts at least one character on.
    if (last && !truncated) return sent.length - part.length > at && sent.endsWith(part);
    const found = sent.indexOf(part, at + 1);
    if (found < 0) return false;
    at = found + part.length;
  }
  return true;
}

/**
 * Whether a new entry is the one that shows a message sent here: it came after the message was
 * sent, and it is the answer to the question the message answered, or the person's words with
 * the text sent (as far as the daemon shows it).
 */
function settles(entry: TaskEntry, sent: PendingTaskMessage): boolean {
  if (entry.n <= sent.after) return false;
  if (entry.kind === "answer" && entry.answeredBy === "person") {
    if (sent.questionId !== undefined && entry.questionId !== undefined) return entry.questionId === sent.questionId;
    return showsSent(entry.text, false, sent.text);
  }
  if (entry.kind === "person") return showsSent(entry.text, entry.truncated === true, sent.text);
  return false;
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
  /** The pieces of the message the session is writing now, as they came; null between messages. */
  const written = signal<string | null>(null);
  /**
   * What the session is writing now, to show: null between messages, and while only blank
   * space has come (a message that is a tool call alone often starts with a line break).
   */
  const streaming = computed(() => {
    const text = written();
    return text !== null && text.trim() !== "" ? text : null;
  });
  /**
   * The text shown may lack its beginning: the socket came back and nothing has yet said that
   * the message that was being written has ended, so the pieces coming now may be its tail.
   */
  const streamingPartial = signal(false);
  /** The message being written has ended (an entry after it, or the task no longer works). */
  const endMessage = () => {
    written.set(null);
    streamingPartial.set(false);
  };
  const pending = signal<PendingTaskMessage[]>([]);
  let closed = false;
  let loading: Promise<void> | null = null;
  let catching = false;
  let revisitSteps = false;
  let reconnectOnNextAck = false;
  let refreshAfterAck = false;
  let taskVersion = 0;
  // The follow ack is the server's HTTP / websocket boundary. Live entries
  // can get ahead of a pending HTTP page; don't use their n to skip that page.
  let followThrough = 0;
  let httpThrough = 0;
  let ackVersion = 0;
  let retryLoadAfterAck = false;
  let seq = 0;

  /** Keeps the newest of each entry by `n`, and settles the person's messages an entry now shows. */
  function merge(incoming: readonly TaskEntry[]) {
    if (incoming.length === 0) return;
    batch(() => {
      const known = new Map(entries().map((e) => [e.n, e]));
      const newest = entries().at(-1)?.n ?? 0;
      let ended = false;
      let waiting = pending();
      for (const entry of incoming) {
        if (typeof entry?.n !== "number") continue;
        const previous = known.get(entry.n);
        // A page requested before a live completion may arrive after it.
        // An inferred interruption also carries less evidence than the actual result.
        if (previous?.kind === "step" && entry.kind === "step" && previous.id === entry.id &&
            ((previous.status !== "running" && entry.status === "running") ||
             ((previous.status === "ok" || previous.status === "error") && entry.status === "interrupted"))) continue;
        const fresh = previous === undefined;
        known.set(entry.n, entry);
        // An entry after all those known comes once the message being written is over: its
        // own text as an entry, a step it called, a result, or someone else's words. Entries up
        // to the follow acknowledgement were there before any piece now shown was sent.
        if (fresh && entry.n > Math.max(newest, followThrough)) ended = true;
        if (fresh) {
          const i = waiting.findIndex((p) => settles(entry, p));
          if (i >= 0) waiting = [...waiting.slice(0, i), ...waiting.slice(i + 1)];
        }
      }
      entries.set([...known.values()].sort(byN));
      pending.set(waiting);
      if (ended) endMessage();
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
    const version = taskVersion;
    try {
      const page = await deps.api.taskMessages(id, { limit: pageSize });
      if (closed) return;
      batch(() => {
        if (taskVersion === version) task.set(page.task);
        live.set(page.live);
        merge(page.entries);
        httpThrough = page.entries.at(-1)?.n ?? 0;
        hasOlder.set(page.hasMore);
        error.set(null);
        state.set("ready");
      });
    } catch (err) {
      await refused(err);
    }
  }

  function load(): Promise<void> {
    if (!loading) loading = loadFirst().finally(() => {
      loading = null;
      const retry = retryLoadAfterAck;
      retryLoadAfterAck = false;
      if (retry && !closed && state() === "error") {
        state.set("loading");
        void load();
      } else void catchUp();
    });
    return loading;
  }

  /** Fetch through the follow acknowledgement, and revisit steps that were running offline. */
  async function catchUp() {
    if (closed || catching || state() !== "ready") return;
    const running = revisitSteps && entries().find((entry) => entry.kind === "step" && entry.status === "running");
    revisitSteps = false;
    const refresh = refreshAfterAck;
    refreshAfterAck = false;
    if (!refresh && !running && httpThrough >= followThrough) return;
    catching = true;
    const version = ackVersion;
    try {
      let after = running ? Math.min(httpThrough, running.n - 1) : httpThrough;
      let guard = 0;
      for (;;) {
        const viewVersion = taskVersion;
        const page = await deps.api.taskMessages(id, { after, limit: 200 });
        if (closed) return;
        const last = page.entries.at(-1);
        batch(() => {
          if (taskVersion === viewVersion) task.set(page.task);
          live.set(page.live);
          merge(page.entries);
        });
        if (last) httpThrough = Math.max(httpThrough, last.n);
        if (!page.hasMore || !last || last.n <= after || ++guard >= 50) break;
        after = last.n;
      }
    } catch (err) {
      await failedLater(err);
    } finally {
      catching = false;
      // A new follow can be acknowledged while an older HTTP request is pending.
      // Retry only for a new ack, not indefinitely on a stale or failed response.
      if (ackVersion !== version) void catchUp();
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
    streamingPartial,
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
    async send(raw: string, questionId?: string): Promise<TaskSendResult> {
      const text = raw.trim();
      if (!text) return { ok: false, reason: "empty" };
      const key = `tp${++seq}`;
      const after = entries().at(-1)?.n ?? 0;
      pending.set([...pending(), { key, text, after, ...(questionId !== undefined ? { questionId } : {}) }]);
      try {
        const answer = questionId === undefined ? await deps.api.postTaskContinuation(id, text) : await deps.api.postTaskAnswer(id, questionId, text);
        // The entry that shows it arrives on the socket; without one, the next catch-up brings it.
        return { ok: true, outcome: answer.outcome, ...(answer.questionId ? { questionId: answer.questionId } : {}) };
      } catch (err) {
        pending.set(pending().filter((p) => p.key !== key));
        if (err instanceof ApiError && err.status === 401) deps.fail(err);
        if (err instanceof ApiError) {
          // No fall back to messages: a legacy unscoped route can turn a stale draft into an answer.
          if (err.status === 404 && !err.code) return { ok: false, code: "task_draft_unsupported", reason: err.message };
          return { ok: false, reason: err.message, ...(err.code ? { code: err.code } : {}) };
        }
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
      }
    },
    /** Stops following. Closing again, or after `detach`, sends nothing. */
    close() {
      if (closed) return;
      closed = true;
      deps.send({ type: "unfollow_task", taskId: id });
    },
    /**
     * Ends this conversation without unfollowing: another one for the same task takes its
     * place on the socket, and the daemon follows a task once per client.
     */
    detach() {
      closed = true;
    },

    // The store's socket events for this task.
    onFollowing(lastEntry: number) {
      followThrough = lastEntry;
      ackVersion++;
      revisitSteps = true;
      refreshAfterAck ||= reconnectOnNextAck;
      reconnectOnNextAck = false;
      if (state() === "error" && !loading) {
        state.set("loading");
        void load();
      } else if (state() === "loading" || state() === "error") {
        retryLoadAfterAck = true;
      } else void catchUp();
    },
    onEntry(entry: TaskEntry) {
      batch(() => {
        merge([entry]);
        if (entry.kind === "assistant") endMessage();
      });
    },
    onDelta(text: string) {
      written.set((written() ?? "") + text);
    },
    onTask(view: TaskView) {
      taskVersion++;
      batch(() => {
        task.set(view);
        // A task that finished, was stopped or waits for an answer writes nothing more.
        if (view.status !== "running" || view.waiting) endMessage();
      });
    },
    /** The socket is open again: follow again and fetch what was missed. */
    onReconnect() {
      // What was shown is dropped; pieces that come before the next entry may be a message's tail.
      written.set(null);
      streamingPartial.set(true);
      reconnectOnNextAck = true;
      deps.send({ type: "follow_task", taskId: id });
    },
    onDisconnect() {
      written.set(null);
    },
  };
}
