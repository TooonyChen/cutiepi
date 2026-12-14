// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Live agent task status as rows: a badge (spinner ring with the step, or a
// check or cross), the label, an amount, a status pill and a chevron that
// opens the task's detail steps. The original scripts the statuses on a timer;
// here each row's status is a prop.

import type { JSX } from "nsh";
import { Canvas, Text, View, createMotion, signal } from "nsh";
import { Button, Collapsible } from "nsh/base";
import { fadeIn, fadeUp, popIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Icon } from "./Icon";

/** `scheduled`: something watched on a schedule (a clock instead of a ring). */
export type TaskStatus = "pending" | "running" | "failed" | "done" | "scheduled";

/** A button in an open row. */
export type TaskAction = { key: string; label: string; destructive?: boolean };

/** One detail line shown when a row is open. */
export type TaskDetail = { label: string; meta: string };

export type TaskRow = {
  key: string;
  label: string;
  /** A short quantity on the right ("12 suppliers"). */
  amount: string;
  status: TaskStatus;
  /** Shown in the ring while pending or running. */
  step?: number;
  details: TaskDetail[];
  /** Prose shown above the detail lines when the row is open. */
  detailText?: string;
  /** Buttons at the bottom of the open row. */
  actions?: TaskAction[];
  /** Replaces the status pill's label (done and failed rows). */
  pillLabel?: string;
};

export type TaskRowsLabels = { completed: string; failed: string };

export type TaskRowsProps = {
  rows: TaskRow[];
  /** "capsules": separate pills; "list": one card with ruled rows. */
  variant?: "capsules" | "list";
  labels?: Partial<TaskRowsLabels>;
  /** Rows open at first. */
  defaultOpen?: string[];
  /** A row's header was pressed (it also opens or closes the row). */
  onSelect?: (key: string) => void;
  onToggleRow?: (key: string, open: boolean) => void;
  /** The retry control of a failed row was pressed. */
  onRetry?: (key: string) => void;
  /** A button of an open row was pressed. */
  onAction?: (rowKey: string, actionKey: string) => void;
  /** Hide the retry control on failed rows. */
  noRetry?: boolean;
  /**
   * A small element in a row's header, before its amount (the app: a parent task's subtask count
   * and their state icons). An extension for the app, see PORTING.md.
   */
  renderMarker?: (row: TaskRow) => JSX.Element | undefined;
  /**
   * What an open row shows under its detail text, made only while it is open (the app: a parent
   * task's subtasks, each opening its page). An extension for the app, see PORTING.md.
   */
  renderContent?: (row: TaskRow) => JSX.Element | undefined;
  class?: string;
};

function SpinnerRing(props: { active: boolean; step?: number }) {
  const size = 24;
  const stroke = 2;
  const r = (size - stroke) / 2;
  return (
    <View class="relative size-6 items-center justify-center">
      <Canvas
        class={`absolute inset-0 text-line ${props.active ? "animate-spin" : ""}`}
        style={{ animationDuration: 1100, animationTimingFunction: "linear" }}
        draw={(cx) => {
          cx.lineWidth = stroke;
          cx.strokeStyle = "currentColor";
          cx.beginPath();
          cx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
          cx.stroke();
        }}
      />
      {props.active ? (
        <Canvas
          class="absolute inset-0 text-ink-3 animate-spin"
          style={{ animationDuration: 1100, animationTimingFunction: "linear" }}
          draw={(cx) => {
            // A 28% arc, as the original's stroke-dasharray.
            cx.lineWidth = stroke;
            cx.lineCap = "round";
            cx.strokeStyle = "currentColor";
            cx.beginPath();
            cx.arc(size / 2, size / 2, r, 0, Math.PI * 2 * 0.28);
            cx.stroke();
          }}
        />
      ) : null}
      <Text class="text-[10.5px] font-semibold tabular-nums text-ink">{props.step !== undefined ? String(props.step) : ""}</Text>
    </View>
  );
}

function Badge(props: { tone: "red" | "green" }) {
  const m = createMotion({ enter: popIn({ duration: 300 }) });
  return (
    <View
      class={`size-[22px] items-center justify-center rounded-full text-white ${props.tone === "red" ? "bg-red" : "bg-green"}`}
      style={m.style}
    >
      {props.tone === "red" ? (
        <Icon glyph="x" size={12} />
      ) : (
        <Icon glyph="check" size={13} />
      )}
    </View>
  );
}

function Pill(props: { tone: "green" | "red"; label: string; onRetry?: () => void }) {
  const m = createMotion({ enter: fadeIn({ duration: 200 }) });
  const spin = createMotion();
  if (props.tone === "red") void spin.play({ keyframes: { rotate: [0, 360] }, duration: 1200, easing: "linear", iterations: "infinite" });
  return (
    <View
      class={`h-[22px] flex-row items-center gap-1.5 rounded-full px-2 ${props.tone === "red" ? "bg-red-tint text-red" : "bg-green-tint text-green"}`}
      style={m.style}
    >
      <Text class="text-[11.5px] font-medium">{props.label}</Text>
      {props.tone === "red" && props.onRetry ? (
        <Button onPress={() => props.onRetry?.()} accessibilityLabel="Retry" hitSlop={6}>
          <View style={spin.style}>
            <Icon glyph="retry" size={12} />
          </View>
        </Button>
      ) : null}
    </View>
  );
}

function Row(props: {
  row: TaskRow;
  index: number;
  list: boolean;
  open: boolean;
  labels: TaskRowsLabels;
  onPress: () => void;
  onRetry: () => void;
  onAction: (key: string) => void;
  noRetry: boolean;
  renderMarker?: (row: TaskRow) => JSX.Element | undefined;
  renderContent?: (row: TaskRow) => JSX.Element | undefined;
}) {
  const m = createMotion({ enter: fadeUp({ duration: 450, delay: props.index * 80 }) });
  const status = () => props.row.status;
  return (
    <View
      class={`self-stretch overflow-hidden transition-all duration-300 hover:bg-inset ${
        props.list ? "border-b border-line last:border-b-0" : `bg-surface ${shadow.card}`
      }`}
      style={{ borderRadius: props.list ? 0 : props.open ? 14 : 22, ...m.style }}
    >
      <Collapsible
        open={props.open}
        reveal
        content={
          <View class="mb-2.5 flex-row gap-2.5 px-2.5">
            <View class="w-6 items-center">
              <View class="w-px flex-1 bg-line" />
            </View>
            <View class="min-w-0 flex-1 flex-col gap-1.5">
              {props.row.detailText ? (
                <Text class="select-text text-[12.5px] leading-[20px] text-ink-2">{props.row.detailText}</Text>
              ) : null}
              {props.open && props.renderContent ? props.renderContent(props.row) : null}
              {props.row.details.map((d, j) => (
                <Detail detail={d} index={j} />
              ))}
              {props.row.actions && props.row.actions.length > 0 ? (
                <View class="mt-1 flex-row flex-wrap gap-1.5">
                  {props.row.actions.map((a) => (
                    <Button
                      onPress={() => props.onAction(a.key)}
                      class={`h-[27px] items-center justify-center rounded-full px-3 transition-colors duration-100 ${
                        a.destructive ? "bg-red-tint text-red hover:opacity-80" : `bg-surface text-ink ${shadow.btn} hover:bg-inset`
                      }`}
                    >
                      <Text class="text-[12.5px] font-medium">{a.label}</Text>
                    </Button>
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        }
      >
        <Button
          onPress={props.onPress}
          expanded={props.open}
          testID={`task-${props.row.key}`}
          class="h-11 w-full flex-row items-center gap-2.5 px-2.5"
        >
          <View class="size-6 shrink-0 items-center justify-center">
            {status() === "done" ? (
              <Badge tone="green" />
            ) : status() === "failed" ? (
              <Badge tone="red" />
            ) : status() === "scheduled" ? (
              <View class="text-ink-3">
                <Icon glyph="clock" size={17} />
              </View>
            ) : (
              <SpinnerRing active={status() === "running"} step={props.row.step} />
            )}
          </View>
          <Text class="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{props.row.label}</Text>
          {props.renderMarker ? props.renderMarker(props.row) : null}
          <Text class="text-[12.5px] tabular-nums text-ink-2">{props.row.amount}</Text>
          {status() === "done" ? (
            <Pill tone="green" label={props.row.pillLabel ?? props.labels.completed} />
          ) : status() === "failed" ? (
            <Pill tone="red" label={props.row.pillLabel ?? props.labels.failed} onRetry={props.noRetry ? undefined : props.onRetry} />
          ) : null}
          <View class="-ml-2 size-7 shrink-0 items-center justify-center rounded-full text-ink-3">
            <Icon glyph="chevronDown" size={15} rotate={props.open ? 180 : 0} />
          </View>
        </Button>
      </Collapsible>
    </View>
  );
}

function Detail(props: { detail: TaskDetail; index: number }) {
  const m = createMotion({ enter: fadeUp({ duration: 300, delay: 120 + props.index * 100 }) });
  return (
    <View class="flex-row items-center justify-between" style={m.style}>
      <Text class="text-[12px] text-ink-2">{props.detail.label}</Text>
      <Text class="font-mono text-[11.5px] tabular-nums text-ink-3">{props.detail.meta}</Text>
    </View>
  );
}

export function TaskRows(props: TaskRowsProps) {
  const open = signal<Record<string, boolean>>(
    Object.fromEntries((props.defaultOpen ?? []).map((k) => [k, true])),
  );
  const list = () => props.variant === "list";
  const labels = (): TaskRowsLabels => ({
    completed: props.labels?.completed ?? "Completed",
    failed: props.labels?.failed ?? "Failed",
  });

  return (
    <View
      class={`w-full max-w-[440px] flex-col ${
        list() ? `gap-0 self-start overflow-hidden rounded-card bg-surface ${shadow.card}` : "gap-2"
      } ${props.class ?? ""}`}
    >
      <Each of={props.rows} key={(r: TaskRow) => r.key}>
        {(row, index) => (
          <Row
            row={row()}
            index={index()}
            list={list()}
            open={open()[row().key] ?? false}
            labels={labels()}
            onPress={() => {
              const key = row().key;
              const next = !(open()[key] ?? false);
              open.set({ ...open(), [key]: next });
              props.onSelect?.(key);
              props.onToggleRow?.(key, next);
            }}
            onRetry={() => props.onRetry?.(row().key)}
            onAction={(key) => props.onAction?.(row().key, key)}
            noRetry={props.noRetry ?? false}
            renderMarker={props.renderMarker}
            renderContent={props.renderContent}
          />
        )}
      </Each>
    </View>
  );
}
