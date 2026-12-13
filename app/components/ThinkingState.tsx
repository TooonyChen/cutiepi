// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Expandable agent trace in four variants:
//   steps      step list with a spinner, then muted checks
//   reasoning  prose reasoning
//   search     web-search trace: the query and the sources read
//   coding     tool trace: files read, edits, commands
// The original runs a scripted timeline; here the caller drives `working` and
// how many rows are visible, and the trace opens while working unless the
// user (or `expanded`) says otherwise.

import type { JSX } from "nsh";
import { Text, View, createMotion, signal } from "nsh";
import { Button, Collapsible } from "nsh/base";
import { fadeIn, fadeUp } from "../theme/motion";
import { Icon } from "./Icon";
import { Shimmer } from "./Shimmer";

export type ThinkingVariant = "steps" | "reasoning" | "search" | "coding";

export type TraceRow = {
  primary: string;
  secondary?: string;
  /** Show `secondary` in the mono face (file names, commands). */
  mono?: boolean;
  /** Lines added and removed, for an edit. */
  add?: number;
  del?: number;
  /** For a search source: where it points. The kit only reports presses. */
  href?: string;
};

export type ThinkingStateProps = {
  variant?: ThinkingVariant;
  /** The agent is still at it: shimmering label, spinner on the last step. */
  working: boolean;
  /** Label while working ("Thinking", "Searching the web"). */
  activeLabel: string;
  /** Label once settled ("Thought for 4 seconds"). */
  doneLabel: string;
  rows: TraceRow[];
  /** How many rows have arrived (all by default). */
  visibleRows?: number;
  /** The search query, shown above the sources. */
  query?: string;
  /** A trailing note once settled, such as "+7 more". */
  moreLabel?: string;
  /** Controlled open state; leave out to open while working. */
  expanded?: boolean;
  /** Open at first, before the user toggles it (uncontrolled). */
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onRowPress?: (row: TraceRow, index: number) => void;
  /** Replaces the sparkle glyph in the header. */
  icon?: JSX.Element;
  /**
   * `toggle` (default): the header opens and closes the trace, and its chevron points down or up.
   * `go`: pressing the header goes somewhere else (`onExpandedChange` reports the press), so the
   * chevron points right and does not turn. An extension for the app, see PORTING.md.
   */
  chevron?: "toggle" | "go";
};

const TONES = ["bg-accent", "bg-orange", "bg-green"];

function SourceDot(props: { index: number }) {
  return (
    <View class={`size-3.5 shrink-0 items-center justify-center rounded-full ${TONES[props.index % 3] ?? ""}`}>
      <Icon glyph="globe" size={9} class="text-white" />
    </View>
  );
}

function Spinner() {
  return (
    <View
      class="size-3 shrink-0 rounded-full border-[1.5px] border-line-strong border-t-ink-2 animate-spin"
      style={{ animationDuration: 700, animationTimingFunction: "linear" }}
    />
  );
}

function Row(props: {
  row: TraceRow;
  index: number;
  variant: ThinkingVariant;
  spinning: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const m = createMotion({ enter: fadeUp({ duration: 320, delay: props.index * 120 }) });
  const content = (
    <>
      <If when={props.variant === "search"}>
        <SourceDot index={props.index} />
      </If>
      <If when={props.variant === "steps"}>
        <If when={props.spinning} else={<Icon glyph="check" size={14} class="text-ink-3" />}>
          <Spinner />
        </If>
      </If>
      <Text
        class={`min-w-0 shrink text-[12.5px] ${
          props.variant === "reasoning" ? "leading-relaxed text-ink-2" : "truncate font-medium text-ink"
        } ${props.variant === "search" ? "group-hover:underline" : ""}`}
      >
        {props.row.primary}
      </Text>
      <If when={props.row.secondary}>
        <Text class={`shrink-0 text-[11.5px] text-ink-3 ${props.row.mono ? "font-mono" : ""}`}>{props.row.secondary}</Text>
      </If>
      <If when={props.row.add !== undefined}>
        <Text class="shrink-0 font-mono text-[11px] tabular-nums">
          <Text class="text-green">{`+${props.row.add ?? 0}`}</Text>
          <Text> </Text>
          <Text class="text-red">{`−${props.row.del ?? 0}`}</Text>
        </Text>
      </If>
    </>
  );
  const rowClass = "min-h-7 w-full flex-row items-center gap-2 rounded-[6px] px-1.5 py-0.5";

  if (props.variant === "search" || props.variant === "coding") {
    return (
      <Button
        onPress={props.onPress}
        role={props.variant === "search" ? "link" : "button"}
        selected={props.selected}
        class={`group ${rowClass} transition-colors duration-150 ${props.selected ? "bg-inset" : "hover:bg-hover"}`}
        style={m.style}
      >
        {content}
      </Button>
    );
  }
  return (
    <View class={rowClass} style={m.style}>
      {content}
    </View>
  );
}

function DoneLabel(props: { text: string }) {
  const m = createMotion({ enter: fadeIn({ duration: 350 }) });
  return (
    <Text class="truncate text-[13px] font-medium text-ink-2" style={m.style}>
      {props.text}
    </Text>
  );
}

export function ThinkingState(props: ThinkingStateProps) {
  const manual = signal<boolean | null>(props.defaultExpanded ?? null);
  const selected = signal<number | null>(null);
  const variant = (): ThinkingVariant => props.variant ?? "steps";
  const expanded = () => props.expanded ?? manual() ?? props.working;
  const shown = () => props.rows.slice(0, props.visibleRows ?? props.rows.length);

  const toggle = () => {
    const next = !expanded();
    manual.set(next);
    props.onExpandedChange?.(next);
  };

  return (
    <View class="w-full max-w-[380px] flex-col">
      <Collapsible
        open={expanded()}
        reveal
        revealSpring={{ stiffness: 260, damping: 32 }}
        content={
          <View class="relative mt-1 ml-[5px] pl-4">
            <View class="absolute left-[3px] top-[-8px] bottom-[10px] w-px bg-line" />
            <View class="flex-col gap-1 py-1">
              <If when={props.query}>
                <View class="h-6 flex-row items-center gap-2 px-1.5">
                  <Icon glyph="search" size={14} class="text-ink-3" />
                  <Text class="text-[12.5px] text-ink-2">{props.query}</Text>
                </View>
              </If>
              <Each of={shown()} key={(row: TraceRow) => row.primary}>
                {(row, index) => (
                  <Row
                    row={row()}
                    index={index()}
                    variant={variant()}
                    spinning={props.working && index() === shown().length - 1}
                    selected={selected() === index()}
                    onPress={() => {
                      if (variant() === "coding") selected.set(selected() === index() ? null : index());
                      props.onRowPress?.(row(), index());
                    }}
                  />
                )}
              </Each>
              <If when={!props.working && props.moreLabel}>
                <Text class="px-1.5 text-[12px] text-ink-3">{props.moreLabel}</Text>
              </If>
            </View>
          </View>
        }
      >
        <Button
          onPress={toggle}
          expanded={expanded()}
          class="-mx-1.5 flex-row items-center gap-2 self-start rounded-control px-1.5 py-1 transition-colors duration-100 hover:bg-hover-2"
        >
          <View class={`transition-colors duration-200 ${props.working ? "text-ink-2" : "text-ink-3"}`}>
            {props.icon ?? <Icon glyph="sparkle" size={16} />}
          </View>
          <If
            when={props.working}
            else={
<DoneLabel text={props.doneLabel} />
            }
          >
            <Shimmer class="text-[13px] font-medium" duration={1400} boxClass="self-center">
              {props.activeLabel}
            </Shimmer>
          </If>
          <If when={props.chevron === "go"} else={<Icon glyph="chevronDown" size={14} rotate={expanded() ? 180 : 0} class="text-ink-3" />}>
            <View testID="thinking-go">
              <Icon glyph="chevronRight" size={14} class="text-ink-3" />
            </View>
          </If>
        </Button>
      </Collapsible>
    </View>
  );
}
