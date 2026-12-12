// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The originals draw inline SVG. NSH has no SVG element, so a Canvas replays the
// same path data; it strokes in "currentColor", so text-* classes on the icon
// or a parent colour it and hover/group states recolour it natively.

import { Canvas, Path2D, Text, platform } from "nsh";
import { glyphs, type Glyph, type GlyphName } from "./icons";

export type IconProps = {
  glyph: GlyphName | Glyph;
  /** Box size in points (the 24-point grid is scaled to it). */
  size?: number;
  /** Stroke width on the 24-point grid, as the SVG's strokeWidth. */
  strokeWidth?: number;
  /** Degrees; animates with a 300ms transform transition. */
  rotate?: number;
  class?: string;
};

// A terminal draws no canvas; these characters stand in for the glyphs so
// icon-only controls stay visible and pressable there.
const TERMINAL: Partial<Record<GlyphName, string>> = {
  check: "\u2713",
  x: "\u00d7",
  chevronDown: "v",
  chevronUp: "^",
  chevronLeft: "<",
  chevronRight: ">",
  plus: "+",
  search: "/",
  retry: "\u21bb",
  arrowUp: "\u2191",
  ellipsis: "\u2026",
  sparkle: "*",
  sidebarLeft: "[",
  sidebarRight: "]",
  mic: "m",
  copy: "c",
};

export function Icon(props: IconProps) {
  if (platform.idiom === "terminal") {
    const ch = typeof props.glyph === "string" ? (TERMINAL[props.glyph] ?? "\u00b7") : "\u00b7";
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
        const g = glyph();
        const s = size() / 24;
        cx.scale(s, s);
        cx.lineWidth = props.strokeWidth ?? 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.fillStyle = "currentColor";
        cx.strokeStyle = "currentColor";
        for (const d of g.d) {
          const path = new Path2D(d);
          if (g.fill) cx.fill(path);
          else cx.stroke(path);
        }
      }}
    />
  );
}
