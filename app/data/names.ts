// What a trigger or a task is called on screen. A trigger's title is the name
// the person knows it by; without one the start of the brief stands in.

import { shortBrief } from "./format";
import type { TaskView, TriggerView } from "./types";

export function triggerLabel(trigger: Pick<TriggerView, "title" | "brief">, max?: number): string {
  return trigger.title?.trim() || shortBrief(trigger.brief, max);
}

/** A task a trigger started is called by that trigger's title, while the trigger exists and has one. */
export function taskLabel(task: Pick<TaskView, "trigger" | "brief">, triggers: readonly TriggerView[], max?: number): string {
  const title = task.trigger ? triggers.find((t) => t.name === task.trigger)?.title?.trim() : undefined;
  return title || shortBrief(task.brief, max);
}
