// The data layer against a fake daemon: no network, no real time.

import { expect, test } from "nsh/test";
import { type HttpFetch, createApi } from "../data/api";
import { type Scheduler, type SocketHandlers, createStore } from "../data/store";
import { nativeSocketOpener } from "../data/transport";
import type { Message, ServerEvent, TaskView, TriggerView } from "../data/types";

const at = (n: number) => `2026-12-12T09:00:${String(n).padStart(2, "0")}.000Z`;
const msg = (id: number, role: Message["role"], text: string): Message => ({ id, at: at(id % 60), role, text });

function fakeDaemon(post?: HttpFetch) {
  const history: Message[] = [];
  const requests: string[] = [];
  const tasks: TaskView[] = [];
  const posted: string[] = [];
  const triggers: TriggerView[] = [];
  const fetchImpl: HttpFetch = async (url, request) => {
    const u = new URL(url);
    requests.push(`${request.method} ${u.pathname}${u.search}`);
    const json = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
    if (request.headers.authorization !== "Bearer secret") return json(401, { error: "bad token" });
    const path = u.pathname.replace("/api/v1", "");
    if (path === "/messages" && request.method === "GET") {
      const limit = Number(u.searchParams.get("limit") ?? "50");
      const before = u.searchParams.get("before");
      const after = u.searchParams.get("after");
      let list = history;
      if (before) list = history.filter((m) => m.id < Number(before));
      if (after) {
        const rest = history.filter((m) => m.id > Number(after));
        return json(200, { messages: rest.slice(0, limit), hasMore: rest.length > limit });
      }
      return json(200, { messages: list.slice(-limit), hasMore: list.length > limit });
    }
    if (path === "/messages" && request.method === "POST") {
      const text = (JSON.parse(typeof request.body === "string" ? request.body : "{}") as { text: string }).text;
      posted.push(text);
      if (post) return post(url, request);
      const m = msg(history.length + 1, "user", text);
      history.push(m);
      return json(202, { message: m });
    }
    if (path === "/tasks") return json(200, { tasks });
    if (path.startsWith("/tasks/")) {
      const task = tasks.find((t) => t.id === path.split("/")[2]);
      return json(200, { task: { ...task, questions: [{ id: "q1", text: "要订带早餐的房间吗？", askedAt: at(5) }] } });
    }
    if (path === "/triggers") return json(200, { triggers });
    if (path === "/browser") return json(200, { enabled: true, control: "nobody" });
    if (path === "/memory/search") {
      return json(200, {
        results: [
          { kind: "message", role: "user", text: `hit ${u.searchParams.get("q")}`, session: "s1", n: 1, at: at(1) },
          { kind: "message", role: "user", text: "You are a background session.", session: "worker", n: 1, at: at(1) },
          { kind: "summary", text: "summary", title: "t", session: "old", from: 1, to: 2, at: at(1) },
        ],
      });
    }
    if (path === "/memory/conversations") return json(200, { conversations: [] });
    if (path === "/session/new") return json(409, { started: false, code: "turn_in_progress", reason: "The assistant is in the middle of a reply." });
    return json(404, { error: "no route" });
  };
  return { history, requests, tasks, posted, triggers, fetchImpl };
}

function fakeClock() {
  let now = Date.parse("2026-12-12T10:00:00Z");
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let seq = 0;
  const scheduler: Scheduler = {
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.push({ at: now + ms, fn, id });
      return id;
    },
    clearTimeout(handle) {
      const i = timers.findIndex((t) => t.id === handle);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => now,
  };
  return {
    scheduler,
    advance(ms: number) {
      now += ms;
      for (const t of timers.filter((t) => t.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    },
    timers,
  };
}

function fakeSockets() {
  const opened: Array<{ handlers: SocketHandlers; sent: string[]; closed: boolean }> = [];
  return {
    opened,
    open: (handlers: SocketHandlers) => {
      const sock = { handlers, sent: [] as string[], closed: false };
      opened.push(sock);
      return {
        send: (text: string) => sock.sent.push(text),
        close: () => {
          sock.closed = true;
        },
      };
    },
    last() {
      return opened[opened.length - 1] as (typeof opened)[number];
    },
    emit(event: ServerEvent) {
      this.last().handlers.onMessage(JSON.stringify(event));
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

function setup(token = "secret", post?: HttpFetch) {
  const daemon = fakeDaemon(post);
  const clock = fakeClock();
  const sockets = fakeSockets();
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token }, daemon.fetchImpl),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
    pageSize: 3,
    backoffMs: { first: 500, max: 4000 },
    searchDebounceMs: 300,
  });
  return { daemon, clock, sockets, store };
}

test("ready loads the latest page; scrolling back loads older messages", async () => {
  const { daemon, sockets, store } = setup();
  for (let i = 1; i <= 7; i++) daemon.history.push(msg(i, i % 2 ? "user" : "assistant", `m${i}`));
  store.start();
  expect(store.connection()).toBe("connecting");
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 7 });
  await flush();
  expect(store.connection()).toBe("open");
  expect(store.messages().map((m) => m.id)).toEqual([5, 6, 7]);
  expect(store.hasOlder()).toBe(true);
  await store.loadOlder();
  expect(store.messages().map((m) => m.id)).toEqual([2, 3, 4, 5, 6, 7]);
  await store.loadOlder();
  expect(store.messages().map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(store.hasOlder()).toBe(false);
  expect(daemon.requests).toContain("GET /api/v1/messages?before=2&limit=3");
});

test("an idle ready snapshot does not turn a history-only user message into a live reply", async () => {
  for (const busy of [false, undefined]) {
    const { daemon, sockets, store } = setup();
    const sent = msg(1, "user", "A message accepted by a previous process");
    daemon.history.push(sent);
    store.start();
    sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: sent.id, ...(busy === undefined ? {} : { busy }) });
    await flush();
    expect(store.messages()).toEqual([sent]);
    expect(store.replying()).toBe(false);
    // A repeated event at the history cursor is not a newly accepted live turn.
    sockets.emit({ type: "user_message", id: sent.id, text: sent.text, at: sent.at });
    expect(store.replying()).toBe(false);
    expect(daemon.posted).toEqual([]);
    expect(sockets.last().sent).toEqual([]);
    store.stop();
  }
});

test("historical and out-of-order numbered completions don't clear active socket work", async () => {
  const { daemon, sockets, store } = setup();
  const oldError = msg(1, "error", "An earlier error");
  const oldAnswer = msg(2, "assistant", "An earlier completed reply");
  daemon.history.push(oldError, oldAnswer, msg(3, "user", "Still working at reconnect"));
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 3, busy: true });
  sockets.emit({ type: "assistant_message", id: oldAnswer.id, text: oldAnswer.text, at: oldAnswer.at });
  await flush();
  expect(store.replying()).toBe(true);
  sockets.emit({ type: "assistant_delta", text: "Still live…" });
  sockets.emit({ type: "error", id: oldError.id, message: oldError.text, at: oldError.at });
  expect(store.replying()).toBe(true);
  expect(store.streaming()).toBe("Still live…");

  sockets.emit({ type: "user_message", id: 5, text: "A newer live request", at: at(5) });
  sockets.emit({ type: "assistant_message", id: 4, text: "An older outbox item arriving late", at: at(4) });
  expect(store.messages().some((message) => message.id === 4)).toBe(true);
  expect(store.replying()).toBe(true);
  expect(store.streaming()).toBe("Still live…");
  sockets.emit({ type: "error", message: "A modern command error is not a chat reply" });
  expect(store.replying()).toBe(true);
  expect(store.streaming()).toBe("Still live…");

  sockets.emit({ type: "assistant_message", id: 6, text: "Current work finished", at: at(6) });
  expect(store.replying()).toBe(false);
  expect(store.streaming()).toBe(null);
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 6 });
  sockets.emit({ type: "user_message", id: 7, text: "A request to a legacy daemon", at: at(7) });
  expect(store.replying()).toBe(true);
  sockets.last().handlers.onMessage(JSON.stringify({ type: "error", message: "Legacy unnumbered error" }));
  expect(store.replying()).toBe(false);
  store.stop();
});

test("a history fetch ahead of the socket does not hide genuine live user or completion events", async () => {
  const { daemon, sockets, store } = setup();
  const user = msg(2, "user", "Live input arriving just after the greeting");
  const answer = msg(3, "assistant", "Live answer");
  daemon.history.push(msg(1, "assistant", "Before the greeting"), user, answer);
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 1, busy: false });
  await flush();
  expect(store.messages()).toEqual(daemon.history);
  expect(store.replying()).toBe(false);

  sockets.emit({ type: "user_message", id: user.id, text: user.text, at: user.at });
  expect(store.replying()).toBe(true);
  sockets.emit({ type: "assistant_delta", text: "Live…" });
  sockets.emit({ type: "assistant_message", id: answer.id, text: answer.text, at: answer.at });
  expect(store.replying()).toBe(false);
  expect(store.streaming()).toBe(null);
  expect(store.messages()).toEqual(daemon.history);
  store.stop();
});

test("a ready snapshot can show active work and live events still track a new reply", async () => {
  const { daemon, clock, sockets, store } = setup();
  const sent = msg(1, "user", "Was the work still running?");
  daemon.history.push(sent);
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: sent.id, busy: true });
  await flush();
  expect(store.replying()).toBe(true);
  sockets.last().handlers.onClose();
  expect(store.replying()).toBe(false);
  clock.advance(500);
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: sent.id, busy: false });
  await flush();
  expect(store.replying()).toBe(false);

  const live = msg(2, "user", "A new live message");
  sockets.emit({ type: "user_message", id: live.id, text: live.text, at: live.at });
  expect(store.replying()).toBe(true);
  sockets.emit({ type: "assistant_delta", text: "Live answer" });
  expect(store.replying()).toBe(true);
  sockets.emit({ type: "assistant_message", id: 3, text: "Live answer complete.", at: at(3) });
  expect(store.replying()).toBe(false);
  expect(store.streaming()).toBe(null);
  sockets.emit({ type: "user_message", id: 4, text: "Another live message", at: at(4) });
  expect(store.replying()).toBe(true);
  sockets.emit({ type: "error", id: 5, message: "Model unavailable", at: at(5) });
  expect(store.replying()).toBe(false);
  expect(daemon.posted).toEqual([]);
  expect(sockets.opened.map((socket) => socket.sent)).toEqual([[], []]);
  store.stop();
});

test("HTTP acceptance before its socket echo does not lose live waiting or revive older work", async () => {
  for (const scenario of ["new", "covered by ready", "already answered"] as const) {
    type Response = Awaited<ReturnType<HttpFetch>>;
    let accept = (_value: Response) => {};
    let releaseCatchUp = () => {};
    const receipt = new Promise<Response>((resolve) => { accept = resolve; });
    const catchUp = new Promise<void>((resolve) => { releaseCatchUp = resolve; });
    const daemon = fakeDaemon(() => receipt);
    const clock = fakeClock();
    const sockets = fakeSockets();
    const sent = msg(1, "user", "A submission from while the socket was down");
    const store = createStore({
      api: createApi({ address: "127.0.0.1:4717", token: "secret" }, async (url, request) => {
        if (scenario === "covered by ready" && new URL(url).searchParams.has("after")) await catchUp;
        return daemon.fetchImpl(url, request);
      }),
      openSocket: sockets.open,
      scheduler: clock.scheduler,
    });
    try {
      store.start();
      sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0, busy: false });
      await flush();
      sockets.last().handlers.onClose();
      store.send(sent.text);
      clock.advance(500);
      if (scenario === "covered by ready") daemon.history.push(sent);
      sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: scenario === "covered by ready" ? 1 : 0, busy: false });
      if (scenario === "already answered") {
        sockets.emit({ type: "assistant_message", id: 2, at: at(2), text: "Answered before the response arrived." });
      }

      accept({ status: 202, text: async () => JSON.stringify({ message: sent }) });
      await flush();
      expect(store.pending()).toEqual([]);
      expect(store.replying()).toBe(scenario === "new");
      sockets.emit({ type: "user_message", id: sent.id, at: sent.at, text: sent.text });
      expect(store.replying()).toBe(scenario === "new");
      if (scenario === "new") {
        sockets.emit({ type: "assistant_message", id: 2, at: at(2), text: "Now answered." });
        expect(store.replying()).toBe(false);
      }
      expect(daemon.posted).toEqual([sent.text]);
      expect(sockets.opened.map((socket) => socket.sent)).toEqual([[], []]);
    } finally {
      releaseCatchUp();
      store.stop();
    }
  }
});

test("an owned receipt which history already contains still advances live state unless history is newer", async () => {
  for (const alreadyAnswered of [false, true]) {
    type Response = Awaited<ReturnType<HttpFetch>>;
    let accept = (_response: Response) => {};
    const response = new Promise<Response>((resolve) => { accept = resolve; });
    const { daemon, sockets, store } = setup("secret", () => response);
    const own = msg(1, "user", "A sent message returned by history before its receipt");
    daemon.history.push(own);
    if (alreadyAnswered) daemon.history.push(msg(2, "assistant", "Already in recorded history"));
    store.start();
    store.send(own.text);
    sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0, busy: false });
    await flush();
    expect(store.messages()).toEqual(daemon.history);
    accept({ status: 202, text: async () => JSON.stringify({ message: own }) });
    await flush();
    expect(store.pending()).toEqual([]);
    expect(store.replying()).toBe(!alreadyAnswered);
    expect(daemon.posted).toEqual([own.text]);
    expect(sockets.last().sent).toEqual([]);
    store.stop();
  }
});

test("a dropped socket reconnects with backoff and catches up after the gap", async () => {
  const { daemon, clock, sockets, store } = setup();
  daemon.history.push(msg(1, "user", "hi"), msg(2, "assistant", "hello"));
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 2 });
  await flush();
  expect(store.messages().map((m) => m.id)).toEqual([1, 2]);

  // The connection drops; while it is away the daemon records four messages.
  sockets.last().handlers.onClose();
  expect(store.connection()).toBe("reconnecting");
  for (let i = 3; i <= 6; i++) daemon.history.push(msg(i, i % 2 ? "user" : "assistant", `m${i}`));
  expect(sockets.opened).toHaveLength(1);
  clock.advance(499);
  expect(sockets.opened).toHaveLength(1);
  clock.advance(1);
  expect(sockets.opened).toHaveLength(2);
  // The second attempt fails too: the next wait doubles.
  sockets.last().handlers.onClose();
  clock.advance(999);
  expect(sockets.opened).toHaveLength(2);
  clock.advance(1);
  expect(sockets.opened).toHaveLength(3);

  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 6 });
  await flush();
  expect(store.connection()).toBe("open");
  expect(store.messages().map((m) => m.id)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(daemon.requests.filter((r) => r.includes("after="))[0]).toBe("GET /api/v1/messages?after=2&limit=500");
  // After a success the backoff starts over.
  sockets.last().handlers.onClose();
  clock.advance(500);
  expect(sockets.opened).toHaveLength(4);
});

test("a message pushed twice is shown once", async () => {
  const { sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  sockets.emit({ type: "assistant_message", id: 1, at: at(1), text: "早上好" });
  sockets.emit({ type: "assistant_message", id: 1, at: at(1), text: "早上好" });
  sockets.emit({ type: "error", id: 2, at: at(2), message: "model stopped" });
  sockets.emit({ type: "error", id: 2, at: at(2), message: "model stopped" });
  expect(store.messages().map((m) => [m.id, m.role, m.text])).toEqual([
    [1, "assistant", "早上好"],
    [2, "error", "model stopped"],
  ]);
});

test("streaming pieces build the reply until the final message replaces them", async () => {
  const { sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  sockets.emit({ type: "assistant_delta", text: "好的，" });
  sockets.emit({ type: "assistant_delta", text: "**先说结论**" });
  expect(store.streaming()).toBe("好的，**先说结论**");
  expect(store.replying()).toBe(true);
  sockets.emit({ type: "assistant_message", id: 1, at: at(1), text: "好的，**先说结论**：可以。" });
  expect(store.streaming()).toBe(null);
  expect(store.messages().map((m) => m.text)).toEqual(["好的，**先说结论**：可以。"]);
  expect(store.replying()).toBe(false);
});

test("a sent message shows at once and is settled by its echo", async () => {
  const { sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  expect(store.send("  订机票  ")).toBe(true);
  expect(store.send("   ")).toBe(false);
  expect(store.pending().map((p) => p.text)).toEqual(["订机票"]);
  expect(JSON.parse(sockets.last().sent[0] ?? "{}")).toMatchObject({ type: "user_message", text: "订机票" });
  sockets.emit({ type: "user_message", id: 1, at: at(1), text: "订机票" });
  expect(store.pending()).toEqual([]);
  expect(store.messages().map((m) => m.text)).toEqual(["订机票"]);
});

test("while disconnected, a message goes over HTTP", async () => {
  const { daemon, sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  sockets.last().handlers.onClose();
  store.send("还在吗");
  await flush();
  expect(daemon.posted).toEqual(["还在吗"]);
  expect(store.pending()).toEqual([]);
  expect(store.messages().map((m) => m.text)).toEqual(["还在吗"]);
});

test("an identical message from another client cannot settle an HTTP draft or its late failure", async () => {
  let loseResponse = () => {};
  const held = new Promise<void>((resolve) => (loseResponse = resolve));
  const { daemon, clock, sockets, store } = setup("secret", async () => {
    await held;
    throw new Error("connection reset");
  });
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  sockets.last().handlers.onClose();
  store.send("A draft from this client");
  clock.advance(500);
  daemon.history.push(msg(1, "user", "A draft from this client"));
  daemon.history.push(msg(2, "assistant", "An answer from another conversation turn"));
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 2 });
  await flush();
  expect(store.pending().map((p) => p.text)).toEqual(["A draft from this client"]);
  loseResponse();
  await flush();
  expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([["A draft from this client", "unconfirmed"]]);
  expect(store.replying()).toBe(false);
  expect(daemon.posted).toEqual(["A draft from this client"]);
});

test("a refused HTTP send remains available and is labelled not sent", async () => {
  const { daemon, sockets, store } = setup("secret", async () => ({
    status: 400,
    text: async () => JSON.stringify({ error: "could not accept the message" }),
  }));
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  sockets.last().handlers.onClose();
  store.send("Retain the refused text");
  await flush();
  expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([["Retain the refused text", "not_sent"]]);
  expect(store.replying()).toBe(false);
  expect(daemon.posted).toEqual(["Retain the refused text"]);
});

test("task events update the list, and a waiting task loads its question", async () => {
  const { daemon, sockets, store } = setup();
  const task: TaskView = { id: "t1", status: "running", brief: "订酒店：难波", tokens: 0, createdAt: at(3), updatedAt: at(3), waiting: false };
  daemon.tasks.push(task);
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  expect(store.tasks().map((t) => t.id)).toEqual(["t1"]);
  sockets.emit({ type: "task", task: { ...task, waiting: true, tokens: 15 } });
  await flush();
  expect(store.waitingTasks().map((t) => t.id)).toEqual(["t1"]);
  expect(store.details().t1?.questions[0]?.text).toBe("要订带早餐的房间吗？");
  sockets.emit({ type: "task", task: { ...task, id: "t2", brief: "整理" } });
  sockets.emit({ type: "task", task: { ...task, status: "done", waiting: false, finishedAt: at(9) } });
  await flush();
  expect(store.tasks().map((t) => [t.id, t.status])).toEqual([
    ["t1", "done"],
    ["t2", "running"],
  ]);
  expect(store.waitingTasks()).toEqual([]);
});

test("task lists keep same-timestamp live updates, but later clean lists replace them", async () => {
  const daemon = fakeDaemon();
  const sockets = fakeSockets();
  const clock = fakeClock();
  const asked: TaskView = {
    id: "t1", status: "running", brief: "Review", tokens: 0, createdAt: at(3), updatedAt: at(5), waiting: true, pendingQuestionId: "q1",
  };
  // A timeout removes the live question but doesn't write the task ledger.
  const timedOut: TaskView = { ...asked, waiting: false, pendingQuestionId: null };
  const liveOnly: TaskView = { ...timedOut, id: "t2" };
  const stillListed: TaskView = { ...timedOut, id: "t3" };
  const lists: Array<(tasks: TaskView[]) => void> = [];
  const response = (body: unknown) => ({ status: 200, text: async () => JSON.stringify(body) });
  const fetch: HttpFetch = (url, request) => {
    const path = new URL(url).pathname;
    if (request.method === "GET" && path === "/api/v1/tasks")
      return new Promise((resolve) => lists.push((tasks) => resolve(response({ tasks }))));
    if (request.method === "GET" && path.endsWith("/t1/messages"))
      return Promise.resolve(response({ task: asked, live: true, entries: [], hasMore: false }));
    return daemon.fetchImpl(url, request);
  };
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, fetch),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
    backoffMs: { first: 500, max: 4000 },
  });
  const ready = () => sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  const reconnect = () => {
    sockets.last().handlers.onClose();
    clock.advance(500);
    ready();
  };

  store.start();
  ready();
  expect(lists).toHaveLength(1);
  sockets.emit({ type: "task", task: asked });
  const conversation = store.openTask("t1");
  await flush();
  expect(conversation.task()?.pendingQuestionId).toBe("q1");
  sockets.emit({ type: "task", task: timedOut });
  sockets.emit({ type: "task", task: liveOnly });
  lists[0]!([asked, stillListed]);
  await flush();
  expect(store.tasks().map((task) => [task.id, task.pendingQuestionId])).toEqual([["t1", null], ["t3", null], ["t2", null]]);
  expect(conversation.task()?.pendingQuestionId).toBe(null);
  expect(store.waitingTasks()).toEqual([]);

  reconnect();
  reconnect();
  expect(lists).toHaveLength(3);
  lists[2]!([stillListed]); // No live events overlap this list; it may omit old rows.
  await flush();
  lists[1]!([asked, liveOnly]); // A superseded in-flight list arrives even later.
  await flush();
  expect(store.tasks()).toEqual([stillListed]);
  conversation.close();
  store.stop();
});

const detailStarted: TaskView = { id: "t1", status: "running", brief: "Review notes", tokens: 0, createdAt: at(1), updatedAt: at(2), waiting: false };
const detailFinished: TaskView = { ...detailStarted, status: "done", updatedAt: at(3), finishedAt: at(3) };
const detailSummary = "Synthetic task result";
function heldTaskDetails(taskList: TaskView[], readList?: () => ReturnType<HttpFetch>) {
  const daemon = fakeDaemon();
  const sockets = fakeSockets();
  const clock = fakeClock();
  const requests: Array<{ id: string; answer(task: object, status?: number): void }> = [];
  const json = (body: unknown, status = 200) => ({ status, text: async () => JSON.stringify(body) });
  const fetch: HttpFetch = (url, request) => {
    const path = new URL(url).pathname;
    if (path === "/api/v1/tasks" && request.method === "GET") return readList?.() ?? Promise.resolve(json({ tasks: taskList }));
    const task = path.match(/^\/api\/v1\/tasks\/(t\d+)$/);
    if (task && request.method === "GET") {
      return new Promise((resolve) => requests.push({ id: task[1]!, answer: (body, status = 200) => resolve(json(status === 200 ? { task: body } : body, status)) }));
    }
    return daemon.fetchImpl(url, request);
  };
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, fetch),
    openSocket: sockets.open, scheduler: clock.scheduler,
  });
  const ready = () => sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  store.start();
  ready();
  return { store, sockets, clock, requests, ready };
}

test("task details: first expansion follows live changes and older HTTP cannot erase the newer result", async () => {
  const unseen: TaskView = { ...detailStarted, id: "t2" };
  const { store, sockets, requests } = heldTaskDetails([detailStarted, unseen]);
  await flush();
  expect(requests).toHaveLength(0); // An ordinary running task should not prefetch.
  const first = store.loadTask("t1");
  sockets.emit({ type: "task", task: detailFinished });
  expect(requests.map((request) => request.id)).toEqual(["t1", "t1"]);
  requests[1]!.answer({ ...detailFinished, summary: detailSummary, questions: [] });
  await flush();
  expect(store.details().t1?.summary).toBe(detailSummary);
  requests[0]!.answer({ ...detailStarted, questions: [] });
  await first;
  expect(store.details().t1?.summary).toBe(detailSummary);
  expect(store.details().t1?.status).toBe("done");

  sockets.emit({ type: "task", task: unseen });
  expect(requests).toHaveLength(2);
  const awaiting = { ...unseen, waiting: true };
  sockets.emit({ type: "task", task: awaiting });
  expect(requests.map((request) => request.id)).toEqual(["t1", "t1", "t2"]);
  requests[2]!.answer({ ...awaiting, questions: [{ id: "q1", text: "Need a decision?", askedAt: at(3) }] });
  await flush();
  expect(store.details().t2?.questions[0]?.text).toBe("Need a decision?");
  store.stop();
});

test("task details: reconnect refreshes changed cached results and retires pre-ready results or errors", async () => {
  const other = { ...detailStarted, id: "t2" };
  const taskList = [detailStarted, other];
  const { store, sockets, clock, requests, ready } = heldTaskDetails(taskList);
  await flush();
  const cached = store.loadTask("t1");
  requests[0]!.answer({ ...detailStarted, questions: [] });
  await cached;
  const obsolete = store.loadTask("t2"); // First task expansion still in flight when reconnected.
  sockets.last().handlers.onClose();
  clock.advance(500);
  taskList[0] = detailFinished; // Finished on a different client without a live event to this one.
  ready();
  await flush();
  expect(requests.map((request) => request.id)).toEqual(["t1", "t2", "t2", "t1"]);
  requests[1]!.answer({ error: "Rejected on the old connection" }, 401);
  await obsolete;
  expect(store.connection()).toBe("open");
  expect(store.lastError()).toBe(null);
  requests[2]!.answer({ ...other, questions: [] });
  requests[3]!.answer({ ...detailFinished, summary: detailSummary, questions: [] });
  await flush();
  expect(store.details().t1?.summary).toBe(detailSummary);
  expect(store.details().t2?.status).toBe("running");

  const beforeStop = store.loadTask("t1");
  store.stop();
  store.start();
  ready();
  await flush();
  expect(requests).toHaveLength(5); // Same cached task metadata; don't eagerly reread it.
  requests[4]!.answer({ ...detailStarted, questions: [] });
  await beforeStop;
  expect(store.details().t1?.summary).toBe(detailSummary);
  store.stop();
});

for (const overlapping of [false, true]) {
  test(overlapping
    ? "task details: overlapping ready preserves a first expand even if an older list fails"
    : "task details: ready reissues a first expand even when the list fails with 503", async () => {
    const reads: Array<(status: number, tasks?: TaskView[]) => void> = [];
    const x = heldTaskDetails([detailStarted], () => new Promise((resolve) => {
      reads.push((status, tasks = [detailStarted]) => resolve({
        status,
        text: async () => JSON.stringify(status === 200 ? { tasks } : { error: "Temporary list failure" }),
      }));
    }));
    reads[0]!(200);
    await flush();
    const obsolete = x.store.loadTask("t1");
    const reconnect = () => {
      x.sockets.last().handlers.onClose();
      x.clock.advance(500);
      x.ready();
    };
    reconnect();
    if (overlapping) {
      // Another ready arrives while both the replacement detail and former list are held.
      reconnect();
      // The newer list confirms the same nonwaiting view the explicit fetch
      // already knows about, so it must not supersede that fetch.
      reads[2]!(200);
    }
    reads[1]!(503);
    await flush();
    const expected = overlapping ? ["t1", "t1", "t1"] : ["t1", "t1"];
    expect(x.requests.map((request) => request.id)).toEqual(expected);

    x.requests[0]!.answer({ error: "Old detail authorization error" }, 401);
    if (overlapping) x.requests[1]!.answer({ error: "Obsolete reconnect detail authorization error" }, 401);
    await obsolete;
    x.requests[expected.length - 1]!.answer({ ...detailFinished, summary: detailSummary, questions: [] });
    await flush();
    expect(x.store.connection()).toBe("open");
    expect(x.store.details().t1?.summary).toBe(detailSummary);
    expect(x.requests).toHaveLength(expected.length);
    x.store.stop();
  });
}

for (const waiting of [true, false]) {
  test(waiting
    ? "task details: the list can reveal a question before an older first expansion returns"
    : "task details: a newer nonwaiting cached result supersedes an older in-flight detail", async () => {
    const taskList = [detailStarted];
    const x = heldTaskDetails(taskList);
    await flush();
    if (!waiting) {
      const prime = x.store.loadTask("t1");
      x.requests[0]!.answer({ ...detailStarted, questions: [] });
      await prime;
    }
    const original = x.store.loadTask("t1");
    const oldIndex = waiting ? 0 : 1;
    expect(x.requests).toHaveLength(oldIndex + 1);
    // No WS task event was received. A question can share the prior ledger timestamp,
    // while a completed task supplies a later timestamp and no longer waits.
    const live = waiting ? { ...detailStarted, waiting: true } : detailFinished;
    const next = waiting
      ? { ...live, questions: [{ id: "q2", text: "Do you want breakfast?", askedAt: at(2) }] }
      : { ...live, questions: [], summary: detailSummary };
    taskList[0] = live;
    await x.store.refreshTasks();
    expect(x.requests).toHaveLength(oldIndex + 2);
    if (!waiting) {
      await x.store.refreshTasks();
      expect(x.requests).toHaveLength(oldIndex + 2); // Same nonwaiting state, already being read.
      taskList[0] = detailStarted; // An older bulk snapshot cannot invalidate the newer detail request.
      await x.store.refreshTasks();
      expect(x.requests).toHaveLength(oldIndex + 2);
    }
    x.requests[oldIndex + 1]!.answer(next);
    await flush();
    x.requests[oldIndex]!.answer({ ...detailStarted, questions: [] });
    await original;
    expect(x.store.details().t1).toEqual(next);
    x.store.stop();
  });
}

test("task details: identical waiting list metadata can hide a different question", async () => {
  const waiting = { ...detailStarted, waiting: true };
  const x = heldTaskDetails([waiting]);
  await flush();
  expect(x.requests).toHaveLength(1);
  const oldQuestion = { id: "q1", text: "Do you want breakfast?", askedAt: at(2) };
  const old = { ...waiting, questions: [oldQuestion] };
  x.requests[0]!.answer(old);
  await flush();
  expect(x.store.details().t1?.questions[0]?.id).toBe("q1");

  const stale = x.store.loadTask("t1");
  // The requester answered q1 and the task asked q2, without changing any field
  // included in this millisecond's task list. No task event reached this client.
  const current = { ...waiting, questions: [
    { ...oldQuestion, answer: "No", answeredAt: at(2) },
    { id: "q2", text: "Would you like a quiet room?", askedAt: at(2) },
  ] };
  await x.store.refreshTasks();
  expect(x.requests).toHaveLength(3);
  x.requests[2]!.answer(current);
  await flush();
  x.requests[1]!.answer(old);
  await stale;
  expect(x.store.details().t1).toEqual(current);
  expect(x.store.details().t1?.questions.filter((q) => !q.answer).map((q) => q.id)).toEqual(["q2"]);
  x.store.stop();
});

test("a rejected token stops reconnecting", async () => {
  const { clock, sockets, store } = setup("wrong");
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 3 });
  await flush();
  expect(store.connection()).toBe("unauthorized");
  sockets.last().handlers.onClose();
  clock.advance(60_000);
  expect(sockets.opened).toHaveLength(1);
});

test("memory search waits for typing to pause and keeps the latest answer", async () => {
  const { daemon, clock, sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  store.search("护");
  store.search("护照");
  expect(store.searching()).toBe(true);
  clock.advance(300);
  await flush();
  expect(daemon.requests.filter((r) => r.includes("/memory/search"))).toEqual(["GET /api/v1/memory/search?q=%E6%8A%A4%E7%85%A7&limit=12"]);
  // The daemon decides what belongs to the conversation; the app shows what it returns.
  expect(store.searchResults()?.map((h) => h.text)).toEqual(["hit 护照", "You are a background session.", "summary"]);
  expect(store.searching()).toBe(false);
  store.search("");
  expect(store.searchResults()).toBe(null);
});

test("memory search keeps failures separate from a real empty result and retries only on request", async () => {
  const clock = fakeClock();
  const sockets = fakeSockets();
  const queries: string[] = [];
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, async (url) => {
      const query = new URL(url).searchParams.get("q");
      if (query) queries.push(query);
      if (queries.length === 1) throw new Error("private endpoint diagnostic");
      return { status: 200, text: async () => JSON.stringify({ results: [] }) };
    }),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
    searchDebounceMs: 300,
  });
  store.search("  passport ");
  clock.advance(300);
  await flush();
  expect(store.searching()).toBe(false);
  expect(store.searchFailed()).toBe(true);
  expect(store.searchResults()).toBe(null);
  expect(store.lastError()).toBe(null);
  expect(store.searchQuery()).toBe("  passport ");
  clock.advance(60_000);
  expect(queries).toEqual(["passport"]);

  store.retrySearch();
  expect(store.searching()).toBe(true);
  expect(store.searchFailed()).toBe(false);
  await flush();
  expect(queries).toEqual(["passport", "passport"]);
  expect(store.searching()).toBe(false);
  expect(store.searchFailed()).toBe(false);
  expect(store.searchResults()).toEqual([]);
  store.retrySearch();
  expect(queries).toEqual(["passport", "passport"]);
});

test("malformed successful HTTP replies are search failures, not empty or renderable results", async () => {
  const clock = fakeClock();
  const sockets = fakeSockets();
  const replies: unknown[] = [null, { error: "fixture diagnostic" }, { results: null }, { results: "not a list" }, { results: [null] },
    { results: [{ kind: "summary", text: "partial", title: "Fixture", session: "s1", from: 2, to: 1, at: at(5) }] }, { results: [] }];
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, async () => ({
      status: 200,
      text: async () => JSON.stringify(replies.shift()),
    })),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
    searchDebounceMs: 300,
  });
  store.search("passport");
  clock.advance(300);
  for (let i = 0; i < 6; i++) {
    await flush();
    expect(store.searchFailed()).toBe(true);
    expect(store.searchResults()).toBeNull();
    expect(store.lastError()).toBeNull();
    store.retrySearch();
  }
  await flush();
  expect(store.searchFailed()).toBe(false);
  expect(store.searchResults()).toEqual([]);
});

test("an older memory search cannot end a newer debounce or reject its connection", async () => {
  const daemon = fakeDaemon();
  const clock = fakeClock();
  const sockets = fakeSockets();
  type Response = Awaited<ReturnType<HttpFetch>>;
  let settleOld = (_value: Response) => {};
  let settleAfterClear = (_value: Response) => {};
  const old = new Promise<Response>((resolve) => { settleOld = resolve; });
  const afterClear = new Promise<Response>((resolve) => { settleAfterClear = resolve; });
  function refused(): Response {
    return { status: 401, text: async () => JSON.stringify({ error: "stale private authorization diagnostic" }) };
  }
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, (url, request) => {
      const query = new URL(url).searchParams.get("q");
      if (query === "old") return old;
      if (query === "clear") return afterClear;
      return daemon.fetchImpl(url, request);
    }),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
    searchDebounceMs: 300,
  });
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  store.search("old");
  clock.advance(300);
  store.search("new");
  settleOld(refused());
  await flush();
  expect(store.searching()).toBe(true);
  expect(store.searchFailed()).toBe(false);
  expect(store.searchResults()).toBe(null);
  expect(store.connection()).toBe("open");

  clock.advance(300);
  await flush();
  expect(store.searchResults()?.[0]?.text).toBe("hit new");
  expect(store.searching()).toBe(false);
  store.search("clear");
  clock.advance(300);
  store.search("");
  settleAfterClear(refused());
  await flush();
  expect(store.searching()).toBe(false);
  expect(store.searchFailed()).toBe(false);
  expect(store.searchResults()).toBe(null);
  expect(store.connection()).toBe("open");
});

test("a refused new conversation gives the daemon's code to the screen", async () => {
  const { sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  expect(await store.newSession()).toEqual({ ok: false, code: "turn_in_progress", message: "The assistant is in the middle of a reply." });
});

test("Activity refetches the daemon's next trigger times after the earliest expiry, only while visible and connected", async () => {
  const { daemon, clock, sockets, store } = setup();
  const first = "2026-12-12T10:01:00.000Z";
  const second = "2026-12-12T10:02:00.000Z";
  const following = "2026-12-12T11:00:00.000Z";
  const trigger = (name: string, nextRunAt: string): TriggerView => ({
    name, kind: "cron", schedule: "0 9 * * *", brief: "Check.", nextRunAt, fired: 0, dropped: 0,
  });
  daemon.triggers.push(trigger("later", second), trigger("earlier", first));
  const gets = () => daemon.requests.filter((request) => request === "GET /api/v1/triggers").length;
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  const unwatch = store.watchTriggerTimes();

  // The daemon chooses the later instant. A client-side cron would disagree.
  daemon.triggers[1] = trigger("earlier", following);
  clock.advance(60_000);
  expect(gets()).toBe(1);
  clock.advance(1);
  await flush();
  expect(gets()).toBe(2);
  expect(store.triggers().map((t) => t.nextRunAt)).toEqual([second, following]);

  sockets.last().handlers.onClose();
  clock.advance(60_000);
  await flush();
  expect(gets()).toBe(2);
  daemon.triggers[0] = trigger("later", "2026-12-12T10:03:00.000Z");
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  expect(gets()).toBe(3);
  unwatch();
  clock.advance(60_000);
  await flush();
  expect(gets()).toBe(3);
  store.stop();
});

test("live schedule invalidation replaces stale lists and keeps the authoritative next-run timer", async () => {
  const daemon = fakeDaemon();
  const clock = fakeClock();
  const sockets = fakeSockets();
  const schedule: TriggerView = {
    name: "morning", kind: "cron", schedule: "0 9 * * *", brief: "Read sample notes.", fired: 0, dropped: 0,
    nextRunAt: "2026-12-12T10:01:00.000Z",
  };
  const later = "2026-12-12T11:00:00.000Z";
  const replacement = { ...schedule, name: "new-from-another-device", nextRunAt: later };
  const lists: Array<(triggers: TriggerView[]) => void> = [];
  let finishDelete: (() => void) | undefined;
  const fetch: HttpFetch = (url, request) => {
    const path = new URL(url).pathname;
    if (request.method === "GET" && path === "/api/v1/triggers")
      return new Promise((resolve) => lists.push((triggers) => resolve({ status: 200, text: async () => JSON.stringify({ triggers }) })));
    if (request.method === "DELETE" && path === "/api/v1/triggers/morning")
      return new Promise((resolve) => { finishDelete = () => resolve({ status: 200, text: async () => '{"removed":true}' }); });
    return daemon.fetchImpl(url, request);
  };
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, fetch),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
  });
  const changed = () => sockets.emit({ type: "triggers_changed" });
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  const unwatch = store.watchTriggerTimes();
  expect(lists).toHaveLength(1);
  changed();
  expect(lists).toHaveLength(2);
  lists[1]!([schedule]);
  await flush();
  lists[0]!([]);
  await flush();
  expect(store.triggers()).toEqual([schedule]);
  expect(clock.timers.map((timer) => timer.at)).toEqual([Date.parse(schedule.nextRunAt!) + 1]);

  clock.advance(60_001);
  expect(lists).toHaveLength(3);
  lists[2]!([{ ...schedule, nextRunAt: later }]);
  await flush();

  const deleted = store.deleteTrigger("morning");
  changed();
  expect(lists).toHaveLength(4);
  finishDelete!();
  await flush();
  expect(lists).toHaveLength(5);
  lists[4]!([replacement]);
  await deleted;
  lists[3]!([{ ...schedule, nextRunAt: later }]);
  await flush();
  expect(store.triggers()).toEqual([replacement]);
  expect(clock.timers.map((timer) => timer.at)).toEqual([Date.parse(later) + 1]);

  changed();
  lists[5]!([]);
  await flush();
  expect(store.triggers()).toEqual([]);
  expect(clock.timers).toHaveLength(0);
  expect(sockets.last().sent).toEqual([]);
  unwatch();
  store.stop();
});

test("a removed schedule timer cannot supersede an authoritative delete refresh", async () => {
  const daemon = fakeDaemon();
  const clock = fakeClock();
  const sockets = fakeSockets();
  const removed: TriggerView = {
    name: "removed", kind: "cron", schedule: "* * * * *", brief: "Synthetic check.", fired: 0, dropped: 0,
    nextRunAt: "2026-12-12T10:00:01.000Z",
  };
  const replacement = { ...removed, name: "replacement", nextRunAt: "2026-12-12T11:00:00.000Z" };
  const lists: Array<(triggers?: TriggerView[]) => void> = [];
  const fetch: HttpFetch = (url, request) => {
    if (request.method === "GET" && new URL(url).pathname === "/api/v1/triggers")
      return new Promise((resolve) => lists.push((triggers) => resolve({
        status: triggers ? 200 : 503, text: async () => JSON.stringify(triggers ? { triggers } : {}),
      })));
    if (request.method === "DELETE" && new URL(url).pathname === "/api/v1/triggers/removed")
      return Promise.resolve({ status: 200, text: async () => '{"removed":true}' });
    return daemon.fetchImpl(url, request);
  };
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, fetch),
    openSocket: sockets.open,
    scheduler: clock.scheduler,
  });
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  lists[0]!([removed]);
  await flush();
  const unwatch = store.watchTriggerTimes();
  expect(clock.timers).toHaveLength(1);

  const deleting = store.deleteTrigger("removed");
  await flush();
  expect(lists).toHaveLength(2);
  clock.advance(1001);
  const unwatchOther = store.watchTriggerTimes();
  const redundant = lists[2];
  if (redundant) {
    redundant();
    await flush();
  }
  lists[1]!([replacement]);
  await deleting;
  expect(store.triggers()).toEqual([replacement]);
  expect(lists).toHaveLength(2);
  expect(clock.timers.map((timer) => timer.at)).toEqual([Date.parse(replacement.nextRunAt!) + 1]);

  sockets.emit({ type: "triggers_changed" });
  lists[2]!();
  await flush();
  expect(store.triggers()).toEqual([replacement]);
  expect(clock.timers.map((timer) => timer.at)).toEqual([Date.parse(replacement.nextRunAt!) + 1]);
  unwatchOther();
  unwatch();
  store.stop();
});

test("elapsed trigger times backed by a slow daemon are retried without a busy loop", async () => {
  const { daemon, clock, sockets, store } = setup();
  daemon.triggers.push({
    name: "stale", kind: "cron", schedule: "0 9 * * *", brief: "Check.",
    nextRunAt: "2026-12-12T09:59:59Z", fired: 0, dropped: 0,
  });
  const gets = () => daemon.requests.filter((request) => request === "GET /api/v1/triggers").length;
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  const unwatch = store.watchTriggerTimes();
  clock.advance(29_999);
  expect(gets()).toBe(1);
  clock.advance(1);
  await flush();
  expect(gets()).toBe(2);
  expect(clock.timers).toHaveLength(1);

  // A daemon without nextRunAt needs no polling.
  daemon.triggers[0] = { name: "legacy", kind: "cron", schedule: "0 9 * * *", brief: "Check.", fired: 0, dropped: 0 };
  clock.advance(30_000);
  await flush();
  expect(gets()).toBe(3);
  expect(clock.timers).toHaveLength(0);
  unwatch();
  store.stop();
});

test("a successful HTTP status without a valid receipt timestamp leaves the draft unconfirmed", async () => {
  for (const timestamp of [undefined, "not a date", 1780000000]) {
    const text = "A retained draft with no usable server receipt";
    const { daemon, sockets, store } = setup("secret", async () => ({
      status: 202,
      text: async () => JSON.stringify({ message: { ...msg(1, "user", text), at: timestamp } }),
    }));
    store.start();
    sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
    await flush();
    sockets.last().handlers.onClose();
    store.send(text);
    await flush();
    expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([[text, "unconfirmed"]]);
    expect(store.messages()).toEqual([]);
    expect(daemon.posted).toEqual([text]);
  }
});

test("a message rejected by the daemon size limit stays available and is explicitly not sent", async () => {
  const text = "A retained draft rejected before the daemon recorded it";
  const { daemon, sockets, store } = setup("secret", async () => ({
    status: 413,
    text: async () => JSON.stringify({ error: "the request is too large" }),
  }));
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  sockets.last().handlers.onClose();
  store.send(text);
  await flush();
  expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([[text, "not_sent"]]);
  expect(store.messages()).toEqual([]);
  expect(daemon.posted).toEqual([text]);
});

test("a restarted store uses HTTP until the replacement socket is ready", async () => {
  const { daemon, sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  store.stop();
  store.start();
  // The intentional close does not deliver a close event, and the new socket hasn't sent ready.
  const text = "Chat started before the new socket is ready";
  expect(store.send(text)).toBe(true);
  await flush();
  expect(sockets.last().sent).toEqual([]);
  expect(daemon.posted).toEqual([text]);
  expect(store.pending()).toEqual([]);
});

test("a lost socket send remains recoverable through reconnect with matching peer history", async () => {
  const text = "The peer coincidentally wrote identical text";
  const { daemon, clock, sockets, store } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  expect(store.send(text)).toBe(true);
  expect(store.replying()).toBe(true);
  sockets.last().handlers.onClose();
  expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([[text, "unconfirmed"]]);
  expect(store.replying()).toBe(false);
  daemon.history.push(msg(1, "user", text), msg(2, "assistant", "The peer got a reply."));
  clock.advance(500);
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 2 });
  await flush();
  expect(store.messages().map((m) => m.text)).toEqual([text, "The peer got a reply."]);
  expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([[text, "unconfirmed"]]);
  expect(sockets.opened.map((s) => s.sent.length)).toEqual([1, 0]);
  expect(daemon.posted).toEqual([]);
  expect(store.takeDraft(store.pending()[0]?.key ?? "")).toBe(text);
});

test("a socket closing does not change an in-flight HTTP submission", async () => {
  let release = () => {};
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  const { sockets, store } = setup("secret", async () => {
    await waiting;
    return { status: 202, text: async () => JSON.stringify({ message: msg(1, "user", "First, via HTTP") }) };
  });
  store.start();
  store.send("First, via HTTP");
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  store.send("Second, via socket");
  sockets.last().handlers.onClose();
  expect(store.pending().map((p) => p.delivery)).toEqual(["http", "unconfirmed"]);
  release();
  await flush();
  expect(store.messages().map((m) => m.text)).toEqual(["First, via HTTP"]);
  expect(store.pending().map((p) => p.delivery)).toEqual(["unconfirmed"]);
});

test("a synchronous socket write error retains a draft without retrying or throwing", async () => {
  const daemon = fakeDaemon();
  const sockets = fakeSockets();
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, daemon.fetchImpl),
    openSocket(handlers) {
      return { ...sockets.open(handlers), send() { throw new Error("socket write interrupted"); } };
    },
    scheduler: fakeClock().scheduler,
  });
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  expect(store.send("Do not retry me")).toBe(true);
  expect(store.pending().map((p) => [p.text, p.delivery])).toEqual([["Do not retry me", "unconfirmed"]]);
  expect(store.replying()).toBe(false);
  expect(daemon.posted).toEqual([]);
});

test("an authorization closure keeps recoverable text only in the originating store", async () => {
  const daemon = fakeDaemon();
  const sockets = fakeSockets();
  let revoked = false;
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, async (url, request) => revoked
      ? { status: 401, text: async () => JSON.stringify({ error: "unauthorized" }) }
      : daemon.fetchImpl(url, request)),
    openSocket: sockets.open,
    scheduler: fakeClock().scheduler,
  });
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  store.send("Belongs to the original credentials");
  revoked = true;
  await store.refreshTasks();
  expect(store.connection()).toBe("unauthorized");
  expect(sockets.last().closed).toBe(true);
  expect(store.pending().map((p) => p.delivery)).toEqual(["unconfirmed"]);
  expect(store.replying()).toBe(false);
  store.stop();
  const replacement = setup().store;
  expect(replacement.pending()).toEqual([]);
  expect(replacement.composerDraft()).toBe("");
});

test("a cancelled native handshake cannot mark a reauthorized store's replacement socket ready", async () => {
  const daemon = fakeDaemon();
  const clock = fakeClock();
  const connection = { address: "http://127.0.0.1:4717", token: "secret" };
  type NativeSocket = Awaited<ReturnType<NonNullable<Parameters<typeof nativeSocketOpener>[1]>>>;
  const dials: Array<(value: NativeSocket) => void> = [];
  let revoked = false;
  const store = createStore({
    api: createApi(connection, async (url, request) => revoked
      ? { status: 401, text: async () => JSON.stringify({ error: "unauthorized" }) }
      : daemon.fetchImpl(url, request)),
    openSocket: nativeSocketOpener(connection, () => new Promise<NativeSocket>((resolve) => dials.push(resolve))),
    scheduler: clock.scheduler,
  });
  store.start();
  revoked = true;
  await store.refreshTasks();
  expect(store.connection()).toBe("unauthorized");
  revoked = false;
  store.stop();
  store.start();
  expect(dials).toHaveLength(2);
  let openedRead = 0;
  let cancelledClose = 0;
  dials[0]?.({
    async read() {
      return openedRead++ === 0 ? JSON.stringify({ type: "ready", sessionId: "stale", lastMessageId: 0 }) : null;
    },
    async write() { throw new Error("cancelled socket should not write"); },
    async close() { cancelledClose++; },
  });
  await flush();
  expect(openedRead).toBe(0);
  expect(cancelledClose).toBe(1);
  expect(store.connection()).toBe("connecting");
  expect(store.sessionId()).toBe(null);
  const text = "Send before replacement socket actually became ready";
  expect(store.send(text)).toBe(true);
  await flush();
  expect(daemon.posted).toEqual([text]);
  expect(store.pending()).toEqual([]);
  store.stop();
});

test("an explicitly closed native reader does not forward an already pending read", async () => {
  let finishRead = (_value: string | null) => {};
  const read = new Promise<string | null>((resolve) => { finishRead = resolve; });
  let readCount = 0;
  let closed = 0;
  let disconnects = 0;
  const received: string[] = [];
  const open = nativeSocketOpener({ address: "http://127.0.0.1:4717", token: "secret" }, async () => ({
    async read() { return readCount++ === 0 ? read : null; },
    async write() {},
    async close() { closed++; },
  }));
  const socket = open({ onMessage: (text) => received.push(text), onClose: () => { disconnects++; } });
  await flush();
  expect(readCount).toBe(1);
  socket.close();
  finishRead("stale notification");
  await flush();
  expect(closed).toBe(1);
  expect(received).toEqual([]);
  expect(disconnects).toBe(0);
});

test("a task opened again keeps being followed when the page it replaced closes late", async () => {
  const { store, sockets } = setup();
  store.start();
  sockets.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  const first = store.openTask("t1");
  const second = store.openTask("t1");
  await flush();
  const sentBefore = sockets.last().sent.length;
  first.close();
  first.close();
  expect(sockets.last().sent.slice(sentBefore)).toEqual([]);
  // The live events still reach the conversation on screen.
  sockets.emit({ type: "task_delta", taskId: "t1", text: "still here" });
  expect(second.streaming()).toBe("still here");
  second.close();
  second.close();
  expect(sockets.last().sent.slice(sentBefore).map((text) => JSON.parse(text))).toEqual([{ type: "unfollow_task", taskId: "t1" }]);
  store.stop();
});
