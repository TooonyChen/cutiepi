// Where tasks show up in the conversation. A task's status line and its
// question card are not placed by their own clock time, which falls in the
// middle of the assistant's turn, but where the person met them: right after
// the assistant's next message (the reply that handed the work off, or the one
// that relayed the question). An event with no such message yet stays at the
// end. The result depends only on the messages and the tasks, never on the
// order they arrived in, so the history and the live events read the same.

import type { Message, TaskView } from "./types";

export type ThreadEntry =
  | { kind: "message"; at: string; message: Message }
  /** A task's status line. */
  | { kind: "task"; at: string; task: TaskView }
  /** The card for a task that waits for an answer. */
  | { kind: "question"; at: string; task: TaskView };

type TaskEntry = Extract<ThreadEntry, { kind: "task" | "question" }>;

const time = (iso: string) => Date.parse(iso);

/** The older event first; at the same time a status line before a card; then the task id, so ties never depend on input order. */
function compareEvents(a: TaskEntry, b: TaskEntry): number {
  return time(a.at) - time(b.at) || (a.kind === b.kind ? 0 : a.kind === "task" ? -1 : 1) || compareIds(a.task.id, b.task.id);
}

/** Task ids are "t" and a number: t2 comes before t10. */
function compareIds(a: string, b: string): number {
  const n = (id: string) => Number(id.replace(/^\D+/, ""));
  return n(a) - n(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The conversation in reading order.
 * `messages` are in history order (by id). `hasOlder` says that older history is not
 * loaded yet: tasks from before the first message shown are left for it.
 */
export function arrangeThread(messages: readonly Message[], tasks: readonly TaskView[], hasOlder: boolean): ThreadEntry[] {
  const first = messages[0];
  const events: TaskEntry[] = [];
  for (const task of tasks) {
    // A subtask belongs to its parent task: nothing it does shows in the conversation.
    if (task.parent) continue;
    if (first && hasOlder && time(task.createdAt) < time(first.at)) continue;
    events.push({ kind: "task", at: task.createdAt, task });
    // The task's last change while it waits is the question being asked.
    if (task.status === "running" && task.waiting) events.push({ kind: "question", at: task.updatedAt, task });
  }
  events.sort(compareEvents);

  // before[i]: events shown just before message i; after[i]: just after it.
  const before = new Map<number, TaskEntry[]>();
  const after = new Map<number, TaskEntry[]>();
  const end: TaskEntry[] = [];
  for (const event of events) {
    const t = time(event.at);
    const next = messages.findIndex((m) => time(m.at) >= t);
    if (next === -1) end.push(event);
    else if (messages[next]?.role === "user") pushTo(before, next, event);
    else pushTo(after, next, event);
  }

  const out: ThreadEntry[] = [];
  messages.forEach((message, i) => {
    out.push(...(before.get(i) ?? []));
    out.push({ kind: "message", at: message.at, message });
    // Shown with the message they follow, so a date separator never falls between them.
    out.push(...(after.get(i) ?? []).map((event) => ({ ...event, at: message.at })));
  });
  out.push(...end);
  return out;
}

function pushTo(map: Map<number, TaskEntry[]>, index: number, event: TaskEntry) {
  const list = map.get(index);
  if (list) list.push(event);
  else map.set(index, [event]);
}
