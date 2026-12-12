// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Pixel-grid loader for long-running work, paired with a shimmering label and
// a live elapsed timer in mono tabular figures.
//   drive: square cells, a chevron wavefront driving right; the 650ms cycle is
//          shorter than the sweep, so two fronts are always in flight
//   dots:  the same wavefront, round cells
//   orbit: a comet lapping the grid's perimeter
// Reduced motion leaves the grid dim; the timer still ticks.

import { Text, View, cleanup, createMotion, signal } from "nsh";
import { Shimmer } from "./Shimmer";

export type LoadingVariant = "drive" | "dots" | "orbit";

const chevron = Array.from({ length: 9 }, (_, i) => {
  const r = Math.floor(i / 3);
  const c = i % 3;
  return (c + Math.abs(r - 1)) * 90;
});

const ORBIT_ORDER = [0, 1, 2, 5, 8, 7, 6, 3];
const orbit = Array.from({ length: 9 }, (_, i) => {
  const k = ORBIT_ORDER.indexOf(i);
  return k === -1 ? null : k * 110;
});

const PATTERNS: Record<LoadingVariant, { delays: (number | null)[]; dur: number; round: boolean }> = {
  drive: { delays: chevron, dur: 650, round: false },
  dots: { delays: chevron, dur: 650, round: true },
  orbit: { delays: orbit, dur: 950, round: false },
};

function Cell(props: { delay: number | null; dur: number; round: boolean }) {
  // pixel-on: a brighten plateau between 18% and 42% of the cycle.
  const m = createMotion({ initial: { opacity: props.delay === null ? 0.07 : 0.15 } });
  if (props.delay !== null) {
    void m.play({
      keyframes: [
        { opacity: 0.15, offset: 0 },
        { opacity: 1, offset: 0.18 },
        { opacity: 1, offset: 0.42 },
        { opacity: 0.15, offset: 0.62 },
        { opacity: 0.15, offset: 1 },
      ],
      duration: props.dur,
      delay: props.delay,
      easing: "easeInOut",
      iterations: "infinite",
    });
  }
  cleanup(() => m.stop());
  return <View class={`size-[4px] bg-ink ${props.round ? "rounded-full" : "rounded-[1px]"}`} style={{ opacity: m.opacity }} />;
}

export function LoaderGrid(props: { variant?: LoadingVariant }) {
  const pattern = () => PATTERNS[props.variant ?? "drive"];
  return (
    <View accessibilityElementsHidden class="shrink-0 flex-col gap-[1.5px]">
      {[0, 1, 2].map((r) => (
        <View class="flex-row gap-[1.5px]">
          {pattern()
            .delays.slice(r * 3, r * 3 + 3)
            .map((delay) => (
              <Cell delay={delay} dur={pattern().dur} round={pattern().round} />
            ))}
        </View>
      ))}
    </View>
  );
}

export function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${(seconds % 60).toFixed(1)}s`;
}

export type LoadingStateProps = {
  label: string;
  variant?: LoadingVariant;
  /** Seconds elapsed. Leave out to count from when the loader appears. */
  elapsed?: number;
};

export function LoadingState(props: LoadingStateProps) {
  const ticks = signal(0);
  const timer = setInterval(() => ticks.update((t) => t + 1), 100);
  cleanup(() => clearInterval(timer));
  const seconds = () => props.elapsed ?? ticks() / 10;

  return (
    <View
      role="progressbar"
      accessibilityLabel={props.label}
      class="flex-row items-center gap-2.5 self-start"
    >
      <LoaderGrid variant={props.variant ?? "drive"} />
      <Shimmer class="text-[13px] font-medium" duration={1400} boxClass="self-center">
        {props.label}
      </Shimmer>
      <Text class="font-mono text-[12px] text-ink-3 tabular-nums">{formatElapsed(seconds())}</Text>
    </View>
  );
}
