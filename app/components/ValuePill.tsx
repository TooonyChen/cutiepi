// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// An inline value badge: a date, a name or a count set off in prose. The
// original rings tinted tones with color-mix(currentTone 28%, transparent); a
// 1pt border in the tone at 30% alpha draws the same edge here.

import { Text, View } from "nsh";
import { shadow } from "../theme/tokens";

export type ValueTone = "neutral" | "green" | "orange" | "red" | "accent";

const TONES: Record<ValueTone, string> = {
  neutral: `bg-field text-ink-2 ${shadow.hairline}`,
  green: "bg-green-tint text-green border border-green/30",
  orange: "bg-orange-tint text-orange border border-orange/30",
  red: "bg-red-tint text-red border border-red/30",
  accent: "bg-accent-tint text-accent-ink border border-accent/30",
};

export function ValuePill(props: { children: string; tone?: ValueTone }) {
  return (
    <View class={`mx-0.5 self-start rounded-full px-1.5 align-middle ${TONES[props.tone ?? "neutral"]}`}>
      <Text class="text-[12px] font-medium leading-[20px]">{props.children}</Text>
    </View>
  );
}
