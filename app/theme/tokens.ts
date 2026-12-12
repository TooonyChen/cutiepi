// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The colour, radius and font tokens live in theme.json; the shadows, radii and
// easings in nsh.json's "tailwind" block. This module holds what TSX needs to
// name them consistently.

import "./fonts/Inter-Regular.woff2";
import "./fonts/Inter-Medium.woff2";
import "./fonts/Inter-SemiBold.woff2";
import "./fonts/JetBrainsMono-Regular.woff2";
import "./fonts/JetBrainsMono-Medium.woff2";

// Box shadows cannot read theme tokens, so each elevation has a light and a
// dark Tailwind shadow and the pair switches with the appearance.
export const shadow = {
  hairline: "shadow-hairline dark:shadow-hairline-dark",
  btn: "shadow-btn dark:shadow-btn-dark",
  card: "shadow-card dark:shadow-card-dark",
  raised: "shadow-raised dark:shadow-raised-dark",
  overlay: "shadow-overlay dark:shadow-overlay-dark",
  insetField: "shadow-inset-field dark:shadow-inset-field-dark",
} as const;

// The foundation's body text: Inter at 14px with a slight negative tracking.
// Its font-feature-settings ("cv11", "ss01") are left out: on the web target
// explicit feature settings make ShaderEffect draw its text smaller, and the
// live site does not show those alternates either.
export const baseText = "font-sans text-[14px] text-ink tracking-[-0.01em]";

// Strong curves from the foundation; the built-in ones are too weak.
export const ease = {
  outStrong: [0.23, 1, 0.32, 1] as [number, number, number, number],
  inOutStrong: [0.77, 0, 0.175, 1] as [number, number, number, number],
  link: [0.16, 1, 0.3, 1] as [number, number, number, number],
  slide: [0.22, 1, 0.36, 1] as [number, number, number, number],
};
