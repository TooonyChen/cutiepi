// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A chat panel: context tabs and actions on top, the conversation (a user
// bubble, reasoning replies) in a fixed region so the card never changes
// shape, and a composer at the bottom. The original's one-line input becomes a
// multi-line field here: Return sends, Shift+Return breaks the line.

import type { ScrollRef } from "nsh";
import { Scroll, Text, View, createMotion, effect, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { fadeUp } from "../theme/motion";
import { ease, shadow } from "../theme/tokens";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type ChatEntry =
  | { role: "user"; text: string }
  | {
      role: "agent";
      /** The step's name ("Sales History"). */
      label: string;
      /** The source or skill it used ("Flavor Data"). */
      sub: string;
      /** How long it took ("4s"). */
      time: string;
      body: string;
      /** Still settling: dimmed and slightly shrunk. */
      resolving?: boolean;
    };

export type ChatAction = "new" | "history" | "more";

export type ChatComposerProps = {
  tabs: string[];
  /** Controlled tab; leave out to keep it inside. */
  activeTab?: string;
  onTabChange?: (tab: string) => void;
  messages: ChatEntry[];
  placeholder: string;
  /** Fired with the trimmed text when the user sends. */
  onSend?: (text: string) => void;
  onAction?: (action: ChatAction) => void;
  /** Panel height in points (288 in the original). */
  height?: number;
};

const ACTIONS: { id: ChatAction; glyph: GlyphName; label: string }[] = [
  { id: "new", glyph: "plus", label: "New chat" },
  { id: "history", glyph: "clock", label: "History" },
  { id: "more", glyph: "ellipsis", label: "More" },
];

function UserBubble(props: { text: string }) {
  const m = createMotion({
    enter: { keyframes: { opacity: [0, 1], translateY: [10, 0] }, duration: 300, easing: ease.outStrong },
  });
  return (
    <View class="flex-row justify-end pl-14" style={m.style}>
      <View class="rounded-xl bg-field px-3 py-1.5">
        <Text class="text-[13px] leading-[1.4] text-ink">{props.text}</Text>
      </View>
    </View>
  );
}

function AgentSection(props: { label: string; sub: string; time: string; body: string; resolving: boolean }) {
  const m = createMotion({ enter: fadeUp({ duration: 400 }) });
  return (
    <View style={m.style}>
      <View
        class="w-full flex-col gap-1.5 transition-all duration-400 ease-out-strong"
        style={{ opacity: props.resolving ? 0.55 : 1, scale: props.resolving ? 0.985 : 1, transformOrigin: "top left" }}
      >
        <View class="flex-row flex-wrap items-center gap-1">
          <Text class="text-[12px] font-medium leading-[1.3] text-ink">{props.label}</Text>
          <Text class="text-[12px] leading-[1.3] text-ink-2">{props.sub}</Text>
          <Text class="text-[12px] leading-[1.3] text-ink">{`for ${props.time}`}</Text>
        </View>
        <Text class="text-[13px] leading-normal text-ink">{props.body}</Text>
      </View>
    </View>
  );
}

export function SendButton(props: { enabled: boolean; round?: boolean; testID?: string; onPress: () => void }) {
  return (
    <Button
      onPress={props.onPress}
      disabled={!props.enabled}
      accessibilityLabel="Send"
      testID={props.testID}
      class={`size-7 items-center justify-center ${props.round ? "rounded-full" : "rounded-[8px]"} transition-all duration-200 enabled:active:scale-[0.94] ${
        props.enabled ? "bg-ink text-surface" : "bg-line-strong text-ink-2"
      }`}
    >
      <Icon glyph="arrowUp" size={16} strokeWidth={2.4} />
    </Button>
  );
}

export function ChatComposer(props: ChatComposerProps) {
  const ownTab = signal<string | undefined>(undefined);
  const tab = () => props.activeTab ?? ownTab() ?? props.tabs[0];
  const draft = signal("");
  const inputHeight = signal(18);
  const canSend = () => draft().trim().length > 0;
  let scroller: ScrollRef | undefined;

  effect(() => {
    void props.messages.length;
    scroller?.scrollToEnd({ animated: true });
  });

  const send = () => {
    if (!canSend()) return;
    const text = draft().trim();
    draft.set("");
    props.onSend?.(text);
  };

  return (
    <View
      class={`w-full max-w-[380px] flex-col self-start overflow-hidden rounded-[14px] bg-surface ${shadow.card}`}
      style={{ height: props.height ?? 288 }}
    >
      <View class="shrink-0 flex-row items-center justify-between border-b border-line p-1.5">
        <View class="flex-row items-center">
          {props.tabs.map((item) => (
            <Button
              onPress={() => {
                ownTab.set(item);
                props.onTabChange?.(item);
              }}
              selected={tab() === item}
              class={`rounded-[6px] px-2 py-[3px] transition-all duration-100 ${
                tab() === item ? "bg-field" : "opacity-50 hover:opacity-75"
              }`}
            >
              <Text class="text-[13px] text-ink">{item}</Text>
            </Button>
          ))}
        </View>
        <View class="flex-row items-center gap-1">
          {ACTIONS.map((a) => (
            <Button
              onPress={() => props.onAction?.(a.id)}
              accessibilityLabel={a.label}
              class="size-6 items-center justify-center rounded-[6px] text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink-2"
            >
              <Icon glyph={a.glyph} size={15} />
            </Button>
          ))}
        </View>
      </View>

      <Scroll ref={(node: ScrollRef) => (scroller = node)} class="min-h-0 flex-1" contentClass="gap-2.5 px-3 pb-1 pt-2.5">
        <Each of={props.messages} key="index">
          {(entry) => {
            // Rows are kept by position, so read the entry where it is used:
            // a reply that stops resolving updates in place.
            const user = () => entry() as Extract<ChatEntry, { role: "user" }>;
            const agent = () => entry() as Extract<ChatEntry, { role: "agent" }>;
            return (
              <If
                when={entry().role === "user"}
                else={
                  <AgentSection
                    label={agent().label}
                    sub={agent().sub}
                    time={agent().time}
                    body={agent().body}
                    resolving={agent().resolving ?? false}
                  />
                }
              >
                <UserBubble text={user().text} />
              </If>
            );
          }}
        </Each>
      </Scroll>

      <View class="mt-auto shrink-0 p-1.5">
        <View
          class={`flex-col gap-2 rounded-control border border-line bg-field p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.035)] transition-colors duration-150 focus-within:border-line-strong`}
        >
          <Input
            multiline
            value={draft()}
            onChange={({ value }) => draft.set(value)}
            submitBehavior="submit"
            onSubmit={send}
            onContentSizeChange={({ size }) => inputHeight.set(Math.min(80, Math.max(18, size.height)))}
            placeholder={props.placeholder}
            accessibilityLabel="Chat prompt"
            scrollbar={false}
            class="bg-transparent text-[13px] leading-[18px] text-ink placeholder:text-ink-3"
            style={{ height: inputHeight() }}
          />
          <View class="flex-row items-center justify-end">
            <SendButton enabled={canSend()} testID="chat-send" onPress={send} />
          </View>
        </View>
      </View>
    </View>
  );
}
