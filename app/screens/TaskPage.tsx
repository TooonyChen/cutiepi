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

import { Text, View, cleanup, effect, signal } from "nsh";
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
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockTitle } from "../components/ui/code-block";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { toast } from "../components/ui/toast";
import { dayLabel, duration, shortTime } from "../data/format";
import { taskLabel } from "../data/names";
import type { Store } from "../data/store";
import type { PendingTaskMessage, TaskSendResult } from "../data/taskConversation";
import { type TaskBlock, type TaskItem, arrangeTask, currentStep, inputKind, openQuestion, taskWorking, toolKind, toolName } from "../data/taskThread";
import type { StepEntry, TaskView } from "../data/types";
import { s } from "../strings";
import type { SettingsKey } from "./settings/Settings";
import { toastRoom } from "./toastRoom";
import { composerVoice } from "./voice";

/** The newer of two views of the task (the page's and the live list's). */
function newer(a: TaskView | null | undefined, b: TaskView | null | undefined): TaskView | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(b.updatedAt) >= Date.parse(a.updatedAt) ? b : a;
}

/** The task's status as an icon (a turning loader while it works), with its words for screen readers. */
function statusOf(task: TaskView): { text: string; glyph: GlyphName; tone: string; spin: boolean } {
  if (task.status === "done") return { text: s.taskStatusDone, glyph: "check", tone: "text-green", spin: false };
  if (task.status === "failed") return { text: s.taskStatusFailed, glyph: "x", tone: "text-red", spin: false };
  if (task.waiting) return { text: s.taskStatusWaiting, glyph: "clock", tone: "text-orange", spin: false };
  return { text: s.taskStatusRunning, glyph: "loader", tone: "text-accent-ink", spin: true };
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
  return (
    <Card class="max-w-[620px]" testID="task-result">
      <CardHeader>
        <View class="flex-row items-center gap-2">
          <View class={props.item.status === "done" ? "text-green" : "text-red"}>
            <Icon glyph={props.item.status === "done" ? "check" : "x"} size={16} />
          </View>
          <CardTitle>{props.item.status === "done" ? s.taskResultDone : s.taskResultFailed}</CardTitle>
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

/** One piece of the session's side; its kind never changes for its key. */
function ItemView(props: { item: TaskItem }) {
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
    case "answer":
      return item.by === "nobody" ? (
        <NoticeRow text={s.taskNoAnswer((props.item as typeof item).text)} narrow />
      ) : (
        <AssistantText lead>{s.labelled(s.taskAnsweredForYou, (props.item as typeof item).text)}</AssistantText>
      );
    case "result":
      return <Result item={props.item as typeof item} />;
    case "notice":
      return <NoticeRow text={(props.item as typeof item).text} narrow />;
    case "peer":
      return <AssistantText lead>{s.labelled(s.taskPeer, (props.item as typeof item).text)}</AssistantText>;
  }
}

function BlockView(props: { block: TaskBlock; now: number }) {
  const block = props.block;
  switch (block.kind) {
    case "day":
      return <DateSeparator label={dayLabel((props.block as typeof block).at, props.now)} />;
    case "reopened":
      return <DateSeparator label={s.taskReopenedMarker(shortTime((props.block as typeof block).at, props.now))} />;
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
            {(i) => <ItemView item={i()} />}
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

export function TaskPage(props: { store: Store; id: string; onBack: () => void; onOpenSettings?: (section: SettingsKey) => void }) {
  const store = props.store;
  const conversation = store.openTask(props.id);
  cleanup(() => conversation.close());
  const now = signal(Date.now());
  const tick = setInterval(() => now.set(Date.now()), 1000);
  cleanup(() => clearInterval(tick));
  const draft = signal("");
  const focusKey = signal(0);
  const askStop = signal(false);
  // The microphone, as in the conversation: the text goes into the field, nothing is sent.
  const voice = composerVoice({
    store,
    draft,
    setDraft: (text) => draft.set(text),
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
  const blocks = () => arrangeTask(conversation.entries());
  const question = () => {
    const q = openQuestion(conversation.entries(), task());
    return q && q.n !== answered() ? q : undefined;
  };
  const working = () => taskWorking(task()) && conversation.streaming() === null;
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
    draft.set("");
    const asked = question();
    const result = await conversation.send(text);
    if (result.ok) {
      if (result.outcome === "answered" && asked) answered.set(asked.n);
      toast.success(outcomeText(result), { id: "task-message", testID: "task-outcome" });
      return;
    }
    if (!draft()) draft.set(text);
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
          onPress={props.onBack}
          testID="task-back"
        />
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
        <View class="min-w-0 flex-1" />
        <If when={running()}>
          <Button variant="secondary" size="xs" label={s.stop} leading={<Icon glyph="stop" size={12} />} onPress={() => askStop.set(true)} testID="task-stop" />
        </If>
      </View>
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
                onChange={(text) => draft.set(text)}
                onSend={(text) => void send(text)}
              />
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
            {(block) => <BlockView block={block()} now={now()} />}
          </Each>
          <Each of={conversation.pending()} key={(p: PendingTaskMessage) => p.key}>
            {(p) => <UserMessage text={p().text} pending />}
          </Each>
          <If when={conversation.streaming() !== null}>
            <AssistantMessage>
              <AssistantMarkdown markdown={conversation.streaming() ?? ""} streaming />
            </AssistantMessage>
          </If>
          <If when={working()}>
            <Turn>
              <View testID="task-headline">
                <If
                  when={runningTool()}
                  else={
                    <View role="progressbar" accessibilityLabel={s.taskNowThinking} class="self-start" testID="task-thinking">
                      <LoaderGrid />
                    </View>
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
          <AlertDialogDescription>{s.taskStopBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="stop" role="destructive">
            {s.stop}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </View>
  );
}
