// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Retrieved context: a heading with a count, then one card per chunk with a
// title row, a meta text on the right, the excerpt, and a source chip with a
// small file-type badge. Chunks enter once, then stay.

import { Text, View, createMotion } from "nsh";
import { Button } from "nsh/base";
import { fadeIn, fadeUp, popIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Icon } from "./Icon";

export type ContextChunk = {
  title: string;
  /** Right-aligned meta ("290 characters"). */
  meta: string;
  body: string;
  source: string;
  /** Short file type on the badge ("PDF"). */
  badge: string;
  /** Badge colour class: a theme colour such as "bg-red" or "bg-green". */
  badgeClass: string;
};

export type ContextCardsProps = {
  chunks: ContextChunk[];
  header: string;
  count: string;
  onSourcePress?: (chunk: ContextChunk, index: number) => void;
  /** Fill the parent's width instead of the 380pt measure. */
  wide?: boolean;
};

const linesGlyph = { d: ["M4 6h16M4 12h16M4 18h10"] };
const arrowGlyph = { d: ["M7 17L17 7M7 7h10v10"] };

function Card(props: { chunk: ContextChunk; index: number; onSource: () => void }) {
  const m = createMotion({ enter: fadeUp({ duration: 400, delay: props.index * 100 }) });
  const chip = createMotion({ enter: popIn({ duration: 300, delay: 700 + props.index * 80 }) });
  return (
    <View class={`overflow-hidden rounded-card bg-surface ${shadow.card}`} style={m.style}>
      <View class="flex-row items-center gap-2.5 border-b border-line px-3 py-2.5">
        <View class="min-w-0 flex-1 flex-row items-center gap-1.5 text-ink">
          <Icon glyph={linesGlyph} size={11} strokeWidth={2.5} />
          <Text class="min-w-0 truncate text-[13px] font-medium">{props.chunk.title}</Text>
        </View>
        <Text class="shrink-0 text-[12px] tabular-nums text-ink-3">{props.chunk.meta}</Text>
      </View>
      <Text class="px-3 pb-1 pt-2 text-[12.5px] leading-[20px] text-ink-2">{props.chunk.body}</Text>
      <View class="flex-row px-3 pb-3">
        <Button
          onPress={props.onSource}
          role="link"
          class={`h-6 flex-row items-center gap-1.5 rounded-full bg-inset px-2 text-ink-2 ${shadow.btn} transition-colors duration-300 hover:bg-hover`}
          style={chip.style}
        >
          <View class={`size-3.5 items-center justify-center rounded-[4px] ${props.chunk.badgeClass}`}>
            <Text class="text-[6px] font-bold leading-none text-white">{props.chunk.badge}</Text>
          </View>
          <Text class="text-[12px] font-medium">{props.chunk.source}</Text>
          <Icon glyph={arrowGlyph} size={9} strokeWidth={2.5} />
        </Button>
      </View>
    </View>
  );
}

export function ContextCards(props: ContextCardsProps) {
  const head = createMotion({ enter: fadeIn({ duration: 400 }) });
  return (
    <View class={`w-full flex-col gap-2 ${props.wide ? "" : "max-w-[380px]"}`}>
      <View class="flex-row items-center gap-2 px-0.5" style={head.style}>
        <Text class="text-[13px] font-semibold text-ink">{props.header}</Text>
        <View class={`h-5 items-center justify-center rounded-md bg-inset px-1.5 ${shadow.hairline}`}>
          <Text class="text-[11.5px] font-medium tabular-nums text-ink-2">{props.count}</Text>
        </View>
      </View>
      <Each of={props.chunks} key={(c: ContextChunk) => `${c.title}|${c.source}|${c.meta}`}>
        {(chunk, i) => <Card chunk={chunk()} index={i()} onSource={() => props.onSourcePress?.(chunk(), i())} />}
      </Each>
    </View>
  );
}
