// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A framed picture of the agent's screen with a caption. The original shows a
// still capture; here the picture is a slot, so the host can put a live video
// view (or an image) in it. Hovering dims the frame and offers "Open".

import type { JSX } from "nsh";
import { Text, View, createMotion } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { fadeUp } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Button } from "./Button";

/** Who drives the screen: the agent, or the person after taking over. */
export type ScreenControl = {
  owner: "agent" | "you";
  /** "The agent has control" / "You have control". */
  label: string;
  /** "Take over" / "Hand back". */
  action: string;
  onToggle?: () => void;
};

export type AgentScreenProps = {
  /** A bar above the picture saying who has control, with a button to switch. */
  control?: ScreenControl;
  /** The picture: any element, sized to fill the frame. */
  children?: JSX.Element;
  caption: string;
  /** Width over height of the frame (the original's capture: 2964 / 1856). */
  aspect?: number;
  openLabel?: string;
  onOpen?: () => void;
};

export function AgentScreen(props: AgentScreenProps) {
  const m = createMotion({ enter: fadeUp({ duration: 380 }) });
  return (
    <View class="w-full max-w-[340px]" style={m.style}>
      {props.control ? (
        <View class={`mb-2.5 h-9 flex-row items-center justify-between gap-2 rounded-control bg-surface pl-2.5 pr-1 ${shadow.hairline}`}>
          <View class="min-w-0 flex-row items-center gap-2">
            <View class={`size-2 rounded-full ${props.control.owner === "agent" ? "bg-accent" : "bg-green"}`} />
            <Text class="min-w-0 truncate text-[12.5px] font-medium text-ink-2">{props.control.label}</Text>
          </View>
          <Button
            variant={props.control.owner === "agent" ? "primary" : "secondary"}
            size="xs"
            label={props.control.action}
            onPress={() => props.control?.onToggle?.()}
          />
        </View>
      ) : null}
      <BaseButton
        onPress={() => props.onOpen?.()}
        accessibilityLabel={props.caption}
        class={`group/screen relative w-full overflow-hidden rounded-window bg-inset ${shadow.card} transition-shadow duration-150 hover:shadow-raised dark:hover:shadow-raised-dark`}
        style={{ aspectRatio: props.aspect ?? 2964 / 1856 }}
      >
        <View class="absolute inset-0 overflow-hidden bg-inset">{props.children}</View>
        <View class="absolute inset-0 items-center justify-center bg-[rgba(17,19,24,0)] transition-colors duration-150 group-hover/screen:bg-[rgba(17,19,24,0.18)]">
          <View class="translate-y-1 opacity-0 transition duration-150 group-hover/screen:translate-y-0 group-hover/screen:opacity-100">
            <Button variant="accent" size="sm" label={props.openLabel ?? "Open"} onPress={() => props.onOpen?.()} />
          </View>
        </View>
      </BaseButton>
      <Text class="mt-2.5 truncate px-0.5 text-[13px] font-medium text-ink">{props.caption}</Text>
    </View>
  );
}
