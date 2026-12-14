// One task's own page, in place of the main window's content: a header with the way back,
// the task's name and its status (and 停止 while it runs, asking first), then the task's
// conversation (see data/taskThread.ts): the brief, what its session wrote (streaming as it
// writes), its steps folded into runs (Beautiful UI's ToolChips; the step the running task is
// on stays open), the person's own words on the right, questions and who answered them, quiet
// lines for notices and reopenings, and the result (shadcn-nsh's Card). While the task runs, a
// LoadingState says what it is doing. At the bottom the composer talks to the task directly;
// while the task waits on a question, the question card (Beautiful UI's RecommendationCard)
// sits above it and the composer takes the focus. What a message came to is a Toast.
// Tool output is shown as plain text, never as markup.
// A parent task (one that started subtasks) shows them in a strip under the header (Beautiful UI
// Buttons as chips with their state icons; a stop control on hover or focus that asks first),
// folded to one line on a phone, and its total tokens with them in a muted line; in its
// conversation each subtask it started, each question and result of one, is a shadcn-nsh Item
// that opens the subtask's page, and a subtask it stopped a quiet line. A subtask's page names
// its parent in the header ("parent › subtask"; the parent's label and back open the parent);
// when the daemon refuses a message because the parent has finished, the composer gives way to
// a shadcn-nsh Alert that says to write to the parent, with a way to open it.

import { Text, View, cleanup, effect, platform, signal, windowSize } from "nsh";
import { Button } from "../components/Button";
import { AssistantMarkdown, AssistantMessage, AssistantText, Conversation, DateSeparator, NoticeRow, Turn, UserMessage } from "../components/Conversation";
import { Icon } from "../components/Icon";
import { LoaderGrid, LoadingState } from "../components/LoadingState";
import { PromptBar } from "../components/PromptBar";
import { RecommendationCard, type RecommendationOption } from "../components/RecommendationCard";
import { ToolChips, type ToolStep } from "../components/ToolChips";
import type { GlyphName } from "../components/icons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Alert, ALERT_ICON, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "../components/ui/item";
import { Pressable } from "../components/ui/pressable";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "../components/ui/code-block";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { toast } from "../components/ui/toast";
import { saveWebArtifact } from "../data/webArtifact";
import type { TaskArtifact } from "../data/types";
import { dayLabel, duration, shortTime } from "../data/format";
import { taskLabel } from "../data/names";
import type { Store } from "../data/store";
import type { PendingTaskMessage, TaskSendResult } from "../data/taskConversation";
import {
  type TaskBlock,
  type TaskItem,
  arrangeTask,
  currentStep,
  firstLine,
  inputKind,
  openQuestion,
  subtaskBriefs,
  taskWorking,
  toolKind,
  toolName,
} from "../data/taskThread";
import type { StepEntry, SubtaskView, TaskView } from "../data/types";
import { s } from "../strings";
import { type Look, LookIcon } from "./followups";
import type { SettingsKey } from "./settings/Settings";
import { SubtaskIcons, listedTask, runningSubtasks, subtaskLabel, subtaskLook } from "./subtasks";
import { toastRoom } from "./toastRoom";
import { composerVoice, withDictated } from "./voice";

/** The newer of two views of the task (the page's and the live list's). */
function newer(a: TaskView | null | undefined, b: TaskView | null | undefined): TaskView | null {
  if (!a) return b ?? null;
  if (!b) return a;
  const threadAt = Date.parse(a.updatedAt);
  const listAt = Date.parse(b.updatedAt);
  // Pending questions can change without a ledger write. On a tie trust the
  // dedicated thread read (also updated by live events), unless it is legacy.
  return listAt > threadAt || (listAt === threadAt && a.pendingQuestionId === undefined) ? b : a;
}

/**
 * The task's status as an icon (a turning loader while it works), with its words for screen
 * readers; a subtask its parent stopped at the person's request shows a stopped icon.
 */
function statusOf(task: TaskView): { text: string; glyph: GlyphName; tone: string; spin: boolean } {
  const look = subtaskLook(task);
  return { text: look.label, glyph: look.glyph, tone: look.tone, spin: look.spin };
}

/** Steps as ToolChips rows: the tool, its status as the row's icon, the one-line summary as the chip, the output as plain lines. */
export function toolSteps(steps: readonly StepEntry[]): ToolStep[] {
  return steps.map((step) => {
    const lines = (step.output ?? "").replace(/\s+$/, "").split("\n");
    const detail =
      step.status === "running"
        ? [{ text: s.taskStepStillRunning }]
        : step.output
          ? [...lines.map((text) => ({ text })), ...(step.outputTruncated ? [{ text: s.taskStepCut(step.outputChars ?? 0) }] : [])]
          : [{ text: s.taskStepNoOutput }];
    const status = step.status === "running" ? "running" : step.status === "error" ? "failed" : step.status === "interrupted" ? "stopped" : undefined;
    return {
      key: stepKey(step),
      kind: toolKind(step.tool),
      label: toolName(step.tool),
      // No chip: nothing of what a step was called with shows until its row is opened.
      chip: "",
      mono: true,
      detailMono: true,
      detail,
      ...(status ? { status } : {}),
    };
  });
}

/** A run's folded line: "Running N commands" while one of them runs, then "Ran N commands" (and how many failed). */
function stepsHeader(item: Extract<TaskItem, { kind: "steps" }>): string {
  const n = item.steps.length;
  if (item.steps.some((step) => step.status === "running")) return s.taskRunningCmdsFor(n);
  const failed = item.steps.filter((step) => step.status === "error" || step.status === "interrupted").length;
  return failed > 0 ? s.taskStepsFailed(s.taskRanFor(n), failed) : s.taskRanFor(n);
}

const INPUT_LABEL = { command: () => s.stepCommand, path: () => s.stepPath, url: () => s.stepUrl, input: () => s.stepInput };

/**
 * An open step: what it was called with and what came back, each in shadcn-nsh's CodeBlock (the
 * owner's choice) with its heading and a copy button. The output is the tool's own text, untrusted:
 * plain text in one colour with no Markdown, markup or links, wrapped as in a terminal, and copied
 * exactly as it came. A failed step's output is in the block's danger tone.
 */
function StepDetail(props: { step: StepEntry }) {
  const output = () => props.step.output ?? "";
  const kind = () => inputKind(props.step.tool, props.step.summary);
  return (
    <>
      <CodeBlock size="sm" testID={`step-input-${props.step.n}`}>
        <CodeBlockHeader>
          <CodeBlockTitle>{INPUT_LABEL[kind()]()}</CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={props.step.summary} testID={`step-input-${props.step.n}-copy`} />
          </CodeBlockActions>
        </CodeBlockHeader>
        <If when={kind() === "command"} else={<CodeBlockContent wrap>{props.step.summary}</CodeBlockContent>}>
          <CodeBlockContent wrap language="bash">
            {props.step.summary}
          </CodeBlockContent>
        </If>
      </CodeBlock>
      <If when={props.step.status !== "running" && output() !== ""}>
        <CodeBlock size="sm" variant={props.step.status === "error" ? "destructive" : "default"} testID={`step-output-${props.step.n}`}>
          <CodeBlockHeader>
            <CodeBlockTitle>{s.stepOutput}</CodeBlockTitle>
            <CodeBlockActions>
              <CodeBlockCopyButton value={output()} testID={`step-output-${props.step.n}-copy`} />
            </CodeBlockActions>
          </CodeBlockHeader>
          <CodeBlockContent wrap>{output()}</CodeBlockContent>
        </CodeBlock>
      </If>
      <If when={props.step.outputTruncated}>
        <Text class="text-[11.5px] text-ink-3">{s.taskStepCut(props.step.outputChars ?? 0)}</Text>
      </If>
      <If when={props.step.status !== "running" && output() === ""}>
        <Text class="text-[11.5px] text-ink-3">{s.taskStepNoOutput}</Text>
      </If>
    </>
  );
}

const stepKey = (step: StepEntry) => step.id || `n${step.n}`;

/** A run of steps in the three levels (also a follow-up check's record, screens/FollowupPage.tsx). */
export function Steps(props: { item: Extract<TaskItem, { kind: "steps" }> }) {
  return (
    <View testID={`task-steps-${props.item.key}`}>
      <ToolChips
        wide
        steps={toolSteps(props.item.steps)}
        labels={{ header: stepsHeader(props.item), more: "" }}
        working={props.item.steps.some((step) => step.status === "running")}
        defaultOpen={false}
        renderDetail={(step) => (
          <If when={props.item.steps.find((entry) => stepKey(entry) === step.key)}>{(entry) => <StepDetail step={entry()} />}</If>
        )}
      />
    </View>
  );
}

function Result(props: { item: Extract<TaskItem, { kind: "result" }> }) {
  const look = () => subtaskLook({ status: props.item.status, waiting: false, ...(props.item.stoppedByParent ? { stoppedByParent: true } : {}) });
  const title = () => (props.item.status === "done" ? s.taskResultDone : props.item.stoppedByParent ? s.taskResultStopped : s.taskResultFailed);
  return (
    <Card class="max-w-[620px]" testID="task-result">
      <CardHeader>
        <View class="flex-row items-center gap-2">
          <LookIcon look={look()} />
          <CardTitle>{title()}</CardTitle>
        </View>
      </CardHeader>
      <If when={props.item.summary ?? props.item.failure}>
        <CardContent>
          <Text class="select-text text-[13px] leading-[21px] text-ink-2">{props.item.summary ?? props.item.failure ?? ""}</Text>
        </CardContent>
      </If>
    </Card>
  );
}

/** What the subtask rows of a parent's conversation need: the labels, the states, the tokens, the way to a page. */
interface SubtaskContext {
  /** A subtask receives requester messages from its parent, not from cutiepi directly. */
  hasParent(): boolean;
  /** A subtask's brief by id. */
  brief(id: string): string;
  /** The subtask as its parent lists it, for its state. */
  view(id: string): SubtaskView | undefined;
  tokens(id: string): number | undefined;
  open(id: string): void;
}

/**
 * A subtask in the parent's conversation, as a row like a step's: its state icon, what happened
 * ("开了子任务：label", a question with the waiting colour, a result with its first line), the
 * tokens when known, and a chevron; pressed, it opens the subtask's page.
 */
function SubtaskRow(props: {
  ctx: SubtaskContext;
  taskId: string;
  testID: string;
  look: Look;
  title: string;
  description?: string;
  tokens?: number | undefined;
  waiting?: boolean;
}) {
  return (
    <Pressable onPress={() => props.ctx.open(props.taskId)} accessibilityLabel={`${props.title} ${props.look.label}`} testID={props.testID} class="max-w-[620px]">
      <Item variant="outline" size="sm" selectable={false} class={props.waiting ? "border-orange" : ""}>
        <ItemMedia>
          <LookIcon look={props.look} />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{props.title}</ItemTitle>
          <If when={props.description}>
            <ItemDescription class="select-text">{props.description ?? ""}</ItemDescription>
          </If>
        </ItemContent>
        <ItemActions>
          <If when={props.tokens !== undefined}>
            <Text class="text-[12px] tabular-nums text-ink-3">{s.tokensOwn(s.tokenCount(props.tokens ?? 0))}</Text>
          </If>
          <View class="text-ink-3">
            <Icon glyph="chevronRight" size={15} />
          </View>
        </ItemActions>
      </Item>
    </Pressable>
  );
}

function SubtaskItem(props: { item: Extract<TaskItem, { kind: "subtaskStarted" | "subtaskQuestion" | "subtaskResult" | "subtaskStopped" }>; ctx: SubtaskContext }) {
  const id = props.item.taskId;
  const label = () => subtaskLabel(props.ctx.brief(id) || (props.item.kind === "subtaskStarted" ? props.item.text : id), 40);
  const state = (): Pick<SubtaskView, "status" | "waiting" | "stoppedByParent"> => props.ctx.view(id) ?? { status: "running", waiting: false };
  switch (props.item.kind) {
    case "subtaskStarted":
      return (
        <SubtaskRow
          ctx={props.ctx}
          taskId={id}
          testID={`subtask-started-${id}`}
          look={subtaskLook(state())}
          title={s.subtaskStarted(label())}
          tokens={props.ctx.tokens(id)}
        />
      );
    case "subtaskQuestion": {
      const waiting = () => state().status === "running" && state().waiting;
      return (
        <SubtaskRow
          ctx={props.ctx}
          taskId={id}
          testID={`subtask-question-${props.item.key}`}
          look={waiting() ? subtaskLook({ status: "running", waiting: true }) : { glyph: "unknown", tone: "text-ink-3", label: s.questionLabel, spin: false }}
          title={s.subtaskAsks(label())}
          description={props.item.text}
          waiting={waiting()}
        />
      );
    }
    case "subtaskResult": {
      const stopped = () => props.item.kind === "subtaskResult" && props.item.status === "failed" && state().stoppedByParent === true;
      const status = props.item.status;
      return (
        <SubtaskRow
          ctx={props.ctx}
          taskId={id}
          testID={`subtask-result-${props.item.key}`}
          look={subtaskLook({ status, waiting: false, ...(stopped() ? { stoppedByParent: true } : {}) })}
          title={status === "done" ? s.subtaskDone(label()) : stopped() ? s.subtaskWasStopped(label()) : s.subtaskFailed(label())}
          description={firstLine(props.item.text)}
        />
      );
    }
    case "subtaskStopped":
      return <NoticeRow text={s.subtaskStoppedLine(label(), props.item.text)} narrow />;
  }
}

/** One piece of the session's side; its kind never changes for its key. */
function ItemView(props: { item: TaskItem; ctx: SubtaskContext }) {
  const item = props.item;
  switch (item.kind) {
    case "brief":
      return <AssistantText lead>{s.labelled(s.brief, (props.item as typeof item).text)}</AssistantText>;
    case "assistant":
      return <AssistantMarkdown markdown={(props.item as typeof item).text} />;
    case "steps":
      return <Steps item={props.item as typeof item} />;
    case "question":
      return <AssistantText>{s.labelled(s.taskAsks, (props.item as typeof item).text)}</AssistantText>;
    case "requester":
      return (
        <AssistantText lead>
          {s.labelled(s.taskRequesterWrote(props.ctx.hasParent(), (props.item as typeof item).withPersonMessage), (props.item as typeof item).text)}
        </AssistantText>
      );
    case "answer":
      return item.by === "nobody" ? (
        <NoticeRow text={s.taskNoAnswer((props.item as typeof item).text)} narrow />
      ) : (
        <AssistantText lead>
          {s.labelled(s.taskRequesterAnswered(props.ctx.hasParent(), (props.item as typeof item).withPersonMessage), (props.item as typeof item).text)}
        </AssistantText>
      );
    case "result":
      return <Result item={props.item as typeof item} />;
    case "notice":
      return <NoticeRow text={(props.item as typeof item).text} narrow />;
    case "peer":
      return <AssistantText lead>{s.labelled(s.taskPeer, (props.item as typeof item).text)}</AssistantText>;
    case "subtaskStarted":
    case "subtaskQuestion":
    case "subtaskResult":
    case "subtaskStopped":
      return <SubtaskItem item={props.item as typeof item} ctx={props.ctx} />;
  }
}

function BlockView(props: { block: TaskBlock; now: number; ctx: SubtaskContext }) {
  const block = props.block;
  switch (block.kind) {
    case "day":
      return <DateSeparator label={dayLabel((props.block as typeof block).at, props.now)} />;
    case "reopened":
      return (
        <DateSeparator
          label={s.taskReopenedMarker(shortTime((props.block as typeof block).at, props.now), (props.block as typeof block).by, props.ctx.hasParent())}
        />
      );
    case "person":
      return block.answer ? (
        <View class="flex-col gap-1.5">
          <Turn>
            <View class="flex-row justify-end">
              <Text class="text-[11.5px] text-ink-3">{s.taskYouAnswered}</Text>
            </View>
          </Turn>
          <UserMessage text={(props.block as typeof block).text} />
        </View>
      ) : (
        <UserMessage text={(props.block as typeof block).text} />
      );
    case "group":
      return (
        <AssistantMessage>
          <Each of={(props.block as typeof block).items} key={(i: TaskItem) => i.key}>
            {(i) => <ItemView item={i()} ctx={props.ctx} />}
          </Each>
        </AssistantMessage>
      );
  }
}

/** A message's outcome or refusal, in the app's words. */
export function outcomeText(result: TaskSendResult): string {
  if (result.ok) {
    if (result.outcome === "answered") return s.taskAnsweredToast;
    if (result.outcome === "reopened") return s.taskReopenedToast;
    return s.taskSteeredToast;
  }
  return result.tooOld ? s.taskRefusedTooOld : s.taskRefusedFor(result.code, result.reason);
}

/**
 * A parent's subtasks under the header: its count and each one as a chip (its state icon and
 * label; pressed, its page), with a stop control on hover or focus (always on a phone) that asks
 * first. Folded, one line: the count and the state icons.
 */
function SubtaskStrip(props: { task: TaskView; compact: boolean; onOpen: (id: string) => void; onStop: (sub: SubtaskView) => void }) {
  const subs = () => props.task.subtasks ?? [];
  const open = signal(!props.compact);
  return (
    <View class="shrink-0 flex-row flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-1.5 sm:px-4" testID="subtask-strip">
      <If
        when={open()}
        else={
          <View class="min-w-0 flex-1 flex-row">
            <Button
              variant="quiet"
              size="xs"
              label={s.subtasksFor(subs().length)}
              leading={<Icon glyph="subtasks" size={14} />}
              trailing={
                <View class="flex-row items-center gap-2 text-ink-3">
                  <SubtaskIcons subtasks={subs()} size={14} />
                  <Icon glyph="chevronDown" size={13} />
                </View>
              }
              expanded={false}
              onPress={() => open.set(true)}
              testID="subtask-strip-toggle"
            />
          </View>
        }
      >
        <View class="flex-row items-center gap-1.5 px-1 text-ink-3">
          <Icon glyph="subtasks" size={14} />
          <Text class="text-[12px] text-ink-2">{s.subtasksFor(subs().length)}</Text>
        </View>
        <Each of={subs()} key={(sub: SubtaskView) => sub.id}>
          {(sub) => {
            const look = () => subtaskLook(sub());
            const label = () => subtaskLabel(sub().brief, 24);
            return (
              <View class="group flex-row items-center rounded-full border border-line" testID={`subtask-chip-${sub().id}`}>
                <Button
                  variant="quiet"
                  size="xs"
                  label={label()}
                  leading={<LookIcon look={look()} size={13} />}
                  accessibilityLabel={s.labelWithState(label(), look().label)}
                  onPress={() => props.onOpen(sub().id)}
                  testID={`subtask-open-${sub().id}`}
                />
                <If when={sub().status === "running"}>
                  <Button
                    variant="quiet"
                    size="xs"
                    class={`-ml-1 size-6 px-0 text-ink-3 ${props.compact ? "" : "opacity-0 group-hover:opacity-100 focus:opacity-100"}`}
                    leading={<Icon glyph="x" size={12} />}
                    accessibilityLabel={s.subtaskStopFor(label())}
                    onPress={() => props.onStop(sub())}
                    testID={`subtask-stop-${sub().id}`}
                  />
                </If>
              </View>
            );
          }}
        </Each>
        <View class="min-w-0 flex-1" />
        <Button
          variant="quiet"
          size="xs"
          label={s.subtasksFold}
          trailing={<Icon glyph="chevronUp" size={13} />}
          expanded
          onPress={() => open.set(false)}
          testID="subtask-strip-toggle"
        />
      </If>
    </View>
  );
}

export function TaskPage(props: {
  store: Store;
  id: string;
  onBack: () => void;
  /** Opens another task's page (a subtask, or a subtask's parent); `replace` puts it in this page's place in the history. */
  onOpenTask?: (id: string, replace?: boolean) => void;
  onOpenSettings?: (section: SettingsKey) => void;
}) {
  const store = props.store;
  const conversation = store.openTask(props.id);
  cleanup(() => conversation.close());
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(tick));
  const draft = signal("");
  // Once someone starts writing, the text is tied to the question they saw (or to no question).
  // Live updates from another device may replace that question before they press Send.
  let draftQuestion: ReturnType<typeof openQuestion> | null;
  let draftRevision = 0;
  let pageOpen = true;
  cleanup(() => (pageOpen = false));
  function writeDraft(text: string) {
    if (draft() !== text) draftRevision++;
    draft.set(text);
  }
  function changeDraft(text: string) {
    if (!text.trim()) draftQuestion = undefined;
    else if (!draft().trim()) draftQuestion = question() ?? null;
    writeDraft(text);
  }
  const focusKey = signal(0);
  const askStop = signal(false);
  /** The subtask the question before stopping one is about. */
  const stoppingSub = signal<SubtaskView | null>(null);
  /** The daemon refused a message because this subtask's parent has finished (`parent_not_running`). */
  const parentEnded = signal(false);
  const compact = () => windowSize().width < 720;
  // The microphone, as in the conversation: the text goes into the field, nothing is sent.
  const voice = composerVoice({
    store,
    draft,
    setDraft: changeDraft,
    captureInsertion: captureTaskDictation,
    focus: () => focusKey.set(focusKey() + 1),
    ...(props.onOpenSettings ? { openSettings: () => props.onOpenSettings?.("voice") } : {}),
  });
  /** A question just answered here: its card goes at once, before the task says so. */
  const answered = signal<number | null>(null);

  const task = () => newer(conversation.task(), store.tasks().find((t) => t.id === props.id));
  const label = () => {
    const current = task();
    return current ? taskLabel(current, store.triggers()) : props.id;
  };
  const running = () => task()?.status === "running";
  const downloading = signal<string | null>(null);
  async function download(artifact: TaskArtifact) {
    if (downloading() !== null) return;
    downloading.set(artifact.id);
    try {
      const bytes = await store.fetchTaskArtifact(props.id, artifact.id);
      saveWebArtifact(bytes, artifact.name);
    } catch {
      toast.error(s.taskFileUnavailable, { id: "task-artifact", testID: "task-artifact-error" });
    } finally {
      downloading.set(null);
    }
  }
  /** The parent of a subtask, as the list or its detail shows it; asked for once when neither has it. */
  const parentId = () => task()?.parent;
  const parentTask = (): TaskView | undefined => {
    const id = parentId();
    if (!id) return undefined;
    return store.tasks().find((t) => t.id === id) ?? store.details()[id];
  };
  let parentAsked = false;
  effect(() => {
    const id = parentId();
    if (id && !parentTask() && !parentAsked) {
      parentAsked = true;
      void store.loadTask(id);
    }
  });
  const parentLabel = () => {
    const parent = parentTask();
    return parent ? taskLabel(parent, store.triggers()) : (parentId() ?? "");
  };
  // A parent that runs again (reopened) can take this subtask's messages again.
  effect(() => {
    if (parentTask()?.status === "running") parentEnded.set(false);
  });
  const openParent = () => {
    const id = parentId();
    if (id) props.onOpenTask?.(id, true);
  };
  const back = () => (parentId() && props.onOpenTask ? openParent() : props.onBack());
  const subtasks = () => task()?.subtasks ?? [];
  const subtaskContext: SubtaskContext = {
    hasParent: () => !!parentId(),
    brief: (id) => subtaskBriefs(conversation.entries(), task())[id] ?? "",
    view: (id) => subtasks().find((sub) => sub.id === id),
    tokens: (id) => listedTask(store, id)?.tokens,
    open: (id) => props.onOpenTask?.(id),
  };
  const blocks = () => arrangeTask(conversation.entries());
  const question = () => {
    const q = openQuestion(conversation.entries(), task());
    return q && q.n !== answered() ? q : undefined;
  };
  function dictationContext(): string {
    const view = task();
    const active = question();
    // Also distinguish "no question" before and after another client answered one.
    const entries = conversation.entries();
    let boundary: number | undefined;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (entry?.kind === "question" || entry?.kind === "answer" || entry?.kind === "reopened") {
        boundary = entry.n;
        break;
      }
    }
    return JSON.stringify([view?.status, view?.reopened, view?.waiting, active?.n, active?.questionId, boundary]);
  }

  function captureTaskDictation(): (text: string) => boolean {
    const context = dictationContext();
    const revision = draftRevision;
    const startedFor = question();
    const target = draft().trim() ? draftQuestion : startedFor ?? null;
    const matches = (target?.n ?? null) === (startedFor?.n ?? null) &&
      (target?.questionId ?? null) === (startedFor?.questionId ?? null);
    const note = (text: string) => toast(text, { id: "voice", testID: "voice-note" });
    return (text) => {
      if (!pageOpen) return false;
      if (draftRevision !== revision) {
        note(s.taskDictationDraftChanged);
        return false;
      }
      if (!matches) {
        note(s.taskDictationQuestionChanged);
        return false;
      }
      if (dictationContext() !== context) {
        if (target?.questionId) {
          // Nothing newer was typed. Keep the words, still bound to the old question.
          draftQuestion = target;
          writeDraft(withDictated(draft(), text));
          note(s.taskDictationEarlierQuestion);
          return true;
        }
        note(s.taskDictationQuestionChanged);
        return false;
      }
      changeDraft(withDictated(draft(), text));
      return true;
    };
  }

  const working = () => taskWorking(task()) && conversation.streaming() === null;
  /** A parent that is not running a tool and has subtasks at work is waiting for them. */
  const waitingFor = () => runningSubtasks(task()).length;
  /** The tool the task is running now, if any; without one it is thinking. */
  const runningTool = () => {
    const step = currentStep(conversation.entries());
    return step ? toolName(step.tool) : null;
  };
  const elapsed = () => {
    const list = conversation.entries();
    const since = currentStep(list)?.at ?? list[list.length - 1]?.at ?? task()?.updatedAt;
    return since ? Math.max(0, Math.round((now() - Date.parse(since)) / 1000)) : 0;
  };
  const placeholder = () => {
    const current = task();
    if (current && current.status !== "running") return s.taskComposerFinished;
    if (question()) return s.taskComposerWaiting;
    return s.taskComposerRunning;
  };

  // A question to answer takes the composer's focus, so answering is one step.
  let focused: number | undefined;
  effect(() => {
    const q = question();
    if (!q || q.n === focused) return;
    focused = q.n;
    // After the composer is on screen.
    setTimeout(() => focusKey.set(focusKey() + 1), 50);
  });

  const send = async (text: string) => {
    const current = question();
    const asked = draftQuestion === undefined ? current ?? null : draftQuestion;
    const restoreDraft = () => {
      if (draft()) return;
      draftQuestion = asked;
      writeDraft(text);
    };
    const refuseDraft = async (code: "question_changed" | "question_unavailable") => {
      // PromptBar clears after invoking onSend. Put a refused draft back afterwards.
      await Promise.resolve();
      restoreDraft();
      toast.error(s.taskRefusedFor(code, ""), { id: "task-message", testID: "task-refusal" });
    };
    if (asked && !asked.questionId) return refuseDraft("question_unavailable");
    if (asked && current?.questionId !== asked.questionId) return refuseDraft("question_changed");
    if (!asked && task()?.waiting) return refuseDraft(current ? "question_changed" : "question_unavailable");
    changeDraft("");
    const result = await conversation.send(text, asked?.questionId);
    if (result.ok) {
      if (result.outcome === "answered" && asked) answered.set(asked.n);
      toast.success(outcomeText(result), { id: "task-message", testID: "task-outcome" });
      return;
    }
    restoreDraft();
    if (!result.ok && result.code === "parent_not_running") parentEnded.set(true);
    toast.error(outcomeText(result), { id: "task-message", testID: "task-refusal" });
  };

  const options = (): RecommendationOption[] => {
    const current = task();
    const q = question();
    return [
      {
        key: "reply",
        body: [
          `${s.taskLabel} `,
          { entity: { name: label(), monogram: props.id.replace(/^\D+/, "") || props.id, color: "#e08a3c" } },
          ` ${s.waitingFor} `,
          { value: duration(q?.at ?? current?.updatedAt ?? new Date(now()).toISOString(), new Date(now()).toISOString()), tone: "green" },
        ],
        short: s.reply,
        signal: 3,
        tone: "green",
        label: s.waitingYou,
        cta: s.reply,
        ctaVariant: "accent",
      },
      { key: "stop", body: [s.stopTaskShort], short: s.stopTask, signal: 0, tone: "neutral", label: s.stopTask, cta: s.stopTask, ctaVariant: "primary" },
    ];
  };

  const status = () => {
    const current = task();
    return current ? statusOf(current) : null;
  };

  return (
    <View class="min-h-0 flex-1 flex-col" testID="task-page">
      <View class="h-12 shrink-0 flex-row items-center gap-2 border-b border-line px-2.5 sm:px-4">
        <Button
          variant="quiet"
          size="xs"
          label={s.taskBack}
          leading={<Icon glyph="chevronLeft" size={15} />}
          onPress={back}
          testID="task-back"
        />
        <If when={parentId()}>
          <View class="min-w-0 shrink flex-row items-center gap-1 text-ink-3" testID="task-parent">
            <Button
              variant="quiet"
              size="xs"
              class="min-w-0 shrink text-ink-2"
              label={parentLabel()}
              accessibilityLabel={s.openParentFor(parentLabel())}
              onPress={openParent}
              testID="task-parent-open"
            />
            <Icon glyph="chevronRight" size={13} />
          </View>
        </If>
        <Text class="min-w-0 shrink truncate text-[13.5px] font-semibold text-ink" testID="task-title">
          {label()}
        </Text>
        <If when={status()}>
          {(st) => (
            <View class={`shrink-0 justify-center ${st().tone}`} accessibilityLabel={st().text} testID="task-status">
              <View
                class={st().spin ? "animate-spin" : ""}
                style={st().spin ? { animationDuration: 900, animationTimingFunction: "linear" } : {}}
              >
                <Icon glyph={st().glyph} size={15} />
              </View>
            </View>
          )}
        </If>
        <If when={(task()?.reopened ?? 0) > 0}>
          <View
            class="shrink-0 flex-row items-center gap-0.5 text-ink-3"
            accessibilityLabel={s.taskReopenedFor(task()?.reopened ?? 0)}
            testID="task-reopened"
          >
            <Icon glyph="reopened" size={13} />
            <Text class="text-[12px] tabular-nums text-ink-3">{String(task()?.reopened ?? 0)}</Text>
          </View>
        </If>
        <If when={!compact() && task() && (task()?.subtasks?.length || task()?.parent)}>
          <Text class="shrink-0 text-[12px] tabular-nums text-ink-3" testID="task-tokens">
            {task()?.tokensWithSubtasks !== undefined
              ? s.tokensWithSubtasks(s.tokenCount(task()?.tokensWithSubtasks ?? 0))
              : s.tokensOwn(s.tokenCount(task()?.tokens ?? 0))}
          </Text>
        </If>
        <View class="min-w-0 flex-1" />
        <If when={running()}>
          <Button variant="secondary" size="xs" label={s.stop} leading={<Icon glyph="stop" size={12} />} onPress={() => askStop.set(true)} testID="task-stop" />
        </If>
      </View>
      <If when={task()?.subtasks?.length ? task() : null}>
        {(parent) => (
          <SubtaskStrip
            task={parent()}
            compact={compact()}
            onOpen={(id) => props.onOpenTask?.(id)}
            onStop={(sub) => stoppingSub.set(sub)}
          />
        )}
      </If>
      <If when={conversation.state() === "ready"}>
        <Conversation
          onReachTop={() => void conversation.loadOlder()}
          bottomInset={(question() ? 380 : 172) + toastRoom()}
          composer={
            <View class="flex-col gap-2.5 transition-all duration-200" style={{ marginBottom: toastRoom() }} testID="task-composer">
              <If when={question()}>
                {(q) => (
                  <View testID="task-question">
                    <RecommendationCard
                      options={options()}
                      labels={{ title: q().text, alternatives: s.otherOptions, otherOptions: s.otherOptionsHeading }}
                      keepAction
                      onAccept={(key) => (key === "stop" ? askStop.set(true) : focusKey.set(focusKey() + 1))}
                    />
                  </View>
                )}
              </If>
              <If when={parentEnded() && parentId()}>
                <Alert testID="task-parent-ended">
                  <View class="text-ink-3">
                    <Icon glyph="subtasks" size={ALERT_ICON} />
                  </View>
                  <AlertTitle>{s.parentEndedTitle}</AlertTitle>
                  <AlertDescription>
                    <Text>{s.parentEndedBody}</Text>
                    <View class="flex-row pt-1.5">
                      <Button variant="primary" size="sm" label={s.openParent} onPress={openParent} testID="task-parent-ended-open" />
                    </View>
                  </AlertDescription>
                </Alert>
              </If>
              <If when={!(parentEnded() && parentId())}>
              {voice.status()}
              <PromptBar
                tall
                labels={{ placeholder: placeholder(), ...voice.bar().labels }}
                hideAttach
                hideDictation={voice.bar().hideDictation}
                listening={voice.bar().listening}
                onDictationToggle={voice.bar().onDictationToggle}
                focusKey={focusKey()}
                value={draft()}
                onChange={changeDraft}
                onSend={(text) => void send(text)}
              />
              </If>
            </View>
          }
        >
          <Turn>
            <View class="items-center">
              <Text class="text-[11.5px] text-ink-3">
                {conversation.loadingOlder() ? s.taskLoadingOlder : !conversation.hasOlder() && conversation.entries().length > 0 ? s.taskBeginning : " "}
              </Text>
            </View>
          </Turn>
          <Each of={blocks()} key={(b: TaskBlock) => b.key}>
            {(block) => <BlockView block={block()} now={now()} ctx={subtaskContext} />}
          </Each>
          <If when={platform.os === "web" && task()?.artifacts?.length}>
            <Turn>
              <Card class="max-w-[620px]" testID="task-artifacts">
                <CardHeader><CardTitle>{s.taskFiles}</CardTitle></CardHeader>
                <CardContent class="flex-col items-start gap-2">
                  <Each of={task()?.artifacts ?? []} key={(file: TaskArtifact) => file.id}>
                    {(file) => (
                      <Button variant="secondary" size="sm" class="max-w-full"
                        leading={<Icon glyph="file" size={15} />}
                        label={file().name}
                        disabled={downloading() !== null}
                        accessibilityLabel={s.downloadTaskFile(file().name)}
                        onPress={() => void download(file())}
                        testID={`task-artifact-${file().id}`}
                      />
                    )}
                  </Each>
                </CardContent>
              </Card>
            </Turn>
          </If>
          <Each of={conversation.pending()} key={(p: PendingTaskMessage) => p.key}>
            {(p) => <UserMessage text={p().text} pending />}
          </Each>
          <If when={conversation.streaming() !== null}>
            <AssistantMessage>
              {/* After a reconnect the pieces may be a message's tail: an ellipsis says its beginning is missing. */}
              <AssistantMarkdown markdown={`${conversation.streamingPartial() ? "… " : ""}${conversation.streaming() ?? ""}`} streaming />
            </AssistantMessage>
          </If>
          <If when={working()}>
            <Turn>
              <View testID="task-headline">
                <If
                  when={runningTool()}
                  else={
                    <If
                      when={waitingFor() > 0}
                      else={
                        <View role="progressbar" accessibilityLabel={s.taskNowThinking} class="self-start" testID="task-thinking">
                          <LoaderGrid />
                        </View>
                      }
                    >
                      <View testID="task-waiting-subtasks">
                        <LoadingState label={s.waitingForSubtasksFor(waitingFor())} elapsed={elapsed()} />
                      </View>
                    </If>
                  }
                >
                  {(tool) => <LoadingState label={tool()} elapsed={elapsed()} />}
                </If>
              </View>
            </Turn>
          </If>
        </Conversation>
      </If>
      <If when={conversation.state() === "loading"}>
        <View class="flex-1 items-center justify-center">
          <LoadingState label={s.taskLoading} />
        </View>
      </If>
      <If when={conversation.state() === "too_old"}>
        <Empty testID="task-too-old">
          <EmptyHeader>
            <EmptyTitle>{s.taskTooOldTitle}</EmptyTitle>
            <EmptyDescription>{s.taskTooOldBody}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </If>
      <If when={conversation.state() === "not_found"}>
        <Empty testID="task-not-found">
          <EmptyHeader>
            <EmptyTitle>{s.taskNotFoundTitle}</EmptyTitle>
            <EmptyDescription>{s.taskNotFoundBody}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </If>
      <If when={conversation.state() === "error"}>
        <Empty testID="task-error">
          <EmptyHeader>
            <EmptyTitle>{s.taskLoadFailed(conversation.error() ?? "")}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="secondary" size="sm" label={s.taskRetry} onPress={() => conversation.retry()} />
          </EmptyContent>
        </Empty>
      </If>
      <AlertDialog
        open={askStop()}
        onOpenChange={(open) => askStop.set(open)}
        onAction={({ action }) => {
          if (action === "stop") void store.cancelTask(props.id);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.taskStopTitle}</AlertDialogTitle>
          <AlertDialogDescription>
            {runningSubtasks(task()).length > 0 ? s.taskStopBodyWithSubtasks(runningSubtasks(task()).length) : s.taskStopBody}
          </AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="stop" role="destructive">
            {s.stop}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={stoppingSub() !== null}
        onOpenChange={(open, details) => !open && details.reason !== "select" && stoppingSub.set(null)}
        onAction={({ action }) => {
          const sub = stoppingSub();
          stoppingSub.set(null);
          if (action === "stop" && sub) void store.cancelTask(sub.id);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.subtaskStopTitle(subtaskLabel(stoppingSub()?.brief ?? "", 40))}</AlertDialogTitle>
          <AlertDialogDescription>{s.subtaskStopBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="stop" role="destructive">
            {s.stop}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}
