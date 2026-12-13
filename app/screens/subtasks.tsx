// What the screens that show a parent task's subtasks share (the task page, the activity page,
// the conversation's status line): how a subtask's state looks (a lucide icon in a tone, named
// for screen readers; a subtask its parent stopped at the person's request shows a stopped icon,
// not a failure), its label, the small marker with the count and the state icons, and the list
// of subtasks as shadcn-nsh Items, each in a Pressable that opens the subtask's page. Composed
// here from the libraries' components with View and Text, not a component of the kit.

import { Text, View } from "nsh";
import { Icon } from "../components/Icon";
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "../components/ui/item";
import { Pressable } from "../components/ui/pressable";
import { shortBrief } from "../data/format";
import type { Store } from "../data/store";
import type { SubtaskView, TaskView } from "../data/types";
import { s } from "../strings";
import { type Look, LookIcon } from "./followups";

/** How a task or a subtask stands, as an icon. */
export function subtaskLook(sub: Pick<SubtaskView, "status" | "waiting" | "stoppedByParent">): Look {
  if (sub.status === "done") return { glyph: "check", tone: "text-green", label: s.taskStatusDone, spin: false };
  if (sub.status === "failed" && sub.stoppedByParent) return { glyph: "stepStopped", tone: "text-ink-3", label: s.taskStatusStopped, spin: false };
  if (sub.status === "failed") return { glyph: "x", tone: "text-red", label: s.taskStatusFailed, spin: false };
  if (sub.waiting) return { glyph: "clock", tone: "text-orange", label: s.taskStatusWaiting, spin: false };
  return { glyph: "loader", tone: "text-accent-ink", label: s.taskStatusRunning, spin: true };
}

/** A subtask's label: the start of its brief, as for any task. */
export const subtaskLabel = (brief: string, max?: number): string => shortBrief(brief, max);

/** The subtasks of a parent that still run. */
export const runningSubtasks = (task: TaskView | null | undefined): SubtaskView[] => (task?.subtasks ?? []).filter((sub) => sub.status === "running");

/** The subtask as the daemon's list shows it, for its tokens; undefined while it is not listed. */
export const listedTask = (store: Store, id: string): TaskView | undefined => store.tasks().find((t) => t.id === id);

/** Each subtask's state icon, in a row, small. */
export function SubtaskIcons(props: { subtasks: readonly SubtaskView[]; size?: number }) {
  return (
    <View class="flex-row items-center gap-1">
      <Each of={[...props.subtasks]} key={(sub: SubtaskView) => sub.id}>
        {(sub) => <LookIcon look={subtaskLook(sub())} size={props.size ?? 13} />}
      </Each>
    </View>
  );
}

/** The small marker of a parent: the subtask icon, the count and each subtask's state. */
export function SubtaskMarker(props: { task: TaskView; testID?: string }) {
  const subs = () => props.task.subtasks ?? [];
  return (
    <View
      class="shrink-0 flex-row items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-ink-3"
      accessibilityLabel={s.subtasksFor(subs().length)}
      testID={props.testID}
    >
      <Icon glyph="subtasks" size={13} />
      <Text class="text-[12px] tabular-nums text-ink-2">{String(subs().length)}</Text>
      <SubtaskIcons subtasks={subs()} />
    </View>
  );
}

/**
 * A parent's subtasks as rows: the state icon, the label, the tokens (or that it waits for an
 * answer) and a chevron; a row opens the subtask's page.
 */
export function SubtaskList(props: { store: Store; task: TaskView; onOpen: (id: string) => void }) {
  return (
    <ItemGroup>
      <Each of={props.task.subtasks ?? []} key={(sub: SubtaskView) => sub.id}>
        {(sub, index) => {
          const look = () => subtaskLook(sub());
          const tokens = () => listedTask(props.store, sub().id)?.tokens;
          return (
            <View>
              <If when={index() > 0}>
                <ItemSeparator />
              </If>
              <Pressable
                onPress={() => props.onOpen(sub().id)}
                accessibilityLabel={s.labelWithState(subtaskLabel(sub().brief, 40), look().label)}
                testID={`subtask-row-${sub().id}`}
              >
                <Item size="sm" selectable={false}>
                  <ItemMedia>
                    <LookIcon look={look()} />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{subtaskLabel(sub().brief, 40)}</ItemTitle>
                  </ItemContent>
                  <ItemActions>
                    <Text class="text-[12px] tabular-nums text-ink-3">
                      {sub().status === "running" && sub().waiting ? s.subtaskWaitingAnswer : tokens() !== undefined ? s.tokensOwn(s.tokenCount(tokens() ?? 0)) : ""}
                    </Text>
                    <View class="text-ink-3">
                      <Icon glyph="chevronRight" size={15} />
                    </View>
                  </ItemActions>
                </Item>
              </Pressable>
            </View>
          );
        }}
      </Each>
    </ItemGroup>
  );
}
