// An in-memory cutiepi daemon for the screen tests: it answers the HTTP API
// and plays the WebSocket, with a little scripted behaviour (an echo and a
// reply for every message). `calls` records what the app asked for.

import type { HttpFetch } from "../../data/api";
import type { OpenSocket, SocketHandlers } from "../../data/store";
import type { BrowserState, ConversationSummary, Message, TaskDetail, TriggerView } from "../../data/types";

export function iso(daysAgo: number, hour = 10, minute = 0, second = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, second, 0);
  return d.toISOString();
}

export function createFakeDaemon() {
  const calls: string[] = [];
  const history: Message[] = [
    { id: 1, at: iso(1, 9), role: "user", text: "下周带爸妈去大阪，帮我留意机票。" },
    { id: 2, at: iso(1, 9, 1), role: "assistant", text: "好，每天早上查一次上海到大阪的票价，比现在低才告诉你。" },
    { id: 3, at: iso(0, 9), role: "user", text: "帮我订酒店。" },
    { id: 4, at: iso(0, 9, 1), role: "assistant", text: "好，我交给后台去做了。" },
    { id: 5, at: iso(0, 9, 2), role: "assistant", text: "后台的任务想问你：要订带早餐的房间吗？" },
    { id: 6, at: iso(0, 9, 3), role: "error", text: "模型没有回应，稍后再试。" },
  ];
  const tasks: TaskDetail[] = [
    {
      id: "t1",
      status: "done",
      brief: "整理待办：把今天的待办整理成一张清单。",
      tokens: 30,
      createdAt: iso(1, 9, 0, 30),
      updatedAt: iso(1, 9, 3),
      finishedAt: iso(1, 9, 3),
      waiting: false,
      summary: "整理好了，一共 3 件事。",
      questions: [],
    },
    {
      id: "t2",
      status: "running",
      brief: "订酒店：在难波站附近找三晚的酒店。",
      tokens: 15,
      // Created while the reply that handed it off was being written; asked before that reply was relayed.
      createdAt: iso(0, 9, 0, 30),
      updatedAt: iso(0, 9, 1, 30),
      waiting: true,
      questions: [{ id: "q1", text: "要订带早餐的房间吗？", askedAt: iso(0, 9, 1, 30) }],
    },
    {
      id: "t3",
      status: "done",
      trigger: "osaka-flights",
      brief: "查机票：上海到大阪 12 月 20 日，记下最低价。",
      tokens: 12,
      createdAt: iso(0, 8, 0),
      updatedAt: iso(0, 8, 2),
      finishedAt: iso(0, 8, 2),
      waiting: false,
      summary: "最低 1460 元，比昨天低 120 元。",
      questions: [],
    },
  ];
  let triggers: TriggerView[] = [
    // Briefs as a model writes them: one titled, one not.
    {
      name: "osaka-flights",
      title: "大阪机票降价",
      kind: "cron",
      schedule: "0 8 * * *",
      brief: "每天早上查一次上海到大阪 12 月 20 日的机票价格，比现在低才告诉用户。",
      fired: 2,
      dropped: 0,
      lastFiredAt: iso(0, 8),
    },
    { name: "disk-space", kind: "cron", schedule: "0 9 * * 1", brief: "每周一早上看一下电脑磁盘还剩多少空间，不到 20 GB 就提醒用户清理。", fired: 0, dropped: 0 },
  ];
  const browser: BrowserState = { enabled: true, control: "nobody", viewLink: "http://127.0.0.1:6901/?token=view" };
  const conversations: ConversationSummary[] = [
    { session: "s0", title: "去大阪的行程", endedAt: iso(1, 20), messages: 4, points: [{ text: "12 月 20 日出发，24 日回", from: 1, to: 3 }] },
  ];
  let socket: SocketHandlers | null = null;
  /** Set to a refusal code to make POST /session/new answer 409 with it. */
  const state: { refuseNewSession?: string } = {};
  let nextId = history.length + 1;

  const push = (event: unknown) => socket?.onMessage(JSON.stringify(event));
  const view = (t: TaskDetail) => {
    const { summary: _s, questions: _q, ...rest } = t;
    return rest;
  };

  const fetchImpl: HttpFetch = async (url, request) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    calls.push(`${request.method} ${path}`);
    const json = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
    if (request.headers.authorization !== "Bearer secret") return json(401, { error: "bad token" });
    if (path === "/status") return json(200, { api: 1, version: "0.4.2", lastMessageId: history.length, browser: { enabled: true, liveView: true, control: browser.control } });
    if (path === "/messages" && request.method === "GET") {
      const after = Number(u.searchParams.get("after") ?? "0");
      const before = Number(u.searchParams.get("before") ?? "0");
      const list = history.filter((m) => m.id > after && (!before || m.id < before));
      return json(200, { messages: list, hasMore: false });
    }
    if (path === "/tasks") return json(200, { tasks: tasks.map(view) });
    const task = path.match(/^\/tasks\/(\w+)(\/cancel)?$/);
    if (task) {
      const t = tasks.find((x) => x.id === task[1]);
      if (!t) return json(404, { error: "no such task" });
      if (task[2]) {
        t.status = "failed";
        t.waiting = false;
        t.failure = "cancelled by the user";
        t.finishedAt = new Date().toISOString();
        setTimeout(() => push({ type: "task", task: view(t) }), 0);
        return json(200, { cancelled: true });
      }
      return json(200, { task: t });
    }
    if (path === "/triggers") return json(200, { triggers });
    const trig = path.match(/^\/triggers\/([\w-]+)(\/fire)?$/);
    if (trig) {
      if (request.method === "DELETE") {
        triggers = triggers.filter((t) => t.name !== trig[1]);
        return json(200, { removed: true });
      }
      return json(200, { outcome: "started" });
    }
    if (path === "/browser") return json(200, browser);
    if (path === "/browser/takeover" || path === "/browser/handback") {
      browser.control = path.endsWith("takeover") ? "user" : "assistant";
      setTimeout(() => push({ type: "browser", control: browser.control, task: browser.task }), 0);
      return json(200, { browser });
    }
    if (path === "/notes") return json(200, { version: 7, text: "住在上海。吃素，不吃肉和鱼。" });
    if (path === "/memory/conversations") return json(200, { conversations });
    if (path === "/memory/search") {
      return json(200, {
        results: [{ kind: "summary", text: "护照 2027 年 3 月到期", title: "护照和体检", session: "s0", from: 1, to: 2, at: iso(2, 20) }],
      });
    }
    if (path === "/memory/messages") {
      return json(200, { session: "s0", messages: [{ n: 1, role: "user", text: "我护照明年 3 月就到期了。", at: iso(2, 19) }] });
    }
    if (path === "/session/new") {
      if (state.refuseNewSession) return json(409, { started: false, code: state.refuseNewSession, reason: "A task is still running." });
      return json(200, { started: true, previous: "护照和体检" });
    }
    return json(404, { error: `no route ${path}` });
  };

  const openSocket: OpenSocket = (handlers) => {
    socket = handlers;
    setTimeout(() => push({ type: "ready", sessionId: "s1", lastMessageId: history.length }), 0);
    return {
      send(text) {
        calls.push(`WS ${text}`);
        const event = JSON.parse(text) as { type: string; text?: string };
        if (event.type !== "user_message" || !event.text) return;
        const user: Message = { id: nextId++, at: new Date().toISOString(), role: "user", text: event.text };
        history.push(user);
        setTimeout(() => {
          push({ type: "user_message", id: user.id, at: user.at, text: user.text });
          push({ type: "assistant_delta", text: "收到：" });
        }, 10);
        setTimeout(() => {
          const reply: Message = { id: nextId++, at: new Date().toISOString(), role: "assistant", text: `收到：**${event.text}**` };
          history.push(reply);
          push({ type: "assistant_message", id: reply.id, at: reply.at, text: reply.text });
        }, 60);
      },
      close() {
        socket = null;
      },
    };
  };

  return {
    state,
    calls,
    history,
    tasks,
    browser,
    fetchImpl,
    openSocket,
    setBrowser(control: BrowserState["control"], task?: string) {
      browser.control = control;
      if (task) browser.task = task;
      push({ type: "browser", control, task });
    },
  };
}
