// How a task's conversation reads on its page: its entries in order, with runs of
// consecutive steps folded into one block (while the task runs, its latest step stays out
// of the fold), the person's words apart from the rest, and day changes marked. Depends only
// on the entries and whether the task runs, so a reload and live entries read the same.
// No UI here.

import { dayKey } from "./format";
import type { StepEntry, TaskEntry, TaskView } from "./types";

/** A piece of the session's side of the conversation (shown together, in one column). */
export type TaskItem =
  | { kind: "brief"; key: string; text: string }
  | { kind: "assistant"; key: string; text: string }
  /** A run of steps. `latest`: the step the running task is on, shown open; `earlier`: the steps before it. */
  | { kind: "steps"; key: string; steps: StepEntry[]; part: "all" | "earlier" | "latest" }
  | { kind: "question"; key: string; text: string }
  | { kind: "answer"; key: string; text: string; by: "requester" | "nobody" }
  | { kind: "result"; key: string; status: "done" | "failed"; summary?: string; failure?: string }
  | { kind: "notice"; key: string; text: string }
  | { kind: "peer"; key: string; text: string };

export type TaskBlock =
  | { kind: "day"; key: string; at: string }
  /** The person's own words: a direct message, or an answer they gave (`answer`). */
  | { kind: "person"; key: string; text: string; answer: boolean }
  /** The task was reopened by the person's message. */
  | { kind: "reopened"; key: string; at: string }
  | { kind: "group"; key: string; items: TaskItem[] };

/** The task's session is at work: not finished, not waiting for an answer. */
export const taskWorking = (task: TaskView | null | undefined): boolean => !!task && task.status === "running" && !task.waiting;

export function arrangeTask(entries: readonly TaskEntry[], running: boolean): TaskBlock[] {
  const out: TaskBlock[] = [];
  let day = "";
  let group: Extract<TaskBlock, { kind: "group" }> | null = null;
  let run: StepEntry[] = [];
  let runGroup: Extract<TaskBlock, { kind: "group" }> | null = null;
  // The index in `out` and in its group of the last run of steps, to split it once all are read.
  let lastRun: { group: Extract<TaskBlock, { kind: "group" }>; index: number } | null = null;

  const item = (next: TaskItem) => {
    if (!group) {
      group = { kind: "group", key: `g${next.key}`, items: [] };
      out.push(group);
    }
    group.items.push(next);
  };
  const closeRun = () => {
    if (run.length === 0) return;
    const steps = run;
    run = [];
    const target = runGroup as Extract<TaskBlock, { kind: "group" }>;
    target.items.push({ kind: "steps", key: `s${(steps[0] as StepEntry).n}`, steps, part: "all" });
    lastRun = { group: target, index: target.items.length - 1 };
  };

  for (const entry of entries) {
    const d = dayKey(entry.at);
    if (d !== day) {
      closeRun();
      day = d;
      group = null;
      out.push({ kind: "day", key: `day-${d}`, at: entry.at });
    }
    if (entry.kind === "step") {
      if (run.length === 0) {
        if (!group) {
          group = { kind: "group", key: `g${entry.n}`, items: [] };
          out.push(group);
        }
        runGroup = group;
      }
      run.push(entry);
      continue;
    }
    closeRun();
    switch (entry.kind) {
      case "person":
        group = null;
        out.push({ kind: "person", key: `p${entry.n}`, text: entry.text, answer: false });
        break;
      case "answer":
        if (entry.answeredBy === "person") {
          group = null;
          out.push({ kind: "person", key: `p${entry.n}`, text: entry.text, answer: true });
        } else item({ kind: "answer", key: `a${entry.n}`, text: entry.text, by: entry.answeredBy === "nobody" ? "nobody" : "requester" });
        break;
      case "reopened":
        group = null;
        out.push({ kind: "reopened", key: `r${entry.n}`, at: entry.at });
        break;
      case "brief":
        item({ kind: "brief", key: `b${entry.n}`, text: entry.text });
        break;
      case "assistant":
        item({ kind: "assistant", key: `t${entry.n}`, text: entry.text });
        break;
      case "question":
        item({ kind: "question", key: `q${entry.n}`, text: entry.text });
        break;
      case "result":
        item({
          kind: "result",
          key: `x${entry.n}`,
          status: entry.status,
          ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
          ...(entry.failure !== undefined ? { failure: entry.failure } : {}),
        });
        break;
      case "notice":
        item({ kind: "notice", key: `n${entry.n}`, text: entry.text });
        break;
      case "peer":
        item({ kind: "peer", key: `e${entry.n}`, text: entry.text });
        break;
      default:
        // A kind this app does not know: shown as nothing (docs/api.md).
        break;
    }
  }
  closeRun();

  // While the task runs, its latest step stays visible beside the fold of the ones before it.
  const last = lastRun as { group: Extract<TaskBlock, { kind: "group" }>; index: number } | null;
  if (running && last) {
    const all = last.group.items[last.index] as Extract<TaskItem, { kind: "steps" }>;
    const latest = all.steps[all.steps.length - 1] as StepEntry;
    const parts: TaskItem[] = [];
    if (all.steps.length > 1) parts.push({ ...all, steps: all.steps.slice(0, -1), part: "earlier" });
    parts.push({ kind: "steps", key: `l${latest.n}`, steps: [latest], part: "latest" });
    last.group.items.splice(last.index, 1, ...parts);
  }
  return out;
}

/**
 * The question the task waits on: its newest question entry that no answer follows, while the
 * task says it waits. Undefined when it does not wait, or the question is not among the entries.
 */
export function openQuestion(entries: readonly TaskEntry[], task: TaskView | null | undefined): Extract<TaskEntry, { kind: "question" }> | undefined {
  if (!task || task.status !== "running" || !task.waiting) return undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as TaskEntry;
    if (entry.kind === "answer") return undefined;
    if (entry.kind === "question") return entry;
  }
  return undefined;
}

/** The step the running task is on now: its newest step while that one runs. */
export function currentStep(entries: readonly TaskEntry[]): StepEntry | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as TaskEntry;
    if (entry.kind === "step") return entry.status === "running" ? entry : undefined;
  }
  return undefined;
}

/** A tool's name for people: an MCP tool without its server's prefix. */
export function toolName(tool: string): string {
  return tool.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "");
}

/** Which of the kit's step icons fits a tool: reading, writing or running something. */
export function toolKind(tool: string): "read" | "write" | "run" {
  const name = toolName(tool).toLowerCase();
  if (/^(edit|write|multi_?edit|apply_?patch)/.test(name)) return "write";
  if (/^(read|grep|find|ls|glob|search|fetch|web|browser|get|list|view|snapshot)/.test(name)) return "read";
  return "run";
}

/** What a step's input is called on its page: a shell's command, a file tool's path, an address, else its input. */
export function inputKind(tool: string, summary: string): "command" | "path" | "url" | "input" {
  const name = toolName(tool).toLowerCase();
  if (/^(bash|shell|sh|exec|run_?command|terminal)$/.test(name)) return "command";
  if (/^https?:\/\//i.test(summary.trim())) return "url";
  if (/^(read|write|edit|multi_?edit|ls|view|apply_?patch)$/.test(name)) return "path";
  return "input";
}
