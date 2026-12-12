// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A single hover layer that glides between the rows of a menu. The original
// measures rows with getBoundingClientRect on mouseover; here each row reports
// its frame with onLayout and the layer moves by a native animated translateY
// (an animated `top` only applies to sticky views in NSH).

import type { JSX } from "nsh";
import { View, createAnimatedValue, signal } from "nsh";
import { ease } from "../theme/tokens";

type Frame = { y: number; height: number };

export type Glide = {
  /** Props for a row: spread onto each pressable row of the menu. */
  row: (key: string) => {
    onLayout: (e: { bounds: { origin: { y: number }; size: { height: number } } }) => void;
    onMouseEnter: () => void;
  };
  /** Moves the layer to a row from code (keyboard navigation). */
  moveTo: (key: string) => void;
  /** Hides the layer: give it to the menu's onMouseLeave. */
  leave: () => void;
  /** The layer itself: render it as the first child of the rows' container. */
  Highlight: (props: { class?: string }) => JSX.Element;
};

/**
 * The rows must be direct children of one container without padding, so
 * their frames and the layer's absolute position share an origin.
 */
export function createGlide(): Glide {
  const top = createAnimatedValue(0);
  const height = signal(0);
  const visible = signal(false);
  const frames = new Map<string, Frame>();

  const moveTo = (key: string) => {
    const frame = frames.get(key);
    if (!frame) return;
    if (visible()) void top.timing(frame.y, { duration: 220, easing: ease.outStrong });
    else top.set(frame.y);
    height.set(frame.height);
    visible.set(true);
  };

  return {
    row: (key) => ({
      onLayout: (e) => {
        frames.set(key, { y: e.bounds.origin.y, height: e.bounds.size.height });
      },
      onMouseEnter: () => moveTo(key),
    }),
    moveTo,
    leave: () => visible.set(false),
    Highlight: (props) => (
      <View
        accessibilityElementsHidden
        class={`pointer-events-none absolute inset-x-0 ${props.class ?? "rounded-[8px] bg-hover"}`}
        style={{
          top: 0,
          transform: [{ translateY: top }],
          height: height(),
          opacity: visible() ? 1 : 0,
          transitionProperty: "opacity",
          transitionDuration: 150,
        }}
      />
    ),
  };
}
