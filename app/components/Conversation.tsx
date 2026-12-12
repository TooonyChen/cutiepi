// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The conversation column of the Beautiful UI demo app, as one continuous
// thread: a centred column of turns (the user's bubble on the right, the
// assistant's text, status lines and inline cards below it, date separators
// between days) that scrolls under a composer pinned to the bottom, behind a
// fade to the page colour. A reply's status line is a ThinkingState with an
// icon; cards are any children of an AssistantMessage.

import type { JSX } from "nsh";
import { Scroll, Text, View, createMotion, token } from "nsh";
import { fadeUp } from "../theme/motion";
import { ease, shadow } from "../theme/tokens";

export type ConversationProps = {
  children?: JSX.Element;
  /** Pinned to the bottom (a PromptBar). */
  composer?: JSX.Element;
  /** Narrow: the column fills its container instead of centring at 720pt
   * (the chat in a side panel). */
  narrow?: boolean;
};

export function Conversation(props: ConversationProps) {
  const fade = () => `linear-gradient(to top, ${token("page")} 64%, transparent)`;
  return (
    <View class="relative min-h-0 flex-1 flex-col">
      <Scroll
        class="min-h-0 flex-1"
        contentClass={`gap-8 pt-8 ${props.narrow ? "px-4" : "px-4 sm:px-8 lg:px-12"}`}
        contentStyle={{ paddingBottom: 172 }}
      >
        {props.children}
      </Scroll>
      <View class="pointer-events-none absolute inset-x-0 bottom-0 h-[188px]" style={{ backgroundImage: fade() }} />
      <View class={`absolute inset-x-0 bottom-0 pb-6 ${props.narrow ? "px-4" : "px-4 sm:px-8 lg:px-12"}`}>
        <View class={props.narrow ? "w-full" : "mx-auto w-full max-w-[720px]"}>{props.composer}</View>
      </View>
    </View>
  );
}

/** A turn of the conversation, centred at the column's width. */
function Turn(props: { children?: JSX.Element; narrow?: boolean }) {
  return <View class={props.narrow ? "w-full" : "mx-auto w-full max-w-[720px]"}>{props.children}</View>;
}

export function UserMessage(props: { text: string; narrow?: boolean }) {
  const m = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: 300, easing: ease.outStrong } });
  return (
    <Turn narrow={props.narrow}>
      <View class="flex-row justify-end pl-10 sm:pl-24" style={m.style}>
        <View class={`rounded-xl bg-field px-3.5 py-2 ${shadow.hairline}`}>
          <Text class="text-[13px] leading-relaxed text-ink">{props.text}</Text>
        </View>
      </View>
    </Turn>
  );
}

/** The assistant's turn: its blocks (text, step lines, cards) 16pt apart. */
export function AssistantMessage(props: { children?: JSX.Element; narrow?: boolean }) {
  const m = createMotion({ enter: fadeUp({ duration: 450 }) });
  return (
    <Turn narrow={props.narrow}>
      <View class="min-w-0 flex-col gap-4" style={m.style}>
        {props.children}
      </View>
    </Turn>
  );
}

/** Assistant prose; `lead` is the muted opening line before the work. */
export function AssistantText(props: { children: string; lead?: boolean }) {
  return (
    <Text class={`max-w-[620px] text-[13.5px] leading-[22px] ${props.lead ? "text-ink-2" : "text-ink"}`}>{props.children}</Text>
  );
}

/** A small centred date between turns of the one continuous thread. */
export function DateSeparator(props: { label: string; narrow?: boolean }) {
  return (
    <Turn narrow={props.narrow}>
      <View class="flex-row items-center gap-3">
        <View class="h-px flex-1 bg-line" />
        <Text class="text-[11.5px] font-medium tabular-nums text-ink-3">{props.label}</Text>
        <View class="h-px flex-1 bg-line" />
      </View>
    </Turn>
  );
}
