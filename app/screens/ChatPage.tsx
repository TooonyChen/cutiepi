// The one conversation: history with date separators, tasks as status lines
// after the reply that handed them off, a question card for each task that
// waits for an answer after the message that relayed the question (see
// data/thread.ts), the reply being written, the browser block while someone
// holds the browser, and the composer. A task's status line and its card's task chip open
// the task's page (on a daemon from before task pages, the line opens to the task's story
// in place and the chip is plain). Only the assistant speaks here.

import { Text, View, cleanup, signal } from "nsh";
import { Button } from "../components/Button";
import { Alert, ALERT_ICON, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Empty, EmptyDescription } from "../components/ui/empty";
import { AssistantMarkdown, AssistantMessage, Conversation, DateSeparator, NoticeRow, Turn, UserMessage } from "../components/Conversation";
import { Icon } from "../components/Icon";
import type { GlyphName } from "../components/icons";
import { PromptBar } from "../components/PromptBar";
import { RecommendationCard, type RecommendationOption } from "../components/RecommendationCard";
import { ThinkingState, type TraceRow } from "../components/ThinkingState";
import { dayKey, dayLabel, duration } from "../data/format";
import { taskLabel } from "../data/names";
import { isRecoverableDraft, type PendingMessage, type Store } from "../data/store";
import { arrangeThread, type ThreadEntry } from "../data/thread";
import type { TaskDetail, TaskView, TriggerView } from "../data/types";
import { s } from "../strings";
import { BrowserBlock } from "./BrowserBlock";
import type { SettingsKey } from "./settings/Settings";
import { toastRoom } from "./toastRoom";
import { composerVoice } from "./voice";

/**
 * The daemon's one answer while no model is configured (docs/api.md). It is shown in the app's
 * language; any other error keeps the daemon's words.
 */
const NO_MODEL = /^No model is configured yet\b/;
export const errorText = (text: string): string => (NO_MODEL.test(text) ? s.noModelError : text);

/** While no model is configured: what is missing, and the way straight to 设置 > 模型 (shadcn-nsh's Alert, a Beautiful UI Button). */
function NotReady(props: { onOpenSettings?: (section: SettingsKey) => void }) {
  return (
    <Alert testID="not-ready" class="max-w-[620px]">
      <View class="text-orange">
        <Icon glyph="model" size={ALERT_ICON} />
      </View>
      <AlertTitle>{s.notReadyTitle}</AlertTitle>
      <AlertDescription>
        <Text>{s.notReadyBody}</Text>
        <View class="flex-row pt-1.5">
          <Button variant="primary" size="sm" label={s.notReadyAction} onPress={() => props.onOpenSettings?.("models")} testID="not-ready-open" />
        </View>
      </AlertDescription>
    </Alert>
  );
}

type Entry = ThreadEntry;

type Block =
  | { kind: "day"; key: string; label: string }
  | { kind: "user"; key: string; text: string }
  | { kind: "assistant"; key: string; entries: Entry[] };

const taskNumber = (id: string) => id.replace(/^\D+/, "") || id;

/** A task's state as an icon (a turning loader while it works), with its words for screen readers. */
function taskIcon(task: TaskView): { glyph: GlyphName; tone: string; text: string; spin: boolean } {
  if (task.status === "done") return { glyph: "check", tone: "text-green", text: s.taskStatusDone, spin: false };
  if (task.status === "failed") return { glyph: "x", tone: "text-red", text: s.taskStatusFailed, spin: false };
  if (task.waiting) return { glyph: "clock", tone: "text-orange", text: s.taskStatusWaiting, spin: false };
  return { glyph: "loader", tone: "text-ink-2", text: s.taskStatusRunning, spin: true };
}

/** The line says which task (and how many subtasks a parent started); its icon says how it stands. */
function taskTitle(task: TaskView, triggers: readonly TriggerView[]): string {
  const n = task.subtasks?.length ?? 0;
  return n > 0 ? s.labelWithCount(taskLabel(task, triggers), s.subtasksFor(n)) : taskLabel(task, triggers);
}

function traceRows(task: TaskView, detail: TaskDetail | undefined): TraceRow[] {
  const rows: TraceRow[] = [{ primary: s.labelled(s.brief, task.brief) }];
  for (const q of detail?.questions ?? []) {
    rows.push({ primary: s.labelled(s.questionLabel, q.text) });
    rows.push({ primary: s.labelled(s.answerLabel, q.answer ?? s.noAnswerYet) });
  }
  if (detail?.summary) rows.push({ primary: s.labelled(s.summaryLabel, detail.summary) });
  if (task.failure) rows.push({ primary: s.labelled(s.failureLabel, task.failure) });
  return rows;
}

/** The daemon has task pages (or has not said it lacks them): tasks open their page. */
const pagesFor = (store: Store, onOpenTask?: (id: string) => void) => (store.taskPages() !== false ? onOpenTask : undefined);

function TaskLine(props: { task: TaskView; store: Store; onOpenTask?: (id: string) => void }) {
  const icon = () => taskIcon(props.task);
  const glyph = () => (
    <View class={icon().tone} accessibilityLabel={icon().text}>
      <View
        class={icon().spin ? "animate-spin" : ""}
        style={icon().spin ? { animationDuration: 900, animationTimingFunction: "linear" } : {}}
      >
        <Icon glyph={icon().glyph} size={16} />
      </View>
    </View>
  );
  const open = () => pagesFor(props.store, props.onOpenTask);
  return (
    <View testID={`taskline-${props.task.id}`}>
      <If
        when={open()}
        else={
          <ThinkingState
            variant="reasoning"
            working={props.task.status === "running" && !props.task.waiting}
            activeLabel={taskTitle(props.task, props.store.triggers())}
            doneLabel={taskTitle(props.task, props.store.triggers())}
            rows={traceRows(props.task, props.store.details()[props.task.id])}
            defaultExpanded={false}
            onExpandedChange={(expanded) => {
              if (expanded) void props.store.loadTask(props.task.id);
            }}
            icon={glyph()}
          />
        }
      >
        {/* Pressed, the line opens the task's page instead of unfolding in place. */}
        <ThinkingState
          variant="reasoning"
          working={props.task.status === "running" && !props.task.waiting}
          activeLabel={taskTitle(props.task, props.store.triggers())}
          doneLabel={taskTitle(props.task, props.store.triggers())}
          rows={[]}
          expanded={false}
          chevron="go"
          onExpandedChange={() => open()?.(props.task.id)}
          icon={glyph()}
        />
      </If>
    </View>
  );
}

function QuestionCard(props: { task: TaskView; store: Store; now: number; onReply: () => void; onOpenTask?: (id: string) => void }) {
  const question = () => {
    const detail = props.store.details()[props.task.id];
    const pendingId = props.task.pendingQuestionId;
    // The live task event can reach Chat before the refreshed detail.
    if (pendingId !== undefined) return detail?.questions.find((q) => q.id === pendingId);
    return detail?.questions.filter((q) => q.answer === undefined).pop();
  };
  const options = (): RecommendationOption[] => [
    {
      key: "reply",
      body: [
        `${s.taskLabel} `,
        {
          entity: {
            name: taskLabel(props.task, props.store.triggers()),
            monogram: taskNumber(props.task.id),
            color: "#e08a3c",
            testID: `question-chip-${props.task.id}`,
            // The chip opens the task's page; the card's own 回复 still answers through the assistant.
            ...(pagesFor(props.store, props.onOpenTask)
              ? {
                  onPress: () => pagesFor(props.store, props.onOpenTask)?.(props.task.id),
                  accessibilityLabel: s.taskOpenChip(taskLabel(props.task, props.store.triggers())),
                }
              : {}),
          },
        },
        ` ${s.waitingFor} `,
        { value: duration(question()?.askedAt ?? props.task.updatedAt, new Date(props.now).toISOString()), tone: "green" },
      ],
      short: s.reply,
      signal: 3,
      tone: "green",
      label: s.waitingYou,
      cta: s.reply,
      ctaVariant: "accent",
    },
    {
      key: "stop",
      body: [s.stopTaskShort],
      short: s.stopTask,
      signal: 0,
      tone: "neutral",
      label: s.stopTask,
      cta: s.stopTask,
      ctaVariant: "primary",
    },
  ];
  return (
    <View testID={`question-${props.task.id}`}>
      <RecommendationCard
        options={options()}
        labels={{ title: question()?.text ?? taskLabel(props.task, props.store.triggers()), alternatives: s.otherOptions, otherOptions: s.otherOptionsHeading }}
        keepAction
        onAccept={(key) => (key === "stop" ? void props.store.cancelTask(props.task.id) : props.onReply())}
      />
    </View>
  );
}

function EntryView(props: { entry: Entry; store: Store; now: number; onReply: () => void; onOpenTask?: (id: string) => void }) {
  const task = () => (props.entry as Extract<Entry, { kind: "task" | "question" }>).task;
  const message = () => (props.entry as Extract<Entry, { kind: "message" }>).message;
  return (
    <If
      when={props.entry.kind !== "message"}
      else={
        <If when={message().role === "error"} else={<AssistantMarkdown markdown={message().text} />}>
          <NoticeRow text={errorText(message().text)} narrow />
        </If>
      }
    >
      <If when={props.entry.kind === "question"} else={<TaskLine task={task()} store={props.store} {...(props.onOpenTask ? { onOpenTask: props.onOpenTask } : {})} />}>
        <QuestionCard task={task()} store={props.store} now={props.now} onReply={props.onReply} {...(props.onOpenTask ? { onOpenTask: props.onOpenTask } : {})} />
      </If>
    </If>
  );
}

const entryKey = (e: Entry) => (e.kind === "message" ? `m${e.message.id}` : e.kind === "task" ? e.task.id : `q-${e.task.id}`);

export function ChatPage(props: { store: Store; onOpenSettings?: (section: SettingsKey) => void; onOpenTask?: (id: string) => void }) {
  const store = props.store;
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));
  const focusKey = signal(0);
  const draft = store.composerDraft;
  // The microphone: what is said goes into the field, to be read and sent by hand (screens/voice.tsx).
  const voice = composerVoice({
    store,
    draft,
    setDraft: (text) => draft.set(text),
    transcriptionScope: draft,
    focus: () => focusKey.set(focusKey() + 1),
    ...(props.onOpenSettings ? { openSettings: () => props.onOpenSettings?.("voice") } : {}),
  });
  const restoreDraft = (key: string) => {
    // Never replace a new draft the person started while the old request was pending.
    if (draft().length !== 0) return;
    const text = store.takeDraft(key);
    if (text === undefined) return;
    draft.set(text);
    focusKey.set(focusKey() + 1);
  };

  const blocks = (): Block[] => {
    const entries = arrangeThread(store.messages(), store.tasks(), store.hasOlder());

    const out: Block[] = [];
    let day = "";
    let group: Extract<Block, { kind: "assistant" }> | null = null;
    for (const e of entries) {
      const d = dayKey(e.at);
      if (d !== day) {
        day = d;
        group = null;
        out.push({ kind: "day", key: `day-${d}`, label: dayLabel(e.at, now()) });
      }
      if (e.kind === "message" && e.message.role === "user") {
        group = null;
        out.push({ kind: "user", key: `m${e.message.id}`, text: e.message.text });
        continue;
      }
      if (!group) {
        group = { kind: "assistant", key: `g-${entryKey(e)}`, entries: [] };
        out.push(group);
      }
      group.entries.push(e);
    }
    return out;
  };

  const browserShown = () => {
    const b = store.browser();
    return !!b && b.enabled && b.control !== "nobody" && !!b.viewLink;
  };

  return (
    <Conversation
      onReachTop={() => void store.loadOlder()}
      bottomInset={172 + toastRoom()}
      composer={
        // Moves up while a toast shows, so the toast covers no control (screens/toastRoom.ts).
        <View class="flex-col gap-2 transition-all duration-200" style={{ marginBottom: toastRoom() }} testID="chat-composer">
          {voice.status()}
          <PromptBar
            tall
            labels={{ placeholder: s.composerPlaceholder, ...voice.bar().labels }}
            hideAttach
            hideDictation={voice.bar().hideDictation}
            listening={voice.bar().listening}
            onDictationToggle={voice.bar().onDictationToggle}
            focusKey={focusKey()}
            value={draft()}
            onChange={(text) => draft.set(text)}
            onSend={(text) => store.send(text)}
          />
        </View>
      }
    >
      <Turn>
        <View class="items-center">
          <Text class="text-[11.5px] text-ink-3">
            {store.loadingOlder() ? s.loadingOlder : store.loaded() && !store.hasOlder() && store.messages().length > 0 ? s.beginning : " "}
          </Text>
        </View>
      </Turn>
      <If when={store.loaded() && store.messages().length === 0 && store.pending().length === 0}>
        <Turn>
          <Empty testID="conversation-empty" class="pt-16">
            <EmptyDescription>{s.emptyConversation}</EmptyDescription>
          </Empty>
        </Turn>
      </If>
      <Each of={blocks()} key={(b: Block) => b.key}>
        {(block) => (
          <If
            when={block().kind === "assistant"}
            else={
              <If
                when={block().kind === "user"}
                else={<DateSeparator label={(block() as Extract<Block, { kind: "day" }>).label} />}
              >
                <UserMessage text={(block() as Extract<Block, { kind: "user" }>).text} />
              </If>
            }
          >
            <AssistantMessage>
              <Each
                of={(block() as Extract<Block, { kind: "assistant" }>).entries}
                key={entryKey}
              >
                {(entry) => (
                  <EntryView
                    entry={entry()}
                    store={store}
                    now={now()}
                    onReply={() => focusKey.set(focusKey() + 1)}
                    {...(props.onOpenTask ? { onOpenTask: props.onOpenTask } : {})}
                  />
                )}
              </Each>
            </AssistantMessage>
          </If>
        )}
      </Each>
      <Each of={store.pending()} key={(p: PendingMessage) => p.key}>
        {(p) => (
          <View class="gap-1">
            <UserMessage text={p().text} pending />
            <If when={isRecoverableDraft(p())}>
              <Turn>
                <View class="items-end gap-1 pl-10 sm:pl-24">
                  <Text class="text-[11.5px] text-ink-2">{p().delivery === "not_sent" ? s.messageNotSent : s.deliveryUnconfirmed}</Text>
                  <View class="flex-row gap-1">
                    <Button size="xs" variant="quiet" label={s.restoreDraft} disabled={draft().length !== 0} onPress={() => restoreDraft(p().key)} />
                    <Button size="xs" variant="quiet" label={s.discardDraft} onPress={() => store.takeDraft(p().key)} />
                  </View>
                </View>
              </Turn>
            </If>
          </View>
        )}
      </Each>
      <If when={store.streaming() !== null}>
        <AssistantMessage>
          <AssistantMarkdown markdown={store.streaming() ?? ""} streaming />
        </AssistantMessage>
      </If>
      <If when={browserShown()}>
        <Turn>
          <BrowserBlock store={store} />
        </Turn>
      </If>
      <If when={store.daemonSettings.notReady()}>
        <Turn>
          <NotReady {...(props.onOpenSettings ? { onOpenSettings: props.onOpenSettings } : {})} />
        </Turn>
      </If>
    </Conversation>
  );
}

