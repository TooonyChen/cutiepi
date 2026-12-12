// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// The conversation column of the Beautiful UI demo app, as one continuous
// thread: a centred column of turns (the user's bubble on the right, the
// assistant's text, status lines and inline cards below it, date separators
// between days) that scrolls under a composer pinned to the bottom, behind a
// fade to the page colour. It stays at the bottom as the thread grows while
// the reader is there, reports when the reader reaches the top (to load older
// turns), and keeps the reader's place when older turns are put above.

import type { JSX, ScrollRef } from "nsh";
import { Scroll, Text, View, createMotion, token } from "nsh";
import { TextView } from "nsh/base";
import { fadeUp } from "../theme/motion";
import { ease, shadow } from "../theme/tokens";

export type ConversationProps = {
  children?: JSX.Element;
  /** Pinned to the bottom (a PromptBar). */
  composer?: JSX.Element;
  /** Narrow: the column fills its container instead of centring at 720pt. */
  narrow?: boolean;
  /** The reader scrolled to the top: time to load older turns. */
  onReachTop?: () => void;
  /** Room kept under the last turn for the composer. */
  bottomInset?: number;
};

export function Conversation(props: ConversationProps) {
  const fade = () => `linear-gradient(to top, ${token("page")} 64%, transparent)`;
  let scroller: ScrollRef | undefined;
  let offset = 0;
  let viewport = 0;
  let content = 0;
  let atBottom = true;
  let topReported = false;

  const onContent = (height: number) => {
    const grew = height - content;
    const before = content;
    content = height;
    if (before === 0 || atBottom) {
      scroller?.scrollTo({ y: Math.max(0, height - viewport), animated: before !== 0 });
    } else if (offset < 40 && grew > 0) {
      // Older turns were put above what the reader sees: keep their place.
      scroller?.scrollTo({ y: offset + grew, animated: false });
    }
  };

  return (
    <View class="relative min-h-0 flex-1 flex-col">
      <Scroll
        ref={(node: ScrollRef) => (scroller = node)}
        class="min-h-0 flex-1"
        scrollEventThrottle={50}
        onLayout={(e) => (viewport = e.bounds.size.height)}
        onScroll={(e) => {
          offset = e.offset.y;
          viewport = e.size.height;
          atBottom = e.contentSize.height - (e.offset.y + e.size.height) < 80;
          if (e.offset.y < 60) {
            if (!topReported) {
              topReported = true;
              props.onReachTop?.();
            }
          } else {
            topReported = false;
          }
        }}
      >
        <View
          class={`gap-8 pt-8 ${props.narrow ? "px-4" : "px-4 sm:px-8 lg:px-12"}`}
          style={{ paddingBottom: props.bottomInset ?? 172 }}
          onLayout={(e) => onContent(e.bounds.size.height)}
        >
          {props.children}
        </View>
      </Scroll>
      <View class="pointer-events-none absolute inset-x-0 bottom-0 h-[188px]" style={{ backgroundImage: fade() }} />
      <View class={`absolute inset-x-0 bottom-0 pb-[calc(env(safe-area-inset-bottom)+16px)] sm:pb-6 ${props.narrow ? "px-4" : "px-3 sm:px-8 lg:px-12"}`}>
        <View class={props.narrow ? "w-full" : "mx-auto w-full max-w-[720px]"}>{props.composer}</View>
      </View>
    </View>
  );
}

/** A turn of the conversation, centred at the column's width. */
export function Turn(props: { children?: JSX.Element; narrow?: boolean }) {
  return <View class={props.narrow ? "w-full" : "mx-auto w-full max-w-[720px]"}>{props.children}</View>;
}

export function UserMessage(props: { text: string; narrow?: boolean; pending?: boolean }) {
  const m = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: 300, easing: ease.outStrong } });
  return (
    <Turn narrow={props.narrow}>
      <View class="flex-row justify-end pl-10 sm:pl-24" style={m.style}>
        <View class={`rounded-xl bg-field px-3.5 py-2 ${shadow.hairline} ${props.pending ? "opacity-70" : ""}`}>
          <Text class="select-text text-[13px] leading-relaxed text-ink">
            {props.text}
          </Text>
        </View>
      </View>
    </Turn>
  );
}

/** The assistant's turn: its blocks (text, status lines, cards) 16pt apart. */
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

/** Assistant prose as Markdown, streaming while `streaming` is on. */
export function AssistantMarkdown(props: { markdown: string; streaming?: boolean }) {
  return (
    <View class="max-w-[620px]">
      <TextView
        markdown={props.markdown}
        selectable
        options={{ streaming: props.streaming ?? false }}
        class="gap-3 text-[13.5px] leading-[22px] text-ink"
        classes={{
          strong: "font-semibold",
          code: "rounded-[4px] bg-inset font-mono text-[12.5px]",
          link: "text-accent-ink",
          heading: "text-ink",
          codeBlock: "rounded-control bg-inset",
        }}
        streamingCaret={
          props.streaming ? <View class="ml-0.5 h-3.5 w-0.5 translate-y-0.5 rounded-full bg-ink align-middle" /> : undefined
        }
      />
    </View>
  );
}

/** Something the user has to know about, in its own quiet row. */
export function NoticeRow(props: { text: string; narrow?: boolean }) {
  return (
    <Turn narrow={props.narrow}>
      <View class="max-w-[620px] flex-row items-start gap-2">
        <View class="mt-[7px] size-1.5 shrink-0 rounded-full bg-red" />
        <Text class="select-text min-w-0 flex-1 text-[12.5px] leading-[20px] text-ink-3">
          {props.text}
        </Text>
      </View>
    </Turn>
  );
}

/** A small centred date between turns of the one continuous thread. */
export function DateSeparator(props: { label: string; narrow?: boolean }) {
  return (
    <Turn narrow={props.narrow}>
      <View class="flex-row items-center justify-center">
        <Text class="text-[11.5px] font-medium tabular-nums text-ink-3">{props.label}</Text>
      </View>
    </Turn>
  );
}
