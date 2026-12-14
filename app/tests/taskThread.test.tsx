// How a task's conversation reads (data/taskThread.ts) and the task in the page's address (data/route.ts).

import { expect, test } from "nsh/test";
import { taskFromUrl, urlForTask } from "../data/route";
import { arrangeTask, currentStep, openQuestion, toolKind, toolName } from "../data/taskThread";
import type { StepEntry, TaskEntry, TaskView } from "../data/types";

const at = (n: number) => `2026-12-12T09:00:${String(n).padStart(2, "0")}.000Z`;
const step = (n: number, status: StepEntry["status"] = "ok"): StepEntry => ({ n, at: at(n), kind: "step", id: `c${n}`, tool: "bash", summary: `s${n}`, status });
const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: "t1",
  status: "running",
  brief: "b",
  tokens: 0,
  createdAt: at(0),
  updatedAt: at(0),
  waiting: false,
  ...over,
});

const entries: TaskEntry[] = [
  { n: 1, at: at(1), kind: "brief", text: "brief" },
  step(2),
  step(3),
  { n: 4, at: at(4), kind: "assistant", text: "said" },
  step(5),
  step(6),
  step(7, "running"),
];

test("consecutive steps fold into one run; the person's words stand apart", () => {
  const blocks = arrangeTask([...entries.slice(0, 4), { n: 8, at: at(8), kind: "person", text: "hi" }, step(9)]);
  expect(blocks.map((b) => b.kind)).toEqual(["day", "group", "person", "group"]);
  const first = blocks[1] as Extract<(typeof blocks)[number], { kind: "group" }>;
  expect(first.items.map((i) => i.kind)).toEqual(["brief", "steps", "assistant"]);
  const run = first.items[1] as Extract<(typeof first.items)[number], { kind: "steps" }>;
  expect(run.steps.map((s) => s.n)).toEqual([2, 3]);
});

test("a run with a step in progress is one run too, keyed by its first step", () => {
  const blocks = arrangeTask(entries);
  const group = blocks[1] as Extract<(typeof blocks)[number], { kind: "group" }>;
  const runs = group.items.filter((i) => i.kind === "steps") as Array<Extract<(typeof group.items)[number], { kind: "steps" }>>;
  expect(runs.map((r) => [r.key, r.steps.map((s) => s.n)])).toEqual([
    ["s2", [2, 3]],
    ["s5", [5, 6, 7]],
  ]);
});

test("an answer by the person is theirs; others are the session's side; an unknown kind is nothing", () => {
  const blocks = arrangeTask(
    [
      { n: 1, at: at(1), kind: "question", questionId: "q1", text: "q?" },
      { n: 2, at: at(2), kind: "answer", questionId: "q1", text: "yes", answeredBy: "person" },
      { n: 3, at: at(3), kind: "answer", questionId: "q2", text: "no", answeredBy: "requester" },
      { n: 4, at: at(4), kind: "reopened" },
      { n: 5, at: at(5), kind: "later" } as unknown as TaskEntry,
    ],
  );
  expect(blocks.map((b) => b.kind)).toEqual(["day", "group", "person", "group", "reopened"]);
  expect((blocks[2] as { answer: boolean }).answer).toBe(true);
});

test("the open question is the newest one no answer follows, while the task waits", () => {
  const asked: TaskEntry[] = [{ n: 1, at: at(1), kind: "question", questionId: "q1", text: "q?" }];
  expect(openQuestion(asked, task({ waiting: true }))?.n).toBe(1);
  expect(openQuestion(asked, task({ waiting: false }))).toBeUndefined();
  expect(openQuestion([...asked, { n: 2, at: at(2), kind: "answer", text: "a", answeredBy: "person" }], task({ waiting: true }))).toBeUndefined();
  expect(currentStep(entries)?.n).toBe(7);
  expect(currentStep(entries.slice(0, 6))).toBeUndefined();
});

test("an authoritative question id never falls back to history or chooses a newer unrelated question", () => {
  const old: TaskEntry = { n: 1, at: at(1), kind: "question", questionId: "q1", text: "Old question" };
  const reopened: TaskEntry = { n: 2, at: at(2), kind: "reopened", by: "person" };
  const active: TaskEntry = { n: 3, at: at(3), kind: "question", questionId: "q2", text: "Current question" };
  const other: TaskEntry = { n: 4, at: at(4), kind: "question", questionId: "q3", text: "Other question" };
  expect(openQuestion([old, reopened], task({ waiting: true, pendingQuestionId: "q2" }))).toBeUndefined();
  expect(openQuestion([old, reopened, active, other], task({ waiting: true, pendingQuestionId: "q2" }))).toEqual(active);
  expect(openQuestion([old], task({ waiting: true, pendingQuestionId: null }))).toBeUndefined();
  expect(openQuestion([old], task({ waiting: true }))).toEqual(old);
});

test("tool names lose an MCP server's prefix, and each gets a kind of step", () => {
  expect(toolName("mcp__browser__browser_navigate")).toBe("browser_navigate");
  expect(toolName("mcp__my_server__do_it")).toBe("do_it");
  expect(toolName("bash")).toBe("bash");
  expect(toolKind("edit")).toBe("write");
  expect(toolKind("read")).toBe("read");
  expect(toolKind("mcp__browser__browser_snapshot")).toBe("read");
  expect(toolKind("bash")).toBe("run");
});

test("the address names the open task", () => {
  expect(taskFromUrl("http://127.0.0.1:4718/#task=t3")).toBe("t3");
  expect(taskFromUrl("http://127.0.0.1:4718/")).toBeUndefined();
  expect(taskFromUrl("http://127.0.0.1:4718/#task=<script>")).toBeUndefined();
  expect(taskFromUrl(null)).toBeUndefined();
  expect(urlForTask("http://127.0.0.1:4718/", "t3")).toBe("http://127.0.0.1:4718/#task=t3");
  expect(urlForTask("http://127.0.0.1:4718/#task=t3", null)).toBe("http://127.0.0.1:4718/");
  expect(urlForTask("http://127.0.0.1:4718/#task=t3", "t9")).toBe("http://127.0.0.1:4718/#task=t9");
});
