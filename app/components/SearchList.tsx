// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Command search with live filtering: the field, a clear action, results under
// a gliding hover layer, and an empty state.

import type { JSX } from "nsh";
import { Text, View, createMotion, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { fadeIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { createGlide } from "./GlideMenu";
import { Icon } from "./Icon";

export type SearchListLabels = {
  placeholder: string;
  ariaLabel: string;
  emptyTitle: string;
  emptyHint: string;
};

export type SearchListProps = {
  items: string[];
  labels: SearchListLabels;
  /** Controlled query; leave out to keep it inside. */
  query?: string;
  onQueryChange?: (query: string) => void;
  /** A result was chosen. The original then puts it in the field. */
  onSelect?: (item: string) => void;
  /** Results shown while the query is empty. */
  initialCount?: number;
};

function Faded(props: { children?: JSX.Element; class?: string; duration: number }) {
  const m = createMotion({ enter: fadeIn({ duration: props.duration }) });
  return (
    <View class={props.class} style={m.style}>
      {props.children}
    </View>
  );
}

export function SearchList(props: SearchListProps) {
  const own = signal("");
  const query = () => props.query ?? own();
  const setQuery = (q: string) => {
    own.set(q);
    props.onQueryChange?.(q);
  };
  const results = () => {
    const q = query().toLowerCase();
    return q ? props.items.filter((i) => i.toLowerCase().includes(q)) : props.items.slice(0, props.initialCount ?? 5);
  };
  const empty = () => query().length > 2 && results().length === 0;
  const glide = createGlide();

  return (
    <View class="w-full max-w-[288px] flex-col">
      <View class={`w-full overflow-hidden rounded-card bg-surface ${shadow.raised}`}>
        <View class="h-10 flex-row items-center gap-2 border-b border-line px-3 transition-colors duration-100 hover:bg-hover">
          <Icon glyph="search" size={14} class="text-ink-3" />
          <Input
            value={query()}
            onChange={({ value }) => setQuery(value)}
            placeholder={props.labels.placeholder}
            accessibilityLabel={props.labels.ariaLabel}
            class="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-3"
          />
          <If when={query().length > 0}>
            <Faded duration={150}>
              <Button
                onPress={() => setQuery("")}
                accessibilityLabel="Clear search"
                class="size-6 items-center justify-center rounded-full text-ink-3 transition-colors duration-100 hover:bg-line/70 hover:text-ink"
              >
                <Icon glyph="x" size={11} strokeWidth={2.2} />
              </Button>
            </Faded>
          </If>
        </View>

        <If
          when={!empty()}
          else={
            <Faded duration={250} class="items-center justify-center gap-1 px-4 py-8">
              <View class={`mb-1.5 size-8 items-center justify-center rounded-control bg-inset text-ink-3 ${shadow.hairline}`}>
                <Icon glyph="search" size={15} strokeWidth={1.8} />
              </View>
              <Text class="text-[13px] font-medium text-ink">{props.labels.emptyTitle}</Text>
              <Text class="text-[12px] text-ink-3">{props.labels.emptyHint}</Text>
            </Faded>
          }
        >
          <View class="p-1">
            <View class="relative flex-col gap-px" onMouseLeave={glide.leave}>
              <glide.Highlight class="rounded-[6px] bg-hover" />
              <Each of={results()}>
                {(item) => (
                  <Button
                    {...glide.row(item())}
                    onPress={() => {
                      setQuery(item());
                      props.onSelect?.(item());
                    }}
                    class="z-10 h-8 w-full flex-row items-center rounded-[6px] px-2"
                  >
                    <Text class="text-[13px] text-ink">{item()}</Text>
                  </Button>
                )}
              </Each>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
