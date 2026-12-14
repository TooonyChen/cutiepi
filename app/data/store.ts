// The app's state as signals, kept in step with the daemon: the conversation
// (history plus what arrives live), the reply being written, tasks, triggers,
// the browser and memory. It talks to the daemon through an Api and a socket
// opener it is given, and schedules through a Scheduler it is given, so tests
// drive it without a network or real time. No UI here.

import { batch, computed, signal } from "nsh";
import { type Api, ApiError } from "./api";
import { createDaemonSettings } from "./daemonSettings";
import type {
  BrowserState,
  ClientEvent,
  ConversationSummary,
  Message,
  Notes,
  RawMessage,
  SearchHit,
  ServerEvent,
  TaskDetail,
  Status,
  TaskView,
  TriggerView,
} from "./types";

export type ConnectionState = "connecting" | "open" | "reconnecting" | "unauthorized";

/** A socket the store opened. */
export interface SocketHandle {
  send(text: string): void;
  close(): void;
}

export interface SocketHandlers {
  onMessage(text: string): void;
  /** The socket closed or never opened. */
  onClose(): void;
}

export type OpenSocket = (handlers: SocketHandlers) => SocketHandle;

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

// Cap long timeouts to the signed 32-bit limit used by browser timers.
const MAX_TIMER_MS = 2_147_483_647;
const TRIGGER_RETRY_MS = 30_000;

export const realScheduler: Scheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

/** A local message awaiting confirmation, or text kept for the person to recover. */
export interface PendingMessage {
  key: string;
  text: string;
  at: string;
  delivery: "socket" | "http" | "not_sent" | "unconfirmed";
}

export const isRecoverableDraft = (message: PendingMessage): boolean =>
  message.delivery === "not_sent" || message.delivery === "unconfirmed";

export interface StoreOptions {
  api: Api;
  openSocket: OpenSocket;
  scheduler?: Scheduler;
  /** Messages per page of history. */
  pageSize?: number;
  /** Reconnect delays: the first, and the longest. */
  backoffMs?: { first: number; max: number };
  /** Wait this long after typing stops before searching memory. */
  searchDebounceMs?: number;
}

function byId(a: Message, b: Message) {
  return a.id - b.id;
}

export type Store = ReturnType<typeof createStore>;

export function createStore(options: StoreOptions) {
  const api = options.api;
  const clock = options.scheduler ?? realScheduler;
  const pageSize = options.pageSize ?? 50;
  const backoff = options.backoffMs ?? { first: 500, max: 15_000 };

  const connection = signal<ConnectionState>("connecting");
  const lastError = signal<string | null>(null);
  const messages = signal<Message[]>([]);
  const pending = signal<PendingMessage[]>([]);
  // The composer survives page navigation, but only within this connection store.
  const composerDraft = signal("");
  const hasOlder = signal(false);
  const loadingOlder = signal(false);
  const loaded = signal(false);
  const streaming = signal<string | null>(null);
  // A history tail is not evidence that the current connection owes a reply.
  const awaitingReply = signal(false);
  const tasks = signal<TaskView[]>([]);
  const details = signal<Record<string, TaskDetail>>({});
  const triggers = signal<TriggerView[]>([]);
  const browser = signal<BrowserState | null>(null);
  const notes = signal<Notes | null>(null);
  const conversations = signal<ConversationSummary[] | null>(null);
  const searchQuery = signal("");
  const searching = signal(false);
  const searchResults = signal<SearchHit[] | null>(null);
  const searchFailed = signal(false);
  /** The front session now, as the socket last said. */
  const sessionId = signal<string | null>(null);

  const daemonSettings = createDaemonSettings(api, (error) => fail(error));

  let socket: SocketHandle | null = null;
  let open = false;
  let liveReplyCursor = 0;
  let stopped = false;
  let attempt = 0;
  let retry: unknown = undefined;
  let pendingSeq = 0;
  let searchTimer: unknown = undefined;
  let searchSeq = 0;
  let triggerRequest = 0;
  let triggerRefreshing = false;
  let triggerTimer: unknown = undefined;
  let scheduleViewers = 0;
  /** Only the newest in-flight detail request for each task may update the cache. */
  const detailRequests = new Map<string, { view: TaskView | undefined }>();

  const maxId = () => {
    const list = messages();
    return list.length ? (list[list.length - 1] as Message).id : 0;
  };

  /** Live reply state is ordered separately from history, which can arrive ahead of the socket. */
  function noteLiveUser(id: number) {
    if (!open || id <= liveReplyCursor) return;
    liveReplyCursor = id;
    awaitingReply.set(true);
  }

  function noteLiveCompletion(id: number | undefined) {
    if (typeof id === "number") {
      // Outbox replay can repeat a recorded answer after the greeting or a newer live request.
      if (id <= liveReplyCursor) return;
      liveReplyCursor = id;
    }
    awaitingReply.set(false);
    streaming.set(null);
  }

  /** Adds messages, dropping ids already shown; only legacy socket sends use text echoes. */
  function merge(incoming: Message[], settleSocket = true) {
    if (incoming.length === 0) return;
    batch(() => {
      const known = new Map(messages().map((m) => [m.id, m]));
      let waiting = pending();
      for (const m of incoming) {
        if (known.has(m.id)) continue;
        known.set(m.id, m);
        if (settleSocket && m.role === "user") {
          const i = waiting.findIndex((p) => p.delivery === "socket" && p.text === m.text);
          if (i >= 0) waiting = [...waiting.slice(0, i), ...waiting.slice(i + 1)];
        }
      }
      messages.set([...known.values()].sort(byId));
      pending.set(waiting);
    });
  }

  /** Without a receipt, neither a socket close nor a write error proves it was not delivered. */
  function unconfirmSocketSends(key?: string) {
    const waiting = pending();
    const lost = (message: PendingMessage) => message.delivery === "socket" && (key === undefined || message.key === key);
    if (waiting.some(lost)) pending.set(waiting.map((message) => lost(message) ? { ...message, delivery: "unconfirmed" } : message));
  }

  function fail(error: unknown) {
    if (error instanceof ApiError && error.status === 401) {
      connection.set("unauthorized");
      stopped = true;
      closeSocket();
      return;
    }
    lastError.set(error instanceof Error ? error.message : String(error));
  }

  async function catchUp(lastMessageId: number) {
    try {
      if (!loaded()) {
        const page = await api.messages({ limit: pageSize });
        merge(page.messages);
        hasOlder.set(page.hasMore);
        loaded.set(true);
      }
      // Fetch whatever came after the newest message shown, page by page.
      let guard = 0;
      while (maxId() < lastMessageId && guard++ < 100) {
        const page = await api.messages({ after: maxId(), limit: 500 });
        merge(page.messages);
        if (!page.hasMore || page.messages.length === 0) break;
      }
    } catch (error) {
      fail(error);
    }
  }

  async function refreshTasks() {
    try {
      tasks.set((await api.tasks()).tasks);
      const cached = details();
      for (const task of tasks()) {
        // The list does not name the question. A different question can have
        // the same waiting flag and timestamp, so always refresh its detail.
        if (task.waiting) {
          void loadTask(task.id, task);
          continue;
        }
        const detail = cached[task.id];
        // Reconnect may have missed the live event for an already opened task.
        const changed = detail && (detail.updatedAt !== task.updatedAt || detail.status !== task.status || detail.waiting !== task.waiting);
        const pending = detailRequests.get(task.id);
        if (pending) {
          const seen = pending.view;
          // Do not duplicate a compatible fetch, but its response can predate a
          // change of state the list now knows about.
          const newer = !seen || task.updatedAt > seen.updatedAt ||
            (task.updatedAt === seen.updatedAt && (task.status !== seen.status || task.waiting !== seen.waiting));
          if (newer) void loadTask(task.id, task);
        } else if (changed) {
          void loadTask(task.id, task);
        }
      }
    } catch (error) {
      fail(error);
    }
  }

  function clearTriggerTimer() {
    if (triggerTimer !== undefined) clock.clearTimeout(triggerTimer);
    triggerTimer = undefined;
  }

  function armTriggerTimer() {
    clearTriggerTimer();
    if (stopped || !open || !scheduleViewers || triggerRefreshing) return;
    const now = clock.now();
    let delay = Infinity;
    for (const trigger of triggers()) {
      if (trigger.kind !== "cron" || !trigger.nextRunAt) continue;
      const wait = Date.parse(trigger.nextRunAt) - now;
      if (!Number.isFinite(wait)) continue;
      // An older response (or a fast client clock) can still show the same instant.
      // Retry at a bounded rate instead of immediately fetching again in a loop.
      delay = Math.min(delay, wait > 0 ? wait + 1 : TRIGGER_RETRY_MS);
    }
    if (!Number.isFinite(delay)) return; // Older daemons omit the timestamp.
    triggerTimer = clock.setTimeout(() => {
      triggerTimer = undefined;
      void refreshTriggers(true);
    }, Math.min(delay, MAX_TIMER_MS));
  }

  async function refreshTriggers(quiet = false) {
    const request = ++triggerRequest;
    // Do not let a timer from the old list supersede this authoritative fetch.
    triggerRefreshing = true;
    clearTriggerTimer();
    try {
      const answer = await api.triggers();
      if (request === triggerRequest && !stopped) triggers.set(answer.triggers);
    } catch (error) {
      // Keep timer retries quiet, except a refusal which still ends the connection.
      if (request === triggerRequest && !stopped && (!quiet || error instanceof ApiError && error.status === 401))
        fail(error);
    } finally {
      if (request === triggerRequest) {
        triggerRefreshing = false;
        armTriggerTimer();
      }
    }
  }

  async function refreshBrowser() {
    try {
      browser.set(await api.browser());
    } catch (error) {
      // A daemon without a browser may refuse; no browser block then.
      if (error instanceof ApiError && error.status === 401) fail(error);
      else browser.set(null);
    }
  }

  async function loadTask(id: string, view = tasks().find((task) => task.id === id)): Promise<TaskDetail | undefined> {
    if (stopped) return undefined;
    const request = { view };
    detailRequests.set(id, request);
    try {
      const { task } = await api.task(id);
      if (stopped || detailRequests.get(id) !== request) return undefined;
      details.set({ ...details(), [id]: task });
      return task;
    } catch (error) {
      if (!stopped && detailRequests.get(id) === request) fail(error);
      return undefined;
    } finally {
      if (detailRequests.get(id) === request) detailRequests.delete(id);
    }
  }

  function upsertTask(task: TaskView) {
    const list = tasks();
    const i = list.findIndex((t) => t.id === task.id);
    tasks.set(i >= 0 ? [...list.slice(0, i), task, ...list.slice(i + 1)] : [...list, task]);
    // An open detail still follows the task while its first fetch is pending.
    if (details()[task.id] || detailRequests.has(task.id) || task.waiting) void loadTask(task.id, task);
  }

  function handle(event: ServerEvent) {
    switch (event.type) {
      case "ready":
        sessionId.set(event.sessionId);
        attempt = 0;
        open = true;
        liveReplyCursor = event.lastMessageId ?? 0;
        awaitingReply.set(event.busy === true);
        connection.set("open");
        lastError.set(null);
        void catchUp(event.lastMessageId);
        // Replace pre-ready reads directly: an open detail must not depend on the
        // list succeeding, and each retry stays discoverable on another ready.
        const reconnectDetails = [...detailRequests];
        detailRequests.clear();
        for (const [id, request] of reconnectDetails) void loadTask(id, request.view);
        void refreshTasks();
        void refreshTriggers();
        void refreshBrowser();
        void daemonSettings.refresh();
        return;
      case "settings":
        // Changed here, in another client, or the bot's state or waiting list moved.
        void daemonSettings.refresh();
        return;
      case "user_message":
        batch(() => {
          noteLiveUser(event.id);
          merge([{ id: event.id, at: event.at, role: "user", text: event.text }]);
        });
        return;
      case "assistant_delta":
        streaming.set((streaming() ?? "") + event.text);
        return;
      case "assistant_message":
        batch(() => {
          noteLiveCompletion(event.id);
          merge([{ id: event.id, at: event.at, role: "assistant", text: event.text }]);
        });
        return;
      case "error":
        batch(() => {
          noteLiveCompletion(event.id);
          merge([{ id: event.id, at: event.at, role: "error", text: event.message }]);
        });
        return;
      case "triggers_changed":
        void refreshTriggers(true);
        return;
      case "task":
        upsertTask(event.task);
        return;
      case "browser": {
        const current = browser();
        const next: BrowserState = {
          enabled: true,
          control: event.control,
          ...(event.task ? { task: event.task } : {}),
          ...(current?.viewLink ? { viewLink: current.viewLink } : {}),
        };
        browser.set(next);
        // The link is never pushed; ask for it once something is to be seen.
        if (event.control !== "nobody" && !current?.viewLink) void refreshBrowser();
        return;
      }
      default:
        return;
    }
  }

  function closeSocket() {
    const closing = socket;
    socket = null;
    open = false;
    detailRequests.clear();
    unconfirmSocketSends();
    awaitingReply.set(false);
    streaming.set(null);
    closing?.close();
  }

  function connect() {
    if (stopped) return;
    connection.set(attempt === 0 && !loaded() ? "connecting" : "reconnecting");
    socket = options.openSocket({
      onMessage(text) {
        let event: ServerEvent;
        try {
          event = JSON.parse(text) as ServerEvent;
        } catch {
          return;
        }
        handle(event);
      },
      onClose() {
        socket = null;
        open = false;
        clearTriggerTimer();
        if (stopped) return;
        unconfirmSocketSends();
        awaitingReply.set(false);
        streaming.set(null);
        connection.set("reconnecting");
        const delay = Math.min(backoff.first * 2 ** attempt, backoff.max);
        attempt += 1;
        retry = clock.setTimeout(connect, delay);
      },
    });
  }

  function send(raw: string): boolean {
    const text = raw.trim();
    if (!text) return false;
    const key = `p${++pendingSeq}`;
    const activeSocket = open ? socket : null;
    pending.set([...pending(), { key, text, at: new Date(clock.now()).toISOString(), delivery: activeSocket ? "socket" : "http" }]);
    if (activeSocket) {
      const event: ClientEvent = { type: "user_message", text };
      try {
        activeSocket.send(JSON.stringify(event));
      } catch (error) {
        unconfirmSocketSends(key);
        fail(error);
      }
    } else {
      // Bind the receipt to this request, not to a same-text broadcast from another device.
      void api.postMessage(text)
        .then((answer) => {
          const message = answer?.message;
          if (!message || message.role !== "user" || !Number.isSafeInteger(message.id) || message.id < 1 || message.text !== text ||
              typeof message.at !== "string" || !Number.isFinite(Date.parse(message.at))) {
            throw new Error("No valid message receipt was received.");
          }
          batch(() => {
            // A late HTTP response cannot put us back before a newer recorded message.
            if (message.id >= maxId()) noteLiveUser(message.id);
            pending.set(pending().filter((p) => p.key !== key));
            merge([message], false);
          });
        })
        .catch((error: unknown) => {
          // The daemon explicitly rejects invalid or unauthorized requests before recording them.
          const refused = error instanceof ApiError && [400, 401, 403, 413].includes(error.status);
          // A network failure can also lose only the response. Keep the draft, never retry it automatically.
          pending.set(pending().map((p) => (p.key === key ? { ...p, delivery: refused ? "not_sent" : "unconfirmed" } : p)));
          fail(error);
        });
    }
    return true;
  }

  /** Moves just this failed send out of the list when the person restores or discards it. */
  function takeDraft(key: string): string | undefined {
    const message = pending().find((p) => p.key === key && isRecoverableDraft(p));
    if (!message) return undefined;
    pending.set(pending().filter((p) => p.key !== key));
    return message.text;
  }

  async function loadOlder() {
    if (!hasOlder() || loadingOlder()) return;
    const first = messages()[0];
    if (!first) return;
    loadingOlder.set(true);
    try {
      const page = await api.messages({ before: first.id, limit: pageSize });
      merge(page.messages);
      hasOlder.set(page.hasMore);
    } catch (error) {
      fail(error);
    } finally {
      loadingOlder.set(false);
    }
  }

  async function runSearch(query: string, seq: number) {
    try {
      // The daemon searches only the conversation the person had (docs/api.md).
      const { results } = await api.search(query);
      if (seq === searchSeq) searchResults.set(results);
    } catch (error) {
      if (seq !== searchSeq) return;
      // A search refusal is not an empty result, and its raw diagnostic is not UI copy.
      if (error instanceof ApiError && error.status === 401) fail(error);
      searchFailed.set(true);
    } finally {
      if (seq === searchSeq) searching.set(false);
    }
  }

  function scheduleSearch(query: string, immediately = false) {
    // Invalidate the old request as soon as the query changes, not after the debounce.
    const seq = ++searchSeq;
    const trimmed = query.trim();
    if (searchTimer !== undefined) clock.clearTimeout(searchTimer);
    searchTimer = undefined;
    batch(() => {
      searchQuery.set(query);
      searchResults.set(null);
      searchFailed.set(false);
      searching.set(trimmed.length > 0);
    });
    if (!trimmed) return;
    const start = () => {
      if (seq !== searchSeq) return;
      searchTimer = undefined;
      void runSearch(trimmed, seq);
    };
    if (immediately) start();
    else searchTimer = clock.setTimeout(start, options.searchDebounceMs ?? 400);
  }

  const waitingTasks = computed(() => tasks().filter((t) => t.status === "running" && t.waiting));
  /** The live connection reports work, or a locally submitted message still awaits confirmation. */
  const replying = computed(() => awaitingReply() || streaming() !== null || pending().some((p) => !isRecoverableDraft(p)));

  return {
    connection,
    lastError,
    messages,
    pending,
    composerDraft,
    hasOlder,
    loadingOlder,
    loaded,
    streaming,
    tasks,
    details,
    triggers,
    browser,
    notes,
    conversations,
    sessionId,
    searchQuery,
    searching,
    searchResults,
    searchFailed,
    waitingTasks,
    replying,
    /** The daemon's settings: models, history search, Telegram, quiet hours. */
    daemonSettings,

    start() {
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      triggerRequest++;
      triggerRefreshing = false;
      clearTriggerTimer();
      if (retry !== undefined) clock.clearTimeout(retry);
      if (searchTimer !== undefined) clock.clearTimeout(searchTimer);
      closeSocket();
    },
    send,
    takeDraft,
    loadOlder,
    loadTask,
    refreshTasks,
    refreshTriggers,
    /** While Activity is mounted, ask the daemon for a new instant after the current one. */
    watchTriggerTimes() {
      scheduleViewers++;
      armTriggerTimer();
      let watching = true;
      return () => {
        if (!watching) return;
        watching = false;
        scheduleViewers--;
        if (!scheduleViewers) clearTriggerTimer();
      };
    },
    refreshBrowser,
    async cancelTask(id: string) {
      try {
        await api.cancelTask(id);
        await refreshTasks();
      } catch (error) {
        fail(error);
      }
    },
    async fireTrigger(name: string): Promise<string | undefined> {
      try {
        const { outcome } = await api.fireTrigger(name);
        await refreshTriggers();
        return outcome;
      } catch (error) {
        fail(error);
        return undefined;
      }
    },
    async deleteTrigger(name: string) {
      try {
        await api.deleteTrigger(name);
        triggers.set(triggers().filter((t) => t.name !== name));
        // A delete may overlap another client's edit and its notification. Start a fresh
        // list rather than dropping every in-flight answer and keeping an old cache.
        await refreshTriggers(true);
      } catch (error) {
        fail(error);
      }
    },
    async takeover() {
      try {
        browser.set({ ...(await api.takeover()).browser, ...(browser()?.viewLink ? { viewLink: browser()?.viewLink } : {}) });
      } catch (error) {
        fail(error);
      }
    },
    async handback() {
      try {
        browser.set({ ...(await api.handback()).browser, ...(browser()?.viewLink ? { viewLink: browser()?.viewLink } : {}) });
      } catch (error) {
        fail(error);
      }
    },
    /** On a refusal, `code` is the daemon's reason (see docs/api.md) and `message` its English text. */
    async newSession(): Promise<{ ok: boolean; code?: string; message?: string }> {
      try {
        await api.newSession();
        conversations.set(null);
        return { ok: true };
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) return { ok: false, message: error.message, ...(error.code ? { code: error.code } : {}) };
        fail(error);
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    },
    /** What the daemon says about itself (GET /status); null when it cannot be reached. */
    async status(): Promise<Status | null> {
      try {
        return await api.status();
      } catch {
        return null;
      }
    },
    async loadNotes() {
      try {
        notes.set(await api.notes());
      } catch (error) {
        fail(error);
      }
    },
    async loadConversations() {
      try {
        conversations.set((await api.conversations()).conversations);
      } catch (error) {
        fail(error);
      }
    },
    /** Sets the memory query; the search runs once typing pauses. */
    search(query: string) {
      scheduleSearch(query);
    },
    retrySearch() {
      if (searchFailed()) scheduleSearch(searchQuery(), true);
    },
    async memoryMessages(session: string, from: number, to?: number): Promise<RawMessage[]> {
      try {
        return (await api.memoryMessages(session, from, to)).messages;
      } catch (error) {
        fail(error);
        return [];
      }
    },
  };
}
