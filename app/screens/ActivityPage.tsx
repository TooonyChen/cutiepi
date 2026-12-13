// What cutiepi does on its own: 正在做 (running tasks), 在留意 (triggers) and
// 已完成 (finished and failed tasks, newest first, 20 at a time). A task's row opens
// the task's page (on a daemon from before task pages, its detail, where a running task
// can be stopped); a trigger's row opens to run it now or delete it.
// A section's count is Beautiful UI's ValuePill; what 立即运行 came to is a shadcn-nsh Toast;
// deleting asks with shadcn-nsh's AlertDialog.

import { Scroll, Text, View, signal } from "nsh";
import { Button } from "../components/Button";
import { TaskRows, type TaskRow } from "../components/TaskRows";
import { ValuePill } from "../components/ValuePill";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { toast } from "../components/ui/toast";
import { dayLabel, duration, scheduleInWords, shortTime } from "../data/format";
import { taskLabel, triggerLabel } from "../data/names";
import type { Store } from "../data/store";
import type { TaskDetail, TaskView, TriggerView } from "../data/types";
import { s } from "../strings";

const PAGE = 20;
const num = (id: string) => Number(id.replace(/^\D+/, "")) || undefined;

function details(task: TaskView, detail: TaskDetail | undefined): TaskRow["details"] {
  const lines: TaskRow["details"] = [];
  for (const q of detail?.questions ?? []) {
    lines.push({ label: s.labelled(s.questionLabel, q.text), meta: q.answer ? "" : s.noAnswerYet });
    if (q.answer) lines.push({ label: s.labelled(s.answerLabel, q.answer), meta: "" });
  }
  if (detail?.summary) lines.push({ label: s.labelled(s.summaryLabel, detail.summary), meta: "" });
  if (task.failure) lines.push({ label: s.labelled(s.failureLabel, task.failure), meta: "" });
  lines.push({ label: shortTime(task.createdAt, Date.now()), meta: `${task.tokens} tokens` });
  return lines;
}

function taskRow(task: TaskView, detail: TaskDetail | undefined, triggers: readonly TriggerView[]): TaskRow {
  const finished = task.status !== "running";
  return {
    key: task.id,
    label: taskLabel(task, triggers, 28),
    // How it stands is the row's icon (a turning ring at work, a clock while it waits for you); the amount is how long.
    amount: finished
      ? duration(task.createdAt, task.finishedAt ?? task.updatedAt)
      : task.waiting
        ? duration(task.updatedAt, new Date().toISOString())
        : duration(task.createdAt, new Date().toISOString()),
    status: task.status === "done" ? "done" : task.status === "failed" ? "failed" : task.waiting ? "scheduled" : "running",
    pillLabel: task.status === "done" ? s.completed : task.status === "failed" ? s.failed : undefined,
    step: num(task.id),
    detailText: task.brief,
    details: details(task, detail),
    actions: finished ? [] : [{ key: "stop", label: s.stop, destructive: true }],
  };
}

function triggerRow(trigger: TriggerView): TaskRow {
  return {
    key: trigger.name,
    label: triggerLabel(trigger, 28),
    amount: scheduleInWords(trigger.kind, trigger.schedule),
    status: "scheduled",
    detailText: trigger.brief,
    details: [
      { label: trigger.lastFiredAt ? s.lastRun(dayLabel(trigger.lastFiredAt, Date.now())) : s.neverRun, meta: s.fired(trigger.fired) },
    ],
    actions: [
      { key: "fire", label: s.runNow },
      { key: "delete", label: s.delete, destructive: true },
    ],
  };
}

function Section(props: { title: string; count: number; empty: string; children: import("nsh").JSX.Element }) {
  return (
    <View class="flex-col gap-2.5">
      <View class="flex-row items-center gap-2 px-0.5">
        <Text class="text-[13px] font-semibold text-ink">{props.title}</Text>
        <ValuePill>{String(props.count)}</ValuePill>
      </View>
      <If when={props.count > 0} else={<Text class="px-0.5 text-[12.5px] text-ink-3">{props.empty}</Text>}>
        {props.children}
      </If>
    </View>
  );
}

export function ActivityPage(props: { store: Store; onOpenTask?: (id: string) => void }) {
  const store = props.store;
  /** A task's row opens its page, unless the daemon has no task pages. */
  const openTask = (id: string) => {
    if (store.taskPages() !== false) props.onOpenTask?.(id);
  };
  const shown = signal(PAGE);
  const running = () => store.tasks().filter((t) => t.status === "running");
  const finished = () =>
    store
      .tasks()
      .filter((t) => t.status !== "running")
      .sort((a, b) => Date.parse(b.finishedAt ?? b.updatedAt) - Date.parse(a.finishedAt ?? a.updatedAt));

  const onTrigger = async (name: string, action: string) => {
    if (action === "fire") {
      const outcome = await store.fireTrigger(name);
      if (outcome) toast(outcome === "started" ? s.fireStarted : s.fireDropped(outcome), { id: "trigger-fire", testID: "trigger-fire" });
      return;
    }
    deleting.set(name);
  };
  /** The trigger the question before deleting is about; null while none is asked. */
  const deleting = signal<string | null>(null);
  const deletingLabel = () => {
    const name = deleting() ?? "";
    const trigger = store.triggers().find((t) => t.name === name);
    return trigger ? triggerLabel(trigger) : name;
  };

  return (
    <Scroll class="min-h-0 flex-1" contentClass="items-center px-4 pb-16 pt-8 sm:px-8">
      <View class="w-full max-w-[720px] flex-col gap-8">
        <Section title={s.doing} count={running().length} empty={s.nothingDoing}>
          <TaskRows
            variant="list"
            class="max-w-none"
            rows={running().map((t) => taskRow(t, store.details()[t.id], store.triggers()))}
            onSelect={openTask}
            onToggleRow={(key, open) => open && void store.loadTask(key)}
            onAction={(key) => void store.cancelTask(key)}
            noRetry
          />
        </Section>
        <Section title={s.watching} count={store.triggers().length} empty={s.nothingWatching}>
          <TaskRows variant="list" class="max-w-none" rows={store.triggers().map(triggerRow)} onAction={(name, a) => void onTrigger(name, a)} />
        </Section>
        <Section title={s.finished} count={finished().length} empty={s.nothingFinished}>
          <View class="flex-col gap-2">
            <TaskRows
              variant="list"
              class="max-w-none"
              rows={finished()
                .slice(0, shown())
                .map((t) => taskRow(t, store.details()[t.id], store.triggers()))}
              onSelect={openTask}
              onToggleRow={(key, open) => open && void store.loadTask(key)}
              noRetry
            />
            {finished().length > shown() ? (
              <Button variant="quiet" size="sm" label={s.showMore} class="self-start" onPress={() => shown.set(shown() + PAGE)} />
            ) : null}
          </View>
        </Section>
      </View>
      <AlertDialog
        open={deleting() !== null}
        // Closing with an action reports it after this: onAction clears the name then.
        onOpenChange={(open, details) => !open && details.reason !== "select" && deleting.set(null)}
        onAction={({ action }) => {
          const name = deleting();
          deleting.set(null);
          if (action === "delete" && name) void store.deleteTrigger(name);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.deleteTitle(deletingLabel())}</AlertDialogTitle>
          <AlertDialogDescription>{s.deleteBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="delete" role="destructive">
            {s.delete}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </Scroll>
  );
}
