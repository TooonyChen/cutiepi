// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Reveals characters quickly, like a real token stream. The leading edge fades
// in (the original also blurs it; NSH text spans take no filter), and the caret
// stays solid while streaming, then blinks once the text settles. It inherits
// typography from its context, so it drops into any text surface.

import { Easing, Text, View, cleanup, createAnimatedValue, effect, signal, token, untracked } from "nsh";

export type StreamTextProps = {
  text: string;
  /** Characters revealed per tick: higher is faster. */
  charsPerTick?: number;
  /** Interval between reveals, in milliseconds. */
  tickMs?: number;
  /** How many trailing characters carry the soft edge. */
  blurTail?: number;
  /** Render the caret (solid while streaming, blinks once idle). */
  caret?: boolean;
  /** Caret height in points (the original uses 1.05em). */
  caretHeight?: number;
  /** The text colour, a theme token ("ink" by default). The fading tail is
   * this colour at lower alpha: NSH cannot mix with currentColor in `color`. */
  tone?: "ink" | "ink-2" | "ink-3" | "accent-ink";
  /** Text classes (size, weight, leading). */
  class?: string;
  /** Fires each tick: useful for re-anchoring UI to reflowing text. */
  onProgress?: () => void;
  /** Fires once the full string is shown. */
  onDone?: () => void;
};

// The original masks the tail with linear-gradient(to right, black 20%, black / 0.2).
function tailAlpha(index: number, length: number): number {
  const p = (index + 0.5) / length;
  return p < 0.2 ? 1 : 1 - (0.8 * (p - 0.2)) / 0.8;
}

// token() gives #rrggbbaa; scale its alpha.
function withAlpha(hex: string, alpha: number): string {
  const base = hex.length >= 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1;
  const a = Math.round(base * alpha * 255)
    .toString(16)
    .padStart(2, "0");
  return `${hex.slice(0, 7)}${a}`;
}

export function StreamText(props: StreamTextProps) {
  const count = signal(0);
  const blink = createAnimatedValue(1);

  effect(() => {
    const text = props.text;
    const per = props.charsPerTick ?? 2;
    const tick = props.tickMs ?? 9;
    untracked(() => count.set(0));
    if (text.length === 0) {
      untracked(() => props.onDone?.());
      return;
    }
    let i = 0;
    const id = setInterval(() => {
      i = Math.min(i + per, text.length);
      count.set(i);
      props.onProgress?.();
      if (i >= text.length) {
        clearInterval(id);
        props.onDone?.();
      }
    }, tick);
    return () => clearInterval(id);
  });

  const streaming = () => count() < props.text.length;

  effect(() => {
    if (streaming()) {
      void blink.stop();
      blink.set(1);
    } else {
      // caret-blink: 1s step-end, visible for the first half.
      const step = Easing.steps(1, "end");
      void blink.keyframes(
        [
          { offset: 0, value: 1, easing: step },
          { offset: 0.5, value: 0, easing: step },
          { offset: 1, value: 1 },
        ],
        { duration: 1000, iterations: "infinite" },
      );
    }
  });
  cleanup(() => void blink.stop());

  const color = () => token(props.tone ?? "ink");
  const shown = () => props.text.slice(0, count());
  const split = () => (streaming() ? Math.max(0, shown().length - (props.blurTail ?? 6)) : shown().length);
  const tail = () => Array.from(shown().slice(split()));

  return (
    <Text class={props.class} style={{ color: color() }}>
      {shown().slice(0, split())}
      {tail().map((ch, i, all) => (
        <Text style={{ color: withAlpha(color(), tailAlpha(i, all.length)) }}>
          {ch}
        </Text>
      ))}
      {props.caret === false ? null : (
        <View
          accessibilityElementsHidden
          class="ml-[1.5px] w-[2px] rounded-[1px]"
          style={{ height: props.caretHeight ?? 15, opacity: blink, verticalAlign: "text-bottom", backgroundColor: color() }}
        />
      )}
    </Text>
  );
}
