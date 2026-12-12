// What cutiepi remembers: a search over earlier conversations (it takes a few
// seconds), the long-term notes, and the summaries left by earlier stretches
// of the conversation. A result or a summary opens the raw messages behind it.

import { Scroll, Text, View, signal } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { ContextCards, type ContextChunk } from "../components/ContextCards";
import { Icon } from "../components/Icon";
import { LoaderGrid } from "../components/LoadingState";
import { Shimmer } from "../components/Shimmer";
import { shortTime } from "../data/format";
import type { Store } from "../data/store";
import type { ConversationSummary, RawMessage, SearchHit } from "../data/types";
import { s } from "../strings";
import { shadow } from "../theme/tokens";

type Pointer = { title: string; session: string; from: number; to: number };

function hitChunk(hit: SearchHit, now: number): ContextChunk {
  if (hit.kind === "summary") {
    return {
      title: hit.title,
      meta: shortTime(hit.at, now),
      body: hit.text,
      source: s.summaryChipFor(hit.from, hit.to),
      badge: s.summaryBadge,
      badgeClass: "bg-red",
    };
  }
  return {
    title: hit.role === "user" ? s.rawTitleYou : s.rawTitle,
    meta: shortTime(hit.at, now),
    body: hit.text,
    source: s.rawChip(hit.n),
    badge: s.summaryBadge,
    badgeClass: "bg-green",
  };
}

function hitPointer(hit: SearchHit): Pointer {
  return hit.kind === "summary"
    ? { title: hit.title, session: hit.session, from: hit.from, to: hit.to }
    : { title: s.rawTitle, session: hit.session, from: hit.n, to: hit.n };
}

function summaryChunk(c: ConversationSummary, now: number): ContextChunk {
  const from = Math.min(...c.points.map((p) => p.from), 1);
  const to = Math.max(...c.points.map((p) => p.to), from);
  return {
    title: c.title,
    meta: shortTime(c.endedAt, now),
    body: c.points.map((p) => p.text).join(s.listSeparator) || "–",
    source: s.summaryChipFor(from, to),
    badge: s.summaryBadge,
    badgeClass: "bg-red",
  };
}

function RawView(props: { pointer: Pointer; messages: RawMessage[] | null; onClose: () => void }) {
  return (
    <View class={`flex-col overflow-hidden rounded-card bg-surface ${shadow.card}`} testID="raw-messages">
      <View class="flex-row items-center justify-between gap-2 border-b border-line px-3 py-2.5">
        <Text class="min-w-0 truncate text-[13px] font-medium text-ink">{`${s.rawMessages} · ${props.pointer.title} m${props.pointer.from}${props.pointer.to !== props.pointer.from ? `–m${props.pointer.to}` : ""}`}</Text>
        <BaseButton onPress={props.onClose} accessibilityLabel={s.close} class="size-7 items-center justify-center rounded-control text-ink-3 hover:bg-hover hover:text-ink">
          <Icon glyph="x" size={14} />
        </BaseButton>
      </View>
      <View class="flex-col gap-3 p-3">
        {props.messages === null ? (
          <View class="flex-row items-center gap-2.5">
            <LoaderGrid />
          </View>
        ) : (
          props.messages.map((m) => (
            <View class="flex-col gap-0.5">
              <Text class="text-[11.5px] font-medium text-ink-3">{`m${m.n} · ${m.role === "user" ? s.you : s.appName}`}</Text>
              <Text class="select-text text-[13px] leading-[20px] text-ink">{m.text}</Text>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

export function MemoryPage(props: { store: Store }) {
  const store = props.store;
  const now = Date.now();
  const open = signal<Pointer | null>(null);
  const raw = signal<RawMessage[] | null>(null);
  void store.loadNotes();
  void store.loadConversations();

  const show = async (pointer: Pointer) => {
    open.set(pointer);
    raw.set(null);
    const to = Math.min(pointer.to, pointer.from + 39);
    raw.set(await store.memoryMessages(pointer.session, pointer.from, to));
  };

  const notesChunk = (): ContextChunk[] => {
    const n = store.notes();
    if (!n || !n.text.trim()) return [];
    return [{ title: s.notesTitle, meta: s.notesVersion(n.version), body: n.text.trim(), source: "notes.md", badge: s.summaryBadge, badgeClass: "bg-red" }];
  };

  return (
    <Scroll class="min-h-0 flex-1" contentClass="items-center px-4 pb-16 pt-8 sm:px-8" keyboardShouldPersistTaps="handled">
      <View class="w-full max-w-[720px] flex-col gap-8">
        <View class={`h-12 flex-row items-center gap-2.5 rounded-card border border-line bg-surface px-3.5 ${shadow.card}`}>
          <View class="text-ink-3">
            <Icon glyph="search" size={16} />
          </View>
          <Input
            value={store.searchQuery()}
            onChange={({ value }) => store.search(value)}
            placeholder={s.searchPlaceholder}
            accessibilityLabel={s.searchAria}
            returnKeyType="search"
            class="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-3"
          />
          {store.searchQuery() ? (
            <BaseButton onPress={() => store.search("")} accessibilityLabel={s.close} class="size-7 items-center justify-center rounded-full text-ink-3 hover:bg-hover hover:text-ink">
              <Icon glyph="x" size={12} strokeWidth={2.2} />
            </BaseButton>
          ) : null}
        </View>

        <If when={open()}>
          {(pointer) => <RawView pointer={pointer()} messages={raw()} onClose={() => open.set(null)} />}
        </If>

        <If when={store.searchQuery().trim().length > 0}>
          <If
            when={!store.searching()}
            else={
              <View class="flex-row items-center gap-2.5 px-0.5">
                <LoaderGrid />
                <Shimmer class="text-[13px] font-medium" duration={1400} boxClass="self-center">
                  {s.searching}
                </Shimmer>
              </View>
            }
          >
            <If
              when={(store.searchResults() ?? []).length > 0}
              else={
                <View class="items-center gap-1 py-6">
                  <Text class="text-[13px] font-medium text-ink">{s.noResults}</Text>
                  <Text class="text-[12px] text-ink-3">{s.noResultsHint}</Text>
                </View>
              }
            >
              <View class="flex-col gap-2">
                <ContextCards
                  header={s.found}
                  count={String((store.searchResults() ?? []).length)}
                  chunks={(store.searchResults() ?? []).map((h) => hitChunk(h, now))}
                  onSourcePress={(_, i) => {
                    const hit = (store.searchResults() ?? [])[i];
                    if (hit) void show(hitPointer(hit));
                  }}
                  wide
                />
                <Text class="px-0.5 text-[11.5px] text-ink-3">{s.foundHint}</Text>
              </View>
            </If>
          </If>
        </If>

        <If when={notesChunk().length > 0} else={<Empty title={s.notes} text={s.notesEmpty} />}>
          <ContextCards header={s.notes} count={String(notesChunk().length)} chunks={notesChunk()} wide />
        </If>

        <If
          when={(store.conversations() ?? []).length > 0}
          else={<Empty title={s.summaries} text={s.summariesEmpty} />}
        >
          <ContextCards
            header={s.summaries}
            count={String((store.conversations() ?? []).length)}
            chunks={(store.conversations() ?? []).map((c) => summaryChunk(c, now))}
            onSourcePress={(_, i) => {
              const c = (store.conversations() ?? [])[i];
              if (!c) return;
              const from = Math.min(...c.points.map((p) => p.from), 1);
              const to = Math.max(...c.points.map((p) => p.to), from);
              void show({ title: c.title, session: c.session, from, to });
            }}
            wide
          />
        </If>
      </View>
    </Scroll>
  );
}

function Empty(props: { title: string; text: string }) {
  return (
    <View class="flex-col gap-2 px-0.5">
      <Text class="text-[13px] font-semibold text-ink">{props.title}</Text>
      <Text class="text-[12.5px] text-ink-3">{props.text}</Text>
    </View>
  );
}
