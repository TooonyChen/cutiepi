// The one conversation: history with date separators, tasks as status lines
// at the time they started, a question card for each task that waits for an
// answer, the reply being written, the browser block while someone holds the
// browser, and the composer.

import { Text, View, cleanup, signal } from "nsh";
import { AssistantMarkdown, AssistantMessage, Conversation, DateSeparator, Turn, UserMessage } from "../components/Conversation";
import { Icon } from "../components/Icon";
import type { GlyphName } from "../components/icons";
import { PromptBar } from "../components/PromptBar";
import { RecommendationCard, type RecommendationOption } from "../components/RecommendationCard";
import { ThinkingState, type TraceRow } from "../components/ThinkingState";
import { dayKey, dayLabel, duration, shortBrief } from "../data/format";
import type { PendingMessage, Store } from "../data/store";
import type { Message, TaskDetail, TaskView } from "../data/types";
import { s } from "../strings";
import { BrowserBlock } from "./BrowserBlock";

type Entry =
  | { kind: "message"; at: string; message: Message }
  | { kind: "task"; at: string; task: TaskView };

type Block =
  | { kind: "day"; key: string; label: string }
  | { kind: "user"; key: string; text: string }
  | { kind: "assistant"; key: string; entries: Entry[] };

const taskNumber = (id: string) => id.replace(/^\D+/, "") || id;

function taskIcon(task: TaskView): { glyph: GlyphName; tone: string } {
  if (task.status === "done") return { glyph: "check", tone: "text-green" };
  if (task.status === "failed") return { glyph: "x", tone: "text-red" };
  if (task.waiting) return { glyph: "clock", tone: "text-orange" };
  return { glyph: "activity", tone: "text-ink-2" };
}

function taskTitle(task: TaskView): string {
  const title = shortBrief(task.brief);
  if (task.status === "done") return s.taskDone(title);
  if (task.status === "failed") return s.taskFailed(title);
  if (task.waiting) return s.taskWaitingLine(title);
  return s.taskRunning(title);
}

function traceRows(task: TaskView, detail: TaskDetail | undefined): TraceRow[] {
  const rows: TraceRow[] = [{ primary: `${s.brief}：${task.brief}` }];
  for (const q of detail?.questions ?? []) {
    rows.push({ primary: `问：${q.text}` });
    rows.push({ primary: `${s.answerLabel}：${q.answer ?? s.noAnswerYet}` });
  }
  if (detail?.summary) rows.push({ primary: `${s.summaryLabel}：${detail.summary}` });
  if (task.failure) rows.push({ primary: `${s.failureLabel}：${task.failure}` });
  return rows;
}

function TaskLine(props: { task: TaskView; store: Store }) {
  const icon = () => taskIcon(props.task);
  return (
    <View testID={`taskline-${props.task.id}`}>
      <ThinkingState
        variant="reasoning"
        working={props.task.status === "running" && !props.task.waiting}
        activeLabel={taskTitle(props.task)}
        doneLabel={taskTitle(props.task)}
        rows={traceRows(props.task, props.store.details()[props.task.id])}
        defaultExpanded={false}
        onExpandedChange={(open) => {
          if (open) void props.store.loadTask(props.task.id);
        }}
        icon={
          <View class={icon().tone}>
            <Icon glyph={icon().glyph} size={16} strokeWidth={2} />
          </View>
        }
      />
    </View>
  );
}

function QuestionCard(props: { task: TaskView; store: Store; now: number; onReply: () => void }) {
  const question = () => {
    const detail = props.store.details()[props.task.id];
    return detail?.questions.filter((q) => q.answer === undefined).pop();
  };
  const options = (): RecommendationOption[] => [
    {
      key: "reply",
      body: [
        `${s.taskLabel} `,
        { entity: { name: shortBrief(props.task.brief), monogram: taskNumber(props.task.id), color: "#e08a3c" } },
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
        labels={{ title: question()?.text ?? shortBrief(props.task.brief), alternatives: s.otherOptions, otherOptions: s.otherOptionsHeading }}
        keepAction
        onAccept={(key) => (key === "stop" ? void props.store.cancelTask(props.task.id) : props.onReply())}
      />
    </View>
  );
}

function EntryView(props: { entry: Entry; store: Store; now: number; onReply: () => void }) {
  const task = () => (props.entry as Extract<Entry, { kind: "task" }>).task;
  const message = () => (props.entry as Extract<Entry, { kind: "message" }>).message;
  return (
    <If
      when={props.entry.kind === "task"}
      else={
        <If when={message().role === "error"} else={<AssistantMarkdown markdown={message().text} />}>
          <View class="max-w-[620px] flex-row items-start gap-2">
            <View class="mt-[7px] size-1.5 shrink-0 rounded-full bg-red" />
            <Text class="select-text min-w-0 flex-1 text-[12.5px] leading-[20px] text-ink-3">{message().text}</Text>
          </View>
        </If>
      }
    >
      <View class="flex-col gap-4">
        <TaskLine task={task()} store={props.store} />
        <If when={task().status === "running" && task().waiting}>
          <QuestionCard task={task()} store={props.store} now={props.now} onReply={props.onReply} />
        </If>
      </View>
    </If>
  );
}

export function ChatPage(props: { store: Store }) {
  const store = props.store;
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(tick));
  const focusKey = signal(0);

  const blocks = (): Block[] => {
    const messages = store.messages();
    const first = messages[0];
    const entries: Entry[] = messages.map((m) => ({ kind: "message", at: m.at, message: m }));
    for (const task of store.tasks()) {
      // Tasks that started before the history on screen belong to the history not loaded yet.
      if (first && Date.parse(task.createdAt) < Date.parse(first.at) && store.hasOlder()) continue;
      entries.push({ kind: "task", at: task.createdAt, task });
    }
    entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.kind === "message" ? -1 : 1));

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
        group = { kind: "assistant", key: e.kind === "message" ? `g-m${e.message.id}` : `g-${e.task.id}`, entries: [] };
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
      composer={
        <PromptBar
          tall
          labels={{ placeholder: s.composerPlaceholder }}
          models={[{ key: "default", name: s.defaultModel, tag: "" }]}
          model="default"
          hideAttach
          hideDictation
          focusKey={focusKey()}
          onSend={(text) => store.send(text)}
        />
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
          <View class="items-center pt-16">
            <Text class="text-[14px] text-ink-3">{s.emptyConversation}</Text>
          </View>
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
                key={(e: Entry) => (e.kind === "task" ? e.task.id : `m${e.message.id}`)}
              >
                {(entry) => <EntryView entry={entry()} store={store} now={now()} onReply={() => focusKey.set(focusKey() + 1)} />}
              </Each>
            </AssistantMessage>
          </If>
        )}
      </Each>
      <Each of={store.pending()} key={(p: PendingMessage) => p.key}>
        {(p) => <UserMessage text={p().text} pending />}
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
    </Conversation>
  );
}

