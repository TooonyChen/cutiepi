// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The inline SVG icons of the original components, as path data on a 24-point
// grid. The sidebar's icons come from a commercial set in the original, so
// those glyphs are drawn here from scratch in the same spirit.

export type Glyph = {
  /** SVG path data, drawn in order on a 24 x 24 grid. */
  readonly d: readonly string[];
  /** Filled instead of stroked. */
  readonly fill?: boolean;
};

function circle(cx: number, cy: number, r: number): string {
  return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
}

function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  return (
    `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}` +
    `h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`
  );
}

export const glyphs = {
  check: { d: ["M20 6L9 17l-5-5"] },
  x: { d: ["M18 6L6 18M6 6l12 12"] },
  chevronDown: { d: ["M6 9l6 6 6-6"] },
  chevronUp: { d: ["M18 15l-6-6-6 6"] },
  chevronLeft: { d: ["M15 18l-6-6 6-6"] },
  chevronRight: { d: ["M9 6l6 6-6 6"] },
  retry: { d: ["M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"] },
  sparkle: { d: ["M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z"], fill: true },
  search: { d: [circle(11, 11, 7), "M21 21l-4.3-4.3"] },
  globe: { d: [circle(12, 12, 9), "M3.5 12h17M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"] },
  copy: { d: [roundRect(9, 9, 12, 12, 2.5), "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"] },
  thumbUp: {
    d: [
      "M7 10v12M15 5.88L14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88z",
    ],
  },
  thumbDown: {
    d: [
      "M17 14V2M9 18.12L10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88z",
    ],
  },
  reply: { d: ["M9 10l-5 5 5 5", "M20 4v7a4 4 0 0 1-4 4H4"] },
  pencil: { d: ["M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"] },
  terminal: { d: ["M4 17l6-5-6-5M12 19h8"] },
  file: { d: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6"] },
  plus: { d: ["M12 5v14M5 12h14"] },
  clock: { d: [circle(12, 12, 9), "M12 7v5l3 2"] },
  ellipsis: { d: [circle(5, 12, 1.8), circle(12, 12, 1.8), circle(19, 12, 1.8)], fill: true },
  arrowUp: { d: ["M12 19V5M5 12l7-7 7 7"] },
  mic: { d: ["M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"] },
  clip: {
    d: [
      "m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48",
    ],
  },
  chart: { d: ["M4 20V10M10 20V4M16 20v-7M22 20H2"] },
  layers: { d: ["M12 2 2 7l10 5 10-5-10-5z", "M2 17l10 5 10-5M2 12l10 5 10-5"] },
  web: {
    d: [
      circle(12, 12, 10),
      "M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
    ],
  },

  // Sidebar glyphs, drawn for this port.
  home: { d: ["M3.5 10.2 12 3.5l8.5 6.7V19a1.5 1.5 0 0 1-1.5 1.5h-4.25v-5.75h-5.5v5.75H5A1.5 1.5 0 0 1 3.5 19z"] },
  userAdd: { d: [circle(9.5, 8, 3.75), "M2.75 20.5a6.75 6.75 0 0 1 13.5 0", "M19 8.5v6M16 11.5h6"] },
  compose: {
    d: ["M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13", "M17.6 3.9a1.9 1.9 0 0 1 2.7 2.7l-7.6 7.6-3.4.9.9-3.4z"],
  },
  popsicle: { d: ["M7.5 9a4.5 4.5 0 0 1 9 0v6.5a1.5 1.5 0 0 1-1.5 1.5H9a1.5 1.5 0 0 1-1.5-1.5z", "M12 17v4.5", "M10.5 9.5v4"] },
  sidebarLeft: { d: [roundRect(3, 4.5, 18, 15, 2.5), "M9 4.5v15", "M15.5 10l-2 2 2 2"] },
  sidebarRight: { d: [roundRect(3, 4.5, 18, 15, 2.5), "M9 4.5v15", "M13.5 10l2 2-2 2"] },
  gear: {
    d: [
      circle(12, 12, 3),
      circle(12, 12, 7.5),
      "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
    ],
  },
  menu: { d: ["M4 7h16M4 12h16M4 17h16"] },
  list: { d: ["M9 6h11M9 12h11M9 18h11", "M4.5 6h.01M4.5 12h.01M4.5 18h.01"] },
  book: { d: ["M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z", "M13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13z"] },
  expand: { d: ["M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"] },
  shrink: { d: ["M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4"] },
  stop: { d: [roundRect(6, 6, 12, 12, 2)] },
  pause: { d: ["M9 5v14M15 5v14"] },
  browser: { d: [roundRect(3, 4.5, 18, 15, 2.5), "M3 9h18", "M6 6.8h.01M8.5 6.8h.01"] },
  activity: { d: ["M3 12h4l2.5-6 5 12 2.5-6H21"] },
  signOut: { d: ["M10 20.5H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2h4", "M15.5 16.5 20 12l-4.5-4.5M20 12H9.5"] },
  send: { d: ["M21 3 10.5 13.5", "M21 3l-6.5 18-4-7.5L3 9.5z"] },
  bell: { d: ["M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z", "M10 21h4"] },
  model: { d: [roundRect(6, 6, 12, 12, 2), roundRect(9.5, 9.5, 5, 5, 1), "M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"] },
} satisfies Record<string, Glyph>;

export type GlyphName = keyof typeof glyphs;
