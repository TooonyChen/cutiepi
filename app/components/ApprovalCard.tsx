// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// Human-in-the-loop questions, one at a time. The card's height follows the
// question (a layout animation), the step counter rolls, and the footer has a
// quiet Skip and an accent Continue. Single-choice answers advance on their
// own after a beat; multi-select waits.

import type { JSX } from "nsh";
import { LayoutAnimation, Text, View, cleanup, createMotion, effect, signal } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { fadeUp, popIn } from "../theme/motion";
import { ease, shadow } from "../theme/tokens";
import { Button } from "./Button";
import { createGlide } from "./GlideMenu";
import { Icon } from "./Icon";

export type ApprovalQuestion = {
  q: string;
  type: "radio" | "check";
  options: string[];
};

/** One answer: the chosen options' indexes and any text typed instead. */
export type ApprovalAnswer = { selected: number[]; custom: string };

export type ApprovalLabels = {
  skip: string;
  continue: string;
  send: string;
  customPlaceholder: string;
  sentMessage: string;
  startOver: string;
  reopen: string;
};

export type ApprovalCardProps = {
  questions: ApprovalQuestion[];
  labels?: Partial<ApprovalLabels>;
  /** The last question was answered and sent. */
  onSubmit?: (answers: ApprovalAnswer[]) => void;
  onAnswerChange?: (questionIndex: number, answer: ApprovalAnswer) => void;
  /** Skip on the last question, or the dismiss button. */
  onDismiss?: () => void;
  /** Offer "Start over" after sending. */
  resettable?: boolean;
};

const DEFAULT_LABELS: ApprovalLabels = {
  skip: "Skip",
  continue: "Continue",
  send: "Send",
  customPlaceholder: "Something else…",
  sentMessage: "Answers sent",
  startOver: "Start over",
  reopen: "Open approval",
};

const AUTO_ADVANCE_MS = 480;

/** The step counter: a change rolls the new value in, up or down. */
function Counter(props: { value: number; total: number }) {
  const m = createMotion();
  let last = props.value;
  effect(() => {
    const v = props.value;
    if (v === last) return;
    const dir = v < last ? -1 : 1;
    last = v;
    void m.play({
      keyframes: { translateY: [dir * 8, 0], opacity: [0, 1] },
      duration: 350,
      easing: [0.4, 0, 0.2, 1],
    });
  });
  return (
    <View class="overflow-hidden">
      <Text class="text-[12px] font-medium leading-none tabular-nums tracking-[-0.1px] text-ink-3" style={m.style}>
        {`${props.value} / ${props.total}`}
      </Text>
    </View>
  );
}

function Option(props: {
  label: string;
  type: "radio" | "check";
  on: boolean;
  glide: ReturnType<typeof createGlide>;
  glideKey: string;
  onPress: () => void;
}) {
  return (
    <BaseButton
      {...props.glide.row(props.glideKey)}
      onPress={props.onPress}
      role={props.type === "radio" ? "radio" : "checkbox"}
      accessibilityState={{ checked: props.on }}
      class="z-10 flex-row items-center gap-1.5 rounded-control py-1 pl-1 pr-2"
    >
      <View
        class={`size-4 shrink-0 items-center justify-center transition-colors duration-200 ${
          props.type === "radio" ? "rounded-full" : "rounded-[5px]"
        } ${props.on ? "bg-ink text-canvas" : "border-[1.5px] border-line-strong text-transparent"}`}
      >
        {props.type === "radio" ? (
          <View
            class="size-1.5 rounded-full bg-canvas transition-transform duration-200"
            style={{ scale: props.on ? 1 : 0 }}
          />
        ) : (
          <Icon glyph="check" size={12} strokeWidth={3} />
        )}
      </View>
      <Text class={`text-[13px] leading-none transition-colors duration-200 ${props.on ? "text-ink" : "text-ink-2"}`}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

function Question(props: {
  question: ApprovalQuestion;
  direction: number;
  answer: ApprovalAnswer;
  placeholder: string;
  onToggle: (option: number) => void;
  onCustom: (text: string) => void;
  onSubmitCustom: () => void;
}) {
  const glide = createGlide();
  const m = createMotion({
    enter: {
      keyframes: { translateY: [props.direction * 26, 0], opacity: [0, 1] },
      duration: 360,
      easing: ease.slide,
    },
  });
  return (
    <View style={m.style} accessibilityLiveRegion="polite">
      <Text class="pr-7 text-[14px] font-medium text-ink">{props.question.q}</Text>
      <View class="relative mt-2.5 flex-col gap-1" onMouseLeave={glide.leave}>
        <glide.Highlight class="rounded-control bg-hover" />
        {props.question.options.map((label, i) => (
          <Option
            label={label}
            type={props.question.type}
            on={props.answer.selected.includes(i)}
            glide={glide}
            glideKey={`o${i}`}
            onPress={() => props.onToggle(i)}
          />
        ))}
        <View {...glide.row("custom")} class="z-10 flex-row items-center gap-1.5 rounded-control py-1 pl-1 pr-2">
          <Input
            value={props.answer.custom}
            onChange={({ value }) => props.onCustom(value)}
            onSubmit={props.onSubmitCustom}
            submitBehavior="submit"
            placeholder={props.placeholder}
            accessibilityLabel="Custom answer"
            class="min-w-0 flex-1 bg-transparent pl-1.5 text-[13px] text-ink placeholder:text-ink-3"
          />
        </View>
      </View>
    </View>
  );
}

const empty = (): ApprovalAnswer => ({ selected: [], custom: "" });

export function ApprovalCard(props: ApprovalCardProps) {
  const t = (k: keyof ApprovalLabels) => props.labels?.[k] ?? DEFAULT_LABELS[k];
  const qi = signal(0);
  const direction = signal(1);
  const answers = signal<ApprovalAnswer[]>(props.questions.map(empty));
  const sent = signal(false);
  const open = signal(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clearTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  cleanup(clearTimer);

  const count = () => props.questions.length;
  const last = () => qi() === count() - 1;
  const current = () => answers()[qi()] ?? empty();
  const hasAnswer = () => current().selected.length > 0 || current().custom.trim().length > 0;

  const goTo = (next: number) => {
    clearTimer();
    const target = Math.min(Math.max(next, 0), count() - 1);
    if (target === qi()) return;
    direction.set(target < qi() ? -1 : 1);
    LayoutAnimation.configureNext(LayoutAnimation.create(360, "easeInEaseOut", "opacity"));
    qi.set(target);
  };

  const send = () => {
    clearTimer();
    sent.set(true);
    props.onSubmit?.(answers());
  };

  const advance = () => (last() ? send() : goTo(qi() + 1));

  const setAnswer = (index: number, answer: ApprovalAnswer) => {
    const next = answers().slice();
    next[index] = answer;
    answers.set(next);
    props.onAnswerChange?.(index, answer);
  };

  const toggle = (option: number) => {
    const index = qi();
    const question = props.questions[index];
    if (!question) return;
    const picked = current().selected;
    if (question.type === "radio") {
      setAnswer(index, { selected: [option], custom: "" });
      clearTimer();
      timer = setTimeout(advance, AUTO_ADVANCE_MS);
    } else {
      const selected = picked.includes(option) ? picked.filter((p) => p !== option) : [...picked, option];
      setAnswer(index, { ...current(), selected });
    }
  };

  const reset = () => {
    clearTimer();
    qi.set(0);
    answers.set(props.questions.map(empty));
    sent.set(false);
    open.set(true);
  };

  const dismiss = () => {
    clearTimer();
    open.set(false);
    props.onDismiss?.();
  };

  return (
    <View class="w-full max-w-[320px]">
      <If
        when={open()}
        else={
          <BaseButton
            onPress={() => open.set(true)}
            class={`self-start rounded-control bg-surface px-3 py-2 ${shadow.btn} transition-colors duration-150 hover:bg-hover`}
          >
            <Text class="text-[12.5px] font-medium text-ink">{t("reopen")}</Text>
          </BaseButton>
        }
      >
        <If when={!sent()} else={<Sent message={t("sentMessage")} startOver={props.resettable === false ? undefined : t("startOver")} onStartOver={reset} />}>
          <Card>
            <BaseButton
              onPress={dismiss}
              accessibilityLabel="Dismiss"
              class="absolute right-2.5 top-2.5 z-10 size-7 items-center justify-center rounded-control text-ink-3 transition-colors duration-100 hover:bg-hover hover:text-ink"
            >
              <Icon glyph="x" size={14} strokeWidth={2.2} />
            </BaseButton>
            <View class="overflow-hidden p-3">
              <Each of={[qi()]} key={(i: number) => i}>
                {(i) => (
                  <Question
                    question={props.questions[i()] ?? { q: "", type: "radio", options: [] }}
                    direction={direction()}
                    answer={answers()[i()] ?? empty()}
                    placeholder={t("customPlaceholder")}
                    onToggle={toggle}
                    onCustom={(text) => {
                      const q = props.questions[i()];
                      setAnswer(i(), {
                        selected: q?.type === "radio" ? [] : (answers()[i()] ?? empty()).selected,
                        custom: text,
                      });
                    }}
                    onSubmitCustom={() => {
                      if (hasAnswer()) advance();
                    }}
                  />
                )}
              </Each>
            </View>

            <View class="flex-row items-center justify-between gap-3 p-2.5">
              <View class="flex-row items-center gap-1 text-ink-3">
                <BaseButton
                  onPress={() => goTo(qi() - 1)}
                  disabled={qi() <= 0}
                  accessibilityLabel="Previous question"
                  class="size-[18px] items-center justify-center rounded-[5px] transition-colors duration-100 hover:text-ink disabled:opacity-30"
                >
                  <Icon glyph="chevronUp" size={14} />
                </BaseButton>
                <Counter value={qi() + 1} total={count()} />
                <BaseButton
                  onPress={() => goTo(qi() + 1)}
                  disabled={last()}
                  accessibilityLabel="Next question"
                  class="size-[18px] items-center justify-center rounded-[5px] transition-colors duration-100 hover:text-ink disabled:opacity-30"
                >
                  <Icon glyph="chevronDown" size={14} />
                </BaseButton>
              </View>
              <View class="-mr-0.5 flex-row items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  label={t("skip")}
                  onPress={() => (last() ? dismiss() : goTo(qi() + 1))}
                />
                <Button
                  variant="accent"
                  size="sm"
                  label={last() ? t("send") : t("continue")}
                  disabled={!hasAnswer()}
                  onPress={advance}
                />
              </View>
            </View>
          </Card>
        </If>
      </If>
    </View>
  );
}

function Card(props: { children?: JSX.Element }) {
  const m = createMotion({ enter: fadeUp({ duration: 380 }) });
  return (
    <View class={`relative overflow-hidden rounded-card bg-surface ${shadow.card}`} style={m.style}>
      {props.children}
    </View>
  );
}

function Sent(props: { message: string; startOver?: string; onStartOver: () => void }) {
  const m = createMotion({ enter: popIn({ duration: 260 }) });
  return (
    <View class="flex-row items-center gap-3" style={m.style}>
      <View class="flex-row items-center gap-1.5 rounded-full bg-green-tint py-1 pl-1 pr-2.5">
        <View class="size-[18px] items-center justify-center rounded-full bg-green text-white">
          <Icon glyph="check" size={11} strokeWidth={3} />
        </View>
        <Text class="text-[12.5px] font-medium text-green">{props.message}</Text>
      </View>
      {props.startOver !== undefined ? (
        <BaseButton onPress={props.onStartOver} class="text-ink-3 transition-colors duration-150 hover:text-ink">
          <Text class="text-[12px] font-medium">{props.startOver}</Text>
        </BaseButton>
      ) : null}
    </View>
  );
}
