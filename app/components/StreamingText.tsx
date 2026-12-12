// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A streamed answer with inline citations, then actions, sources and follow-up
// prompts once it settles. The original streams plain words that resolve out
// of a blur; this port renders the reply as streaming Markdown with NSH's
// TextView, and inline citations are written [[n]] (n counts sources from 1).

import { Image, Text, View, createMotion, effect, signal } from "nsh";
import { Button, Collapsible, TextView } from "nsh/base";
import type { MarkdownExtension, TextViewCustomNode } from "nsh/base";
import { fadeUp, popIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type StreamingSource = {
  name: string;
  domain: string;
  /** An image for the source's avatar; else `monogram` on `color`. */
  image?: string;
  monogram?: string;
  /** A CSS colour for the avatar behind the monogram. */
  color?: string;
};

export type StreamingAction = "copy" | "retry" | "up" | "down";

export type StreamingLabels = {
  /** Label of the collapsed sources toggle ("10 sources"). */
  sources: string;
  /** Heading above the follow-up prompts. */
  followUps: string;
};

export type StreamingTextProps = {
  /** The reply so far, as Markdown. */
  markdown: string;
  /** More is coming: shows the caret and holds back actions and follow-ups. */
  streaming: boolean;
  sources?: StreamingSource[];
  followUps?: string[];
  labels?: Partial<StreamingLabels>;
  /** Fill the parent's width instead of the 380pt measure. */
  fill?: boolean;
  onAction?: (action: StreamingAction) => void;
  onSourcePress?: (source: StreamingSource, index: number) => void;
  onFollowUp?: (text: string, index: number) => void;
};

const CITATION: MarkdownExtension[] = [{ name: "cite", pattern: "\\[\\[(\\d+)\\]\\]" }];

const ACTIONS: { id: StreamingAction; glyph: GlyphName; label: string }[] = [
  { id: "copy", glyph: "copy", label: "Copy" },
  { id: "retry", glyph: "retry", label: "Retry" },
  { id: "up", glyph: "thumbUp", label: "Good response" },
  { id: "down", glyph: "thumbDown", label: "Bad response" },
];

export function SourceAvatar(props: { source: StreamingSource; size: number; radius: number }) {
  const box = () => ({ width: props.size, height: props.size, borderRadius: props.radius });
  return props.source.image ? (
    <Image src={props.source.image} style={box()} />
  ) : (
    <View
      class="items-center justify-center"
      style={{ ...box(), backgroundColor: props.source.color ?? "#1f7a5f" }}
    >
      <Text class="font-sans font-semibold text-white" style={{ fontSize: Math.max(6, props.size * 0.55), lineHeight: props.size }}>
        {props.source.monogram ?? props.source.name.slice(0, 1)}
      </Text>
    </View>
  );
}

function SourceChip(props: { source: StreamingSource; onPress: () => void }) {
  const m = createMotion({ enter: popIn({ duration: 250 }) });
  return (
    <Button
      onPress={props.onPress}
      role="link"
      class={`mr-1 h-[18px] flex-row items-center gap-1 rounded-[5px] bg-inset px-[3px] align-middle text-ink-2 ${shadow.hairline} transition-colors duration-150 hover:bg-hover hover:text-ink`}
      style={m.style}
    >
      <SourceAvatar source={props.source} size={12} radius={3} />
      <Text class="font-mono text-[10.5px]">{props.source.domain}</Text>
    </Button>
  );
}

function FollowUp(props: { text: string; index: number; done: boolean; onPress: () => void }) {
  const m = createMotion({ initial: { opacity: 0 } });
  effect(() => {
    if (props.done) void m.play(fadeUp({ duration: 350, delay: props.index * 90 }));
    else m.opacity.set(0);
  });
  return (
    <Button
      onPress={props.onPress}
      disabled={!props.done}
      class="-mx-1.5 flex-row items-center gap-2 rounded-[7px] border-b border-line px-1.5 py-1.5 transition-colors duration-100 hover:bg-hover-2"
      style={m.style}
    >
      <Icon glyph="reply" size={11} class="text-ink-3" />
      <Text class="text-[12.5px] text-ink">{props.text}</Text>
    </Button>
  );
}

export function StreamingText(props: StreamingTextProps) {
  const sourcesOpen = signal(false);
  const done = () => !props.streaming;
  const sources = () => props.sources ?? [];
  const label = (key: keyof StreamingLabels, fallback: string) => props.labels?.[key] ?? fallback;

  const renderCustom = (node: TextViewCustomNode) => {
    const n = Number(node.attributes?.["1"] ?? "0");
    const source = sources()[n - 1];
    if (!source) return <Text>{node.text ?? ""}</Text>;
    return <SourceChip source={source} onPress={() => props.onSourcePress?.(source, n - 1)} />;
  };

  return (
    <View class={props.fill ? "w-full" : "min-h-[248px] w-full max-w-[380px]"}>
      <TextView
        markdown={props.markdown}
        options={{ streaming: props.streaming }}
        extensions={CITATION}
        renderCustom={renderCustom}
        class="gap-2 text-[13px] leading-[21px] text-ink"
        classes={{ strong: "font-semibold", code: "rounded-[4px] bg-inset font-mono text-[12px]", link: "text-accent-ink" }}
        streamingCaret={
          props.streaming ? <View class="ml-0.5 h-3 w-0.5 translate-y-0.5 rounded-full bg-ink align-middle" /> : undefined
        }
      />

      <View
        class="mt-2 flex-row items-center gap-0.5 transition-opacity duration-400"
        style={{ opacity: done() ? 1 : 0, pointerEvents: done() ? "auto" : "none" }}
      >
        {ACTIONS.map((a) => (
          <Button
            onPress={() => props.onAction?.(a.id)}
            disabled={!done()}
            accessibilityLabel={a.label}
            class="size-6 items-center justify-center rounded-[6px] text-ink-3 transition-colors duration-100 hover:bg-hover-2 hover:text-ink-2"
          >
            <Icon glyph={a.glyph} size={15} strokeWidth={1.8} />
          </Button>
        ))}
        <Button
          onPress={() => sourcesOpen.set(!sourcesOpen())}
          disabled={!done()}
          expanded={sourcesOpen()}
          class="ml-1.5 flex-row items-center gap-1.5 rounded-[6px] px-1 py-0.5 transition-colors duration-150 hover:bg-hover"
        >
          <View class="flex-row">
            {sources().map((s, i) => (
              <View class={`rounded-full border-[1.5px] border-canvas bg-surface ${i > 0 ? "-ml-[7px]" : ""}`}>
                <SourceAvatar source={s} size={14} radius={7} />
              </View>
            ))}
          </View>
          <Text class="text-[12px] text-ink-2">{label("sources", `${sources().length} sources`)}</Text>
        </Button>
      </View>

      <Collapsible
        open={done() && sourcesOpen()}
        reveal
        content={
          <View class={`mt-1.5 flex-col rounded-[10px] bg-inset p-1 ${shadow.hairline}`}>
            {sources().map((s, i) => (
              <Button
                onPress={() => props.onSourcePress?.(s, i)}
                role="link"
                class="group flex-row items-center gap-2 rounded-[6px] px-1.5 py-1 text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
              >
                <SourceAvatar source={s} size={16} radius={4} />
                <Text class="text-[12px] group-hover:underline">{s.name}</Text>
                <Text class="ml-auto font-mono text-[10.5px] text-ink-3">{s.domain}</Text>
              </Button>
            ))}
          </View>
        }
      />

      <View
        class="mt-2.5 transition-opacity duration-400"
        style={{ opacity: done() ? 1 : 0, pointerEvents: done() ? "auto" : "none" }}
      >
        <Text class="text-[12px] font-medium text-ink-2">{label("followUps", "Follow-ups")}</Text>
        <View class="mt-0.5 flex-col">
          <Each of={props.followUps ?? []}>
            {(text, i) => (
              <FollowUp text={text()} index={i()} done={done()} onPress={() => props.onFollowUp?.(text(), i())} />
            )}
          </Each>
        </View>
      </View>
    </View>
  );
}
