// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// An agent run as compact rows: tool calls with inline chips, then file-diff
// chips summarising the edits. Hovering a row swaps its icon for a chevron;
// every row opens to show what the tool did, and hovering a file chip shows
// its diff. The original reveals rows on a timer; here the caller passes the
// steps that have happened.

import type { JSX } from "nsh";
import { Text, View, createMotion, signal } from "nsh";
import { Button, Collapsible, HoverCard } from "nsh/base";
import { fadeIn, fadeUp, popIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type ToolKind = "think" | "write" | "run" | "read";

export type ToolDetailLine = { text: string; tone?: "add" };

export type ToolStep = {
  /** Keeps the row (and whether it is open) when labels repeat; the label when left out. */
  key?: string;
  kind: ToolKind;
  label: string;
  /** Empty: no chip; the row is its icon, its label and a chevron at the end (an extension for the app, see PORTING.md). */
  chip: string;
  /** The chip is a file name or a command. */
  mono?: boolean;
  /** The detail lines are code. */
  detailMono?: boolean;
  detail: ToolDetailLine[];
  /** Shown in place of the kind's icon: a turning loader while it runs, a mark once it failed or stopped. */
  status?: "running" | "failed" | "stopped";
};

export type ToolDiff = { file: string; add: number; del: number };

export type ToolDiffLine = { text: string; tone: "add" | "del" | "ctx" };

export type ToolChipsLabels = { header: string; more: string };

export type ToolChipsProps = {
  steps: ToolStep[];
  /** File chips under the steps; leave out while the run is in progress. */
  diffs?: ToolDiff[];
  /** Lines of each file's diff, shown when its chip is hovered. */
  diffLines?: Record<string, ToolDiffLine[]>;
  labels: ToolChipsLabels;
  defaultOpen?: boolean;
  /** Extensions for the app (PORTING.md): as wide as the conversation's column instead of 320pt. */
  wide?: boolean;
  /** A step of the run is still in progress: a turning loader beside the header. */
  working?: boolean;
  /** What an open row shows, in place of its detail lines (the task page's code blocks); made only while it is open. */
  renderDetail?: (step: ToolStep) => JSX.Element;
  onOpenChange?: (open: boolean) => void;
  onToggleRow?: (label: string, open: boolean) => void;
  onDiffPress?: (file: string) => void;
  onMorePress?: () => void;
};

const ICONS: Record<ToolKind, GlyphName> = { think: "sparkle", write: "pencil", run: "terminal", read: "file" };

/** The row's icon: its kind's, or its status where it has one (an extension for the app, see PORTING.md). */
function KindIcon(props: { step: ToolStep }) {
  const kind = <Icon glyph={ICONS[props.step.kind]} size={13} />;
  const stopped = (
    <If when={props.step.status === "stopped"} else={kind}>
      <Icon glyph="stepStopped" size={13} class="text-orange" />
    </If>
  );
  const failed = (
    <If when={props.step.status === "failed"} else={stopped}>
      <Icon glyph="stepFailed" size={13} class="text-red" />
    </If>
  );
  return (
    <If when={props.step.status === "running"} else={failed}>
      <View class="animate-spin" style={{ animationDuration: 900, animationTimingFunction: "linear" }} testID="step-running">
        <Icon glyph="loader" size={13} />
      </View>
    </If>
  );
}

function StepRow(props: { step: ToolStep; open: boolean; onToggle: () => void; renderDetail?: (step: ToolStep) => JSX.Element }) {
  const chipped = () => props.step.chip !== "";
  const m = createMotion({ enter: fadeUp({ duration: 300 }) });
  return (
    <View style={m.style}>
      <Collapsible
        open={props.open}
        reveal
        content={
          <If
            when={props.renderDetail}
            else={
              <View class="mb-1 ml-2 mt-0.5 flex-col gap-0.5 border-l border-line py-0.5 pl-3.5">
                {props.step.detail.map((line) => (
                  <Text
                    class={`truncate text-[11.5px] leading-[1.6] ${props.step.detailMono ? "font-mono" : ""} ${
                      line.tone === "add" ? "text-green" : "text-ink-2"
                    }`}
                  >
                    {line.text}
                  </Text>
                ))}
              </View>
            }
          >
            {/* Made only while the row is open: a long run would otherwise build every step's detail. */}
            <If when={props.open}>
              <View class="mb-1 ml-2 mt-0.5 flex-col gap-2.5 border-l border-line py-1 pl-3.5">{props.renderDetail?.(props.step)}</View>
            </If>
          </If>
        }
      >
        <Button
          onPress={props.onToggle}
          expanded={props.open}
          testID={props.step.key ? `step-row-${props.step.key}` : undefined}
          class="group/row -mx-[3px] h-7 min-w-0 flex-row items-center gap-2 rounded-control px-[3px] transition-colors duration-100 hover:bg-hover-2"
        >
          <View class="relative size-4 shrink-0 items-center justify-center text-ink-3">
            {/* With a chip, hovering swaps the icon for the chevron; without one the chevron is at the end. */}
            <View class={`transition-opacity duration-100 ${chipped() ? `group-hover/row:opacity-0 ${props.open ? "opacity-0" : ""}` : ""}`}>
              <KindIcon step={props.step} />
            </View>
            <If when={chipped()}>
              <View
                class={`absolute transition-opacity duration-150 group-hover/row:opacity-100 ${props.open ? "opacity-100" : "opacity-0"}`}
              >
                <Icon glyph="chevronDown" size={12} rotate={props.open ? 0 : -90} />
              </View>
            </If>
          </View>
          <Text class={`text-[12.5px] font-medium text-ink ${chipped() ? "shrink-0" : "min-w-0 flex-1 truncate"}`}>{props.step.label}</Text>
          <If
            when={chipped()}
            else={
              <View class="shrink-0 text-ink-3">
                <Icon glyph="chevronDown" size={12} rotate={props.open ? 0 : -90} />
              </View>
            }
          >
            <View
              class={`h-[22px] min-w-0 flex-1 flex-row items-center rounded-chip bg-field px-1.5 ${shadow.hairline} transition-colors duration-100 hover:bg-hover-2`}
            >
              <Text class={`truncate text-[11.5px] text-ink-2 ${props.step.mono ? "font-mono" : ""}`}>{props.step.chip}</Text>
            </View>
          </If>
        </Button>
      </Collapsible>
    </View>
  );
}

function DiffPreview(props: { diff: ToolDiff; lines: ToolDiffLine[] }) {
  return (
    <View class="w-72 overflow-hidden">
      <View class="flex-row items-center justify-between border-b border-line px-2.5 py-1.5">
        <Text class="min-w-0 truncate font-mono text-[11px] text-ink-2">{props.diff.file}</Text>
        <Text class="shrink-0 font-mono text-[11px] tabular-nums">
          <Text class="text-green">{`+${props.diff.add}`}</Text>
          {props.diff.del > 0 ? <Text class="text-red">{` −${props.diff.del}`}</Text> : null}
        </Text>
      </View>
      <View class="py-1">
        {props.lines.map((line) => (
          <View
            class={`flex-row gap-2 px-2.5 ${
              line.tone === "add" ? "bg-green-tint text-green" : line.tone === "del" ? "bg-red-tint text-red" : "text-ink-2"
            }`}
          >
            <Text class="w-3 shrink-0 font-mono text-[11px] leading-[19.8px]">
              {line.tone === "add" ? "+" : line.tone === "del" ? "−" : " "}
            </Text>
            <Text class="min-w-0 truncate font-mono text-[11px] leading-[19.8px]">{line.text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function DiffChip(props: { diff: ToolDiff; index: number; lines: ToolDiffLine[]; onPress: () => void }) {
  const m = createMotion({ enter: popIn({ duration: 250, delay: props.index * 80 }) });
  return (
    <HoverCard
      openDelay={0}
      closeDelay={100}
      placement="bottom"
      align="start"
      offset={6}
      margin={12}
      popupClass={`rounded-[10px] bg-surface ${shadow.overlay} transition-all duration-150 ease-out-strong`}
      popupStartingClass="opacity-0 scale-95"
      popupEndingClass="opacity-0 scale-95"
      trigger={
        <Button
          onPress={props.onPress}
          accessibilityLabel={`Show diff for ${props.diff.file}`}
          class={`h-7 max-w-full flex-row items-center gap-2 rounded-chip bg-surface px-2 ${shadow.btn} transition-colors duration-100 hover:bg-hover`}
          style={m.style}
        >
          <Text class="min-w-0 truncate font-mono text-[11.5px] text-ink">{props.diff.file}</Text>
          <Text class="shrink-0 font-mono text-[11.5px] tabular-nums text-green">{`+${props.diff.add}`}</Text>
          {props.diff.del > 0 ? (
            <Text class="shrink-0 font-mono text-[11.5px] tabular-nums text-red">{`−${props.diff.del}`}</Text>
          ) : null}
        </Button>
      }
    >
      <DiffPreview diff={props.diff} lines={props.lines} />
    </HoverCard>
  );
}

function More(props: { label: string; delay: number; onPress?: () => void }) {
  const m = createMotion({ enter: fadeIn({ duration: 300, delay: props.delay }) });
  return (
    <Button
      onPress={() => props.onPress?.()}
      class="h-7 items-center justify-center rounded-chip px-1.5 text-ink-3 transition-colors duration-100 hover:text-ink-2"
      style={m.style}
    >
      <Text class="font-mono text-[11.5px] hover:underline">{props.label}</Text>
    </Button>
  );
}

export function ToolChips(props: ToolChipsProps) {
  const open = signal(props.defaultOpen ?? true);
  const openRows = signal<Record<string, boolean>>({});

  return (
    <View class={`w-full pb-1 ${props.wide ? "max-w-[620px]" : "max-w-[320px]"}`}>
      <Collapsible
        open={open()}
        reveal
        content={
          <View class="-mx-1 px-1.5 pb-1">
            <View class="mt-1.5 flex-col gap-1">
              <Each of={props.steps} key={(s: ToolStep) => s.key ?? s.label}>
                {(step) => (
                  <StepRow
                    step={step()}
                    {...(props.renderDetail ? { renderDetail: props.renderDetail } : {})}
                    open={openRows()[step().key ?? step().label] ?? false}
                    onToggle={() => {
                      const key = step().key ?? step().label;
                      const next = !(openRows()[key] ?? false);
                      openRows.set({ ...openRows(), [key]: next });
                      props.onToggleRow?.(step().label, next);
                    }}
                  />
                )}
              </Each>
            </View>
            {props.diffs && props.diffs.length > 0 ? (
              <View class="mt-2.5 flex-row flex-wrap gap-1.5 border-t border-line pt-2.5">
                {props.diffs.map((d, i) => (
                  <DiffChip
                    diff={d}
                    index={i}
                    lines={props.diffLines?.[d.file] ?? []}
                    onPress={() => props.onDiffPress?.(d.file)}
                  />
                ))}
                <More label={props.labels.more} delay={(props.diffs?.length ?? 0) * 80} onPress={props.onMorePress} />
              </View>
            ) : null}
          </View>
        }
      >
        <Button
          onPress={() => {
            const next = !open();
            open.set(next);
            props.onOpenChange?.(next);
          }}
          expanded={open()}
          class="-mx-1.5 flex-row items-center gap-1.5 self-start rounded-control px-1.5 py-1 text-ink-2 transition-colors duration-100 hover:bg-hover-2"
        >
          <Icon glyph="chevronDown" size={12} rotate={open() ? 0 : -90} />
          <If when={props.working}>
            <View class="animate-spin" style={{ animationDuration: 900, animationTimingFunction: "linear" }} testID="run-working">
              <Icon glyph="loader" size={12} />
            </View>
          </If>
          <Text class="text-[12.5px] tabular-nums">{props.labels.header}</Text>
        </Button>
      </Collapsible>
    </View>
  );
}
