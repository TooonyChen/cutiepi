// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Task rows grouped under small headings, for the side panel: what the
// assistant is working on, what it keeps an eye on, and what it finished. Each
// section is a TaskRows list card; empty sections are left out.

import { Text, View } from "nsh";
import { TaskRows, type TaskRow } from "./TaskRows";

export type ActivitySection = { key: string; label: string; rows: TaskRow[] };

export type ActivityListProps = {
  sections: ActivitySection[];
  onSelect?: (key: string) => void;
  onRetry?: (key: string) => void;
};

export function ActivityList(props: ActivityListProps) {
  return (
    <View class="w-full flex-col gap-5">
      {props.sections
        .filter((s) => s.rows.length > 0)
        .map((s) => (
          <View class="flex-col gap-2">
            <View class="flex-row items-center gap-2 px-0.5">
              <Text class="text-[12.5px] font-semibold text-ink">{s.label}</Text>
              <Text class="text-[11.5px] font-medium tabular-nums text-ink-3">{String(s.rows.length)}</Text>
            </View>
            <TaskRows variant="list" rows={s.rows} onSelect={props.onSelect} onRetry={props.onRetry} />
          </View>
        ))}
    </View>
  );
}
