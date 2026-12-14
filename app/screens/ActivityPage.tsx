// What cutiepi does on its own: 正在做 (running tasks), 在留意 and 已完成 (finished and
// failed tasks, newest first, 20 at a time). A task's row opens the task's page (on a daemon
// from before task pages, its detail, where a running task can be stopped); a trigger's row
// opens to run it now or delete it.
// 在留意 holds two kinds of things, each under its own plain heading: 按时做的事 (triggers,
// Beautiful UI's TaskRows with a clock) and 盯着的事 (follow-ups, shadcn-nsh Items with their
// state as an icon, when they were looked at and the last thing seen; a row opens the item's
// page), with the ended ones folded at the end. A daemon without follow-ups shows 在留意 as
// before: the triggers alone, with no headings.
// Subtasks get no rows of their own: a parent's row carries a small marker (the count and their
// state icons, TaskRows' `renderMarker`), and pressing it unfolds it to its subtasks indented
// (shadcn-nsh Items, each opening its page) with 打开 for the parent's own page.
// A section's count is Beautiful UI's ValuePill; what 立即运行 came to is a shadcn-nsh Toast;
// deleting asks with shadcn-nsh's AlertDialog.

import { Scroll, Text, View, cleanup, signal } from "nsh";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import type { GlyphName } from "../components/icons";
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
import { activeFollowups, endedFollowups } from "../data/followups";
import { dayLabel, duration, nextRunTime, scheduleInWords, shortTime } from "../data/format";
import { taskLabel, triggerLabel } from "../data/names";
import type { Store } from "../data/store";
import type { TaskDetail, TaskView, TriggerView } from "../data/types";
import { s } from "../strings";
import { FollowupRows, Quiet } from "./followups";
import { SubtaskList, SubtaskMarker } from "./subtasks";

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

/** A parent task: one that started subtasks. */
const isParent = (task: TaskView | undefined) => (task?.subtasks?.length ?? 0) > 0;

function taskRow(task: TaskView, detail: TaskDetail | undefined, triggers: readonly TriggerView[], pages: boolean): TaskRow {
  const finished = task.status !== "running";
  // A parent's row unfolds to its subtasks, so its own page is a button in it.
  const open = pages && isParent(task) ? [{ key: "open", label: s.openTaskAction }] : [];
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
    details: isParent(task) && pages ? [] : details(task, detail),
    actions: [...open, ...(finished ? [] : [{ key: "stop", label: s.stop, destructive: true }])],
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
      ...(trigger.kind === "cron" ? [{ label: s.scheduleTimezone(trigger.timezone ?? s.daemonTimezone), meta: "" }] : []),
      ...(trigger.nextRunAt ? [{ label: s.nextRun(nextRunTime(trigger.nextRunAt, trigger.timezone)), meta: "" }] : []),
      { label: trigger.lastFiredAt ? s.lastRun(dayLabel(trigger.lastFiredAt, Date.now())) : s.neverRun, meta: s.fired(trigger.fired) },
    ],
    actions: [
      { key: "fire", label: s.runNow },
      { key: "delete", label: s.delete, destructive: true },
    ],
  };
}

function Section(props: { title: string; count: number; empty: string; children: import("nsh").JSX.Element; keep?: boolean }) {
  return (
    <View class="flex-col gap-2.5">
      <View class="flex-row items-center gap-2 px-0.5">
        <Text class="text-[13px] font-semibold text-ink">{props.title}</Text>
        <ValuePill>{String(props.count)}</ValuePill>
      </View>
      <If when={props.count > 0 || props.keep} else={<Text class="px-0.5 text-[12.5px] text-ink-3">{props.empty}</Text>}>
        {props.children}
      </If>
    </View>
  );
}

/** A plain heading inside a section, with the icon its rows carry. */
function SubHeading(props: { glyph: GlyphName; title: string; testID: string }) {
  return (
    <View class="mt-1 flex-row items-center gap-1.5 px-0.5 text-ink-3" testID={props.testID}>
      <Icon glyph={props.glyph} size={14} />
      <Text class="text-[12px] font-medium text-ink-2">{props.title}</Text>
    </View>
  );
}

export function ActivityPage(props: { store: Store; onOpenTask?: (id: string) => void; onOpenFollowup?: (id: string) => void }) {
  const store = props.store;
  cleanup(store.watchTriggerTimes());
  // Relative times ("2 小时前看过") move on by themselves.
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));
  const hasFollowups = () => store.followupsAvailable() === true;
  const active = () => activeFollowups(store.followups());
  const ended = () => endedFollowups(store.followups());
  const showEnded = signal(false);
  const openFollowup = (id: string) => props.onOpenFollowup?.(id);
  const triggerRows = () => (
    <TaskRows variant="list" class="max-w-none" rows={store.triggers().map(triggerRow)} onAction={(name, a) => void onTrigger(name, a)} />
  );
  const pages = () => store.taskPages() !== false;
  /** A task's row opens its page, unless the daemon has no task pages; a parent's row unfolds instead. */
  const openTask = (id: string) => {
    if (pages() && !isParent(store.tasks().find((t) => t.id === id))) props.onOpenTask?.(id);
  };
  const onTaskAction = (id: string, action: string) => {
    if (action === "open") props.onOpenTask?.(id);
    else void store.cancelTask(id);
  };
  const marker = (row: TaskRow) => {
    const task = store.tasks().find((t) => t.id === row.key);
    return task && isParent(task) ? <SubtaskMarker task={task} testID={`subtask-marker-${task.id}`} /> : undefined;
  };
  const content = (row: TaskRow) => {
    const task = store.tasks().find((t) => t.id === row.key);
    return task && isParent(task) && pages() ? (
      <View class="-ml-1 flex-col" testID={`subtask-list-${task.id}`}>
        <SubtaskList store={store} task={task} onOpen={(id) => props.onOpenTask?.(id)} />
      </View>
    ) : undefined;
  };
  const shown = signal(PAGE);
  // Subtasks belong to their parent's row.
  const running = () => store.topTasks().filter((t) => t.status === "running");
  const finished = () =>
    store
      .topTasks()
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
            rows={running().map((t) => taskRow(t, store.details()[t.id], store.triggers(), pages()))}
            onSelect={openTask}
            onToggleRow={(key, open) => open && void store.loadTask(key)}
            onAction={onTaskAction}
            renderMarker={marker}
            renderContent={content}
            noRetry
          />
        </Section>
        <If
          when={hasFollowups()}
          else={
            <Section title={s.watching} count={store.triggers().length} empty={s.nothingWatching}>
              {triggerRows()}
            </Section>
          }
        >
          <Section title={s.watching} count={store.triggers().length + active().length} empty={s.nothingWatching} keep>
            <View class="flex-col gap-2.5" testID="watching-groups">
              <SubHeading glyph="clock" title={s.scheduledGroup} testID="group-scheduled" />
              <If when={store.triggers().length > 0} else={<Quiet text={s.nothingScheduled} />}>
                {triggerRows()}
              </If>
              <SubHeading glyph="watch" title={s.watchedGroup} testID="group-watched" />
              <If when={active().length > 0} else={<Quiet text={s.followupsEmpty} testID="followups-empty" />}>
                <FollowupRows store={store} items={active()} now={now()} onOpen={openFollowup} />
              </If>
              <If when={ended().length > 0}>
                <View class="flex-col gap-2">
                  <Button
                    variant="quiet"
                    size="sm"
                    class="self-start"
                    label={s.endedGroupFor(ended().length)}
                    expanded={showEnded()}
                    trailing={<Icon glyph="chevronDown" size={14} rotate={showEnded() ? 180 : 0} />}
                    onPress={() => showEnded.set(!showEnded())}
                    testID="followups-ended-toggle"
                  />
                  <If when={showEnded()}>
                    <FollowupRows store={store} items={ended()} now={now()} onOpen={openFollowup} />
                  </If>
                </View>
              </If>
            </View>
          </Section>
        </If>
        <Section title={s.finished} count={finished().length} empty={s.nothingFinished}>
          <View class="flex-col gap-2">
            <TaskRows
              variant="list"
              class="max-w-none"
              rows={finished()
                .slice(0, shown())
                .map((t) => taskRow(t, store.details()[t.id], store.triggers(), pages()))}
              onSelect={openTask}
              onToggleRow={(key, open) => open && void store.loadTask(key)}
              onAction={onTaskAction}
              renderMarker={marker}
              renderContent={content}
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
