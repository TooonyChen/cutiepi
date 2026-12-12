// Where tasks show up in the conversation: after the reply of the turn they
// belong to, the same whether the history was loaded or arrived live.

import { expect, test } from "nsh/test";
import { type HttpFetch, createApi } from "../data/api";
import { type SocketHandlers, createStore } from "../data/store";
import { type ThreadEntry, arrangeThread } from "../data/thread";
import type { Message, TaskView } from "../data/types";

const at = (s: number) => `2026-12-12T09:00:${String(s).padStart(2, "0")}.000Z`;
const msg = (id: number, s: number, role: Message["role"], text: string): Message => ({ id, at: at(s), role, text });
const task = (id: string, created: number, updated: number, waiting: boolean, status: TaskView["status"] = "running"): TaskView => ({
  id,
  status,
  brief: `brief ${id}`,
  tokens: 0,
  createdAt: at(created),
  updatedAt: at(updated),
  waiting,
});
const read = (entries: ThreadEntry[]) =>
  entries.map((e) => (e.kind === "message" ? e.message.text : e.kind === "task" ? `line ${e.task.id}` : `card ${e.task.id}`));

// A 任务 turn: the task is created while the assistant is still answering.
const delegated = [msg(1, 1, "user", "任务"), msg(2, 4, "assistant", "好，我交给后台去做了")];
// A 提问 turn: then the task asks, and the assistant relays the question.
const asked = [...delegated, msg(3, 7, "assistant", "后台的任务想问你：要订带早餐的房间吗？")];

test("a task's status line follows the reply that handed it off", () => {
  expect(read(arrangeThread(delegated, [task("t1", 3, 3, false)], false))).toEqual(["任务", "好，我交给后台去做了", "line t1"]);
  // Done, it stays there.
  expect(read(arrangeThread(delegated, [task("t1", 3, 9, false, "done")], false))).toEqual(["任务", "好，我交给后台去做了", "line t1"]);
});

test("a question card follows the message that relayed the question", () => {
  const t = task("t1", 3, 6, true);
  expect(read(arrangeThread(asked, [t], false))).toEqual(["任务", "好，我交给后台去做了", "line t1", "后台的任务想问你：要订带早餐的房间吗？", "card t1"]);
});

test("an event with no reply after it yet stays at the end", () => {
  // The task was created and asked, but the assistant has not said anything since.
  expect(read(arrangeThread([msg(1, 1, "user", "任务")], [task("t1", 3, 6, true)], false))).toEqual(["任务", "line t1", "card t1"]);
  // Before the next thing the person said, if the assistant said nothing in between.
  const later = [msg(1, 1, "user", "任务"), msg(2, 9, "user", "还在吗")];
  expect(read(arrangeThread(later, [task("t1", 3, 3, false)], false))).toEqual(["任务", "line t1", "还在吗"]);
});

test("the order does not depend on the order tasks arrive in", () => {
  const tasks = [task("t2", 3, 6, true), task("t1", 3, 3, false), task("t10", 3, 3, false)];
  const forward = read(arrangeThread(asked, tasks, false));
  expect(read(arrangeThread(asked, [...tasks].reverse(), false))).toEqual(forward);
  expect(forward).toEqual(["任务", "好，我交给后台去做了", "line t1", "line t2", "line t10", "后台的任务想问你：要订带早餐的房间吗？", "card t2"]);
  // Tasks from before the loaded history wait for it.
  expect(read(arrangeThread(asked.slice(1), [task("t0", 0, 0, false)], true))).toEqual(["好，我交给后台去做了", "后台的任务想问你：要订带早餐的房间吗？"]);
});

function storeOn(history: Message[], tasks: TaskView[]) {
  const fetchImpl: HttpFetch = async (url) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    const json = (body: unknown) => ({ status: 200, text: async () => JSON.stringify(body) });
    if (path === "/messages") {
      const after = Number(u.searchParams.get("after") ?? "0");
      return json({ messages: history.filter((m) => m.id > after), hasMore: false });
    }
    if (path === "/tasks") return json({ tasks });
    if (path === "/triggers") return json({ triggers: [] });
    if (path === "/browser") return json({ enabled: false, control: "nobody" });
    if (path.startsWith("/tasks/")) return json({ task: { ...tasks[0], questions: [] } });
    return { status: 404, text: async () => "{}" };
  };
  let handlers: SocketHandlers | null = null;
  const store = createStore({
    api: createApi({ address: "127.0.0.1:4717", token: "secret" }, fetchImpl),
    openSocket: (h) => {
      handlers = h;
      return { send: () => undefined, close: () => undefined };
    },
  });
  store.start();
  return { store, emit: (event: unknown) => handlers?.onMessage(JSON.stringify(event)) };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

test("live events and the history after a reload read the same", async () => {
  // Live: the events in the order the daemon sends them.
  const live = storeOn([], []);
  live.emit({ type: "ready", sessionId: "s1", lastMessageId: 0 });
  await flush();
  live.emit({ type: "user_message", id: 1, at: at(1), text: "任务" });
  live.emit({ type: "task", task: task("t1", 3, 3, false) });
  live.emit({ type: "assistant_message", id: 2, at: at(4), text: "好，我交给后台去做了" });
  live.emit({ type: "task", task: task("t1", 3, 6, true) });
  live.emit({ type: "assistant_message", id: 3, at: at(7), text: "后台的任务想问你：要订带早餐的房间吗？" });
  await flush();
  const liveOrder = read(arrangeThread(live.store.messages(), live.store.tasks(), live.store.hasOlder()));

  // Reload: the same conversation from GET /messages and GET /tasks.
  const reloaded = storeOn(asked, [task("t1", 3, 6, true)]);
  reloaded.emit({ type: "ready", sessionId: "s1", lastMessageId: 3 });
  await flush();
  const reloadOrder = read(arrangeThread(reloaded.store.messages(), reloaded.store.tasks(), reloaded.store.hasOlder()));

  expect(liveOrder).toEqual(["任务", "好，我交给后台去做了", "line t1", "后台的任务想问你：要订带早餐的房间吗？", "card t1"]);
  expect(reloadOrder).toEqual(liveOrder);
});
