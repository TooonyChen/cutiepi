// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The agent's screen as a block of the conversation: a bar saying who has
// control (with an expand button and a pill to take over or hand back), the
// framed picture, and a caption. The original shows a still capture in a side
// panel; here the picture is a slot, so the host puts a live view in it.

import type { JSX } from "nsh";
import { Text, View, createMotion } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { fadeUp } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Button } from "./Button";
import { Icon } from "./Icon";

export type AgentScreenProps = {
  /** The picture: any element, sized to fill the frame. */
  children?: JSX.Element;
  caption?: string;
  /** "cutiepi 在操作" / "你在操作，cutiepi 已暂停". */
  controlLabel: string;
  /** The pill's label: take over, or hand back. */
  action: string;
  /** The pill is the accent one (the user holds the browser and should hand it back). */
  actionAccent?: boolean;
  onAction?: () => void;
  expanded?: boolean;
  expandLabel: string;
  onExpand?: () => void;
  /** Width over height of the frame. */
  aspect?: number;
  /** Fill the parent (the full-window view) instead of keeping the aspect. */
  fill?: boolean;
};

export function AgentScreen(props: AgentScreenProps) {
  const m = createMotion({ enter: fadeUp({ duration: 380 }) });
  return (
    <View class={`w-full ${props.fill ? "min-h-0 flex-1" : ""}`} style={m.style}>
      <View class="mb-2.5 h-9 flex-row items-center justify-between gap-2">
        <Text class="min-w-0 truncate text-[13px] text-ink-2">{props.controlLabel}</Text>
        <View class="flex-row items-center gap-1.5">
          <BaseButton
            onPress={() => props.onExpand?.()}
            accessibilityLabel={props.expandLabel}
            class="size-8 items-center justify-center rounded-control text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink"
          >
            <Icon glyph={props.expanded ? "shrink" : "expand"} size={15} strokeWidth={1.8} />
          </BaseButton>
          <Button
            variant={props.actionAccent ? "accent" : "secondary"}
            size="sm"
            label={props.action}
            class="h-[30px] px-3.5"
            onPress={() => props.onAction?.()}
          />
        </View>
      </View>
      <View
        class={`relative w-full overflow-hidden rounded-window bg-inset ${shadow.card} ${props.fill ? "min-h-0 flex-1" : ""}`}
        style={props.fill ? {} : { aspectRatio: props.aspect ?? 16 / 9 }}
      >
        <View class="absolute inset-0 overflow-hidden bg-inset">{props.children}</View>
      </View>
      {props.caption ? <Text class="mt-2.5 truncate px-0.5 text-[13px] font-medium text-ink">{props.caption}</Text> : null}
    </View>
  );
}
