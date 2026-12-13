// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The originals draw inline SVG. Here every icon is a lucide node (components/icons.ts),
// drawn on a Canvas with shadcn-nsh's `drawIcon`; it strokes in "currentColor", so text-*
// classes on the icon or a parent colour it and hover/group states recolour it natively.
// One stroke for the whole app: ICON_STROKE on lucide's 24-unit grid.

import { Canvas, Path2D, Text, platform } from "nsh";
import { drawIcon, type IconCanvas } from "../lib/ui/icons";
import { FILLED, glyphs, type Glyph, type GlyphName } from "./icons";

/** The app's one stroke, on lucide's 24-unit grid (lucide's own is 2). */
export const ICON_STROKE = 1.75;

export type IconProps = {
  glyph: GlyphName | Glyph;
  /** Box size in points (the 24-point grid is scaled to it). */
  size?: number;
  /** Degrees; animates with a 300ms transform transition. */
  rotate?: number;
  class?: string;
};

// A terminal draws no canvas; these characters stand in for the glyphs so
// icon-only controls stay visible and pressable there.
const TERMINAL: Partial<Record<GlyphName, string>> = {
  check: "✓",
  x: "×",
  chevronDown: "v",
  chevronUp: "^",
  chevronLeft: "<",
  chevronRight: ">",
  plus: "+",
  search: "/",
  retry: "↻",
  arrowUp: "↑",
  ellipsis: "…",
  sparkle: "*",
  sidebarLeft: "[",
  sidebarRight: "]",
  mic: "m",
  copy: "c",
};

/** SVG path data parsed once per `d` (an icon is redrawn whenever it lays out). */
const parsed = new Map<string, Path2D>();
const pathOf = (d: string): Path2D => {
  let path = parsed.get(d);
  if (!path) {
    path = new Path2D(d);
    parsed.set(d, path);
  }
  return path;
};

export function Icon(props: IconProps) {
  if (platform.idiom === "terminal") {
    const ch = typeof props.glyph === "string" ? (TERMINAL[props.glyph] ?? "·") : "·";
    return <Text class={`shrink-0 ${props.class ?? ""}`}>{ch}</Text>;
  }
  const glyph = (): Glyph => (typeof props.glyph === "string" ? glyphs[props.glyph] : props.glyph);
  const size = () => props.size ?? 16;
  return (
    <Canvas
      accessibilityElementsHidden
      class={`shrink-0 transition-transform duration-300 ${props.class ?? ""}`}
      style={{ width: size(), height: size(), rotate: `${props.rotate ?? 0}deg` }}
      draw={(cx) => {
        const s = size() / 24;
        cx.scale(s, s);
        cx.lineWidth = ICON_STROKE;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.fillStyle = "currentColor";
        cx.strokeStyle = "currentColor";
        const filled = typeof props.glyph === "string" && FILLED.has(props.glyph);
        drawIcon(glyph(), cx as unknown as IconCanvas<Path2D>, { fill: filled, path: pathOf });
      }}
    />
  );
}
