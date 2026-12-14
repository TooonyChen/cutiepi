// What cutiepi remembers: a search over earlier conversations (it takes a few
// seconds), the long-term notes, and the summaries left by earlier stretches
// of the conversation. A result or a summary opens the raw messages behind it.
// The search field is shadcn-nsh's InputGroup (Beautiful UI's SearchList filters a list of
// its own, while these results come from the daemon and show as ContextCards); the raw
// messages are a shadcn-nsh Card with a Beautiful UI close Button; nothing yet is an Empty.

import { Scroll, Text, View, signal } from "nsh";
import { Button } from "../components/Button";
import { ContextCards, type ContextChunk } from "../components/ContextCards";
import { Icon } from "../components/Icon";
import { LoaderGrid } from "../components/LoadingState";
import { Shimmer } from "../components/Shimmer";
import { shortTime } from "../data/format";
import type { Store } from "../data/store";
import type { ConversationSummary, RawMessage, SearchHit } from "../data/types";
import { s } from "../strings";
import { ALERT_ICON, Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "../components/ui/input-group";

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
  const range = () => `m${props.pointer.from}${props.pointer.to !== props.pointer.from ? `–m${props.pointer.to}` : ""}`;
  return (
    <Card testID="raw-messages">
      <CardHeader>
        <CardTitle>{`${s.rawMessages} · ${props.pointer.title} ${range()}`}</CardTitle>
        <CardAction>
          <Button
            variant="quiet"
            size="xs"
            class="size-7 px-0"
            leading={<Icon glyph="x" size={14} />}
            accessibilityLabel={s.close}
            onPress={props.onClose}
            testID="raw-close"
          />
        </CardAction>
      </CardHeader>
      <CardContent>
        <View class="flex-col gap-3">
          <If
            when={props.messages !== null}
            else={
              <View class="flex-row items-center gap-2.5">
                <LoaderGrid />
              </View>
            }
          >
            <Each of={props.messages ?? []} key={(m: RawMessage) => String(m.n)}>
              {(m) => (
                <View class="flex-col gap-0.5">
                  <Text class="text-[11.5px] font-medium text-ink-3">{`m${m().n} · ${m().role === "user" ? s.you : s.appName}`}</Text>
                  <Text class="select-text text-[13px] leading-[20px] text-ink">{m().text}</Text>
                </View>
              )}
            </Each>
          </If>
        </View>
      </CardContent>
    </Card>
  );
}

function SearchFailure(props: { onRetry: () => void }) {
  return (
    <Alert testID="memory-search-error">
      <View class="text-orange">
        <Icon glyph="search" size={ALERT_ICON} />
      </View>
      <AlertTitle>{s.memorySearchFailed}</AlertTitle>
      <AlertDescription>
        <Text>{s.memorySearchFailedHint}</Text>
        <View class="flex-row pt-1.5">
          <Button variant="secondary" size="sm" label={s.memorySearchRetry} onPress={props.onRetry} testID="memory-search-retry" />
        </View>
      </AlertDescription>
    </Alert>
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
        <InputGroup testID="memory-search">
          <InputGroupAddon>
            <InputGroupText>
              <Icon glyph="search" size={16} />
            </InputGroupText>
          </InputGroupAddon>
          <InputGroupInput
            value={store.searchQuery()}
            onChange={({ value }) => store.search(value)}
            placeholder={s.searchPlaceholder}
            accessibilityLabel={s.searchAria}
            returnKeyType="search"
          />
          <If when={store.searchQuery()}>
            <InputGroupAddon align="inline-end">
              <Button
                variant="quiet"
                size="xs"
                class="size-7 px-0"
                leading={<Icon glyph="x" size={12} />}
                accessibilityLabel={s.close}
                onPress={() => store.search("")}
                testID="memory-search-clear"
              />
            </InputGroupAddon>
          </If>
        </InputGroup>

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
            <If when={!store.searchFailed()} else={<SearchFailure onRetry={() => store.retrySearch()} />}>
              <If
                when={(store.searchResults() ?? []).length > 0}
                else={
                  <Empty testID="memory-no-results">
                    <EmptyHeader>
                      <EmptyTitle>{s.noResults}</EmptyTitle>
                      <EmptyDescription>{s.noResultsHint}</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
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
        </If>

        <If when={notesChunk().length > 0} else={<Nothing title={s.notes} text={s.notesEmpty} />}>
          <ContextCards header={s.notes} count={String(notesChunk().length)} chunks={notesChunk()} wide />
        </If>

        <If
          when={(store.conversations() ?? []).length > 0}
          else={<Nothing title={s.summaries} text={s.summariesEmpty} />}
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

/** A part of the page with nothing in it yet: shadcn-nsh's Empty. */
function Nothing(props: { title: string; text: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
