// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The foundation's shared keyframes (fade-up, pop-in, fade-in) as NSH motion
// specs, so every component enters the same way.

import type { MotionSpec } from "nsh";
import { ease } from "./tokens";

type Timing = { delay?: number; duration?: number };

export function fadeUp(t: Timing = {}): MotionSpec {
  return {
    keyframes: { opacity: [0, 1], translateY: [8, 0] },
    duration: t.duration ?? 320,
    delay: t.delay ?? 0,
    easing: ease.outStrong,
  };
}

export function popIn(t: Timing = {}): MotionSpec {
  return {
    keyframes: { opacity: [0, 1], scale: [0.95, 1] },
    duration: t.duration ?? 250,
    delay: t.delay ?? 0,
    easing: ease.outStrong,
  };
}

export function fadeIn(t: Timing = {}): MotionSpec {
  return {
    keyframes: { opacity: [0, 1] },
    duration: t.duration ?? 300,
    delay: t.delay ?? 0,
    easing: "easeOut",
  };
}
