// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A composer with real controls: attach, @ sources, / commands, a model
// picker, dictation and send. Typing @ or / opens a menu above the bar; press
// a row (or Return) to pick it. Variants: rounded (card radius) and pill.
// The original's glimm WebGL sweep becomes an NSH Shader that plays one
// rainbow pass across the bar when a model marked `celebrate` is chosen.

import type { InputRef, JSX } from "nsh";
import { Easing, Shader, Text, View, cleanup, createAnimatedValue, createMotion, effect, reduceMotion, shadersAvailable, signal } from "nsh";
import { Button, Input, Popover } from "nsh/base";
import { popIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { SendButton } from "./ChatComposer";
import { createGlide } from "./GlideMenu";
import { Icon } from "./Icon";
import type { GlyphName } from "./icons";

export type PromptSource = {
  key: string;
  name: string;
  desc: string;
  glyph?: GlyphName;
  /** A mark of the app's own (a product logo) in place of the glyph. */
  icon?: JSX.Element;
  /** Picking it asks for files (`onAttach`) instead of inserting a mention. */
  attach?: boolean;
  /** Offer a Connect link; `connected` shows it as done. */
  connect?: boolean;
  connected?: boolean;
};

export type PromptCommand = { key: string; name: string; desc: string };

export type PromptModel = {
  key: string;
  name: string;
  tag: string;
  /** Choosing it plays the rainbow sweep. */
  celebrate?: boolean;
};

export type PromptBarLabels = {
  placeholder: string;
  listening: string;
  sourcesHint: string;
  commandsHint: string;
  noMatches: string;
  connect: string;
  connected: string;
  /** The dictation button's names for screen readers (an extension for the app, see PORTING.md). */
  dictate: string;
  stopDictating: string;
};

export type PromptBarProps = {
  variant?: "rounded" | "pill";
  /** Hero sizing: a taller input with the controls on their own row. */
  tall?: boolean;
  labels?: Partial<PromptBarLabels>;
  /** Controlled draft; leave out to keep it inside. */
  value?: string;
  onChange?: (text: string) => void;
  /** Send: the trimmed text. Attachments are the caller's to clear. */
  onSend?: (text: string) => void;
  attachments?: string[];
  onRemoveAttachment?: (index: number) => void;
  /** The plus button, or a source with `attach`. */
  onAttach?: () => void;
  sources?: PromptSource[];
  commands?: PromptCommand[];
  onConnect?: (key: string) => void;
  models?: PromptModel[];
  model?: string;
  onModelChange?: (key: string) => void;
  /** Dictation is on: the mic shows a level meter. */
  listening?: boolean;
  onDictationToggle?: () => void;
  /**
   * Keep the plus or the mic out of sight (their place in the grid stays). With the plus
   * hidden and no models, the bar is bare: the field, the mic unless hidden, and the send
   * button on one row.
   */
  hideAttach?: boolean;
  hideDictation?: boolean;
  /** Changing it moves the keyboard focus into the field. */
  focusKey?: number;
};

const DEFAULT_LABELS: PromptBarLabels = {
  placeholder: "Write a message…",
  listening: "Listening…",
  sourcesHint: "Type to search sources & files",
  commandsHint: "Type to search commands",
  noMatches: "No matches for",
  connect: "Connect",
  connected: "Connected",
  dictate: "Start dictation",
  stopDictating: "Stop dictation",
};

/** The last @word or /word being typed, if any. */
export function parseToken(draft: string): { kind: "at" | "slash"; query: string; start: number } | null {
  const match = /(^|\s)([@/])([\w-]*)$/.exec(draft);
  if (!match) return null;
  return {
    kind: match[2] === "@" ? "at" : "slash",
    query: (match[3] ?? "").toLowerCase(),
    start: match.index + (match[1] ?? "").length,
  };
}

// A full-spectrum band that sweeps left to right as `progress` goes 0 -> 1,
// fading in and out at the ends.
const SWEEP = /* wgsl */ `
struct Uniforms { progress: f32 }

fn hue(h: f32) -> vec3f {
  let k = vec3f(5.0, 3.0, 1.0);
  let p = abs(fract(vec3f(h) + k / 6.0) * 6.0 - 3.0);
  return clamp(p - 1.0, vec3f(0.0), vec3f(1.0));
}

fn shade(uv: vec2f) -> vec4f {
  let p = uniforms.progress;
  let center = mix(-0.35, 1.35, p);
  let d = (uv.x - center) * 3.2;
  let band = exp(-d * d * 2.5);
  let swell = 0.6 + 0.4 * sin(uv.y * 3.14159);
  let life = sin(clamp(p, 0.0, 1.0) * 3.14159);
  let rgb = hue(fract(uv.x * 0.9 - p * 0.4)) * 1.15;
  return vec4f(min(rgb, vec3f(1.0)), band * swell * life * 0.55);
}`;

function MenuPopup(props: { children?: JSX.Element; onMouseLeave: () => void }) {
  const m = createMotion({ enter: popIn({ duration: 180 }) });
  return (
    <View
      onMouseLeave={props.onMouseLeave}
      class={`absolute inset-x-0 bottom-full z-10 mb-2 rounded-[10px] bg-surface p-1 ${shadow.raised}`}
      style={{ ...m.style, transformOrigin: "bottom" }}
    >
      {props.children}
    </View>
  );
}

function LevelMeter() {
  const bars = [0, 1, 2].map((i) => {
    const m = createMotion();
    void m.play({
      keyframes: { scaleY: [0.35, 1, 0.35] },
      duration: 900,
      delay: i * 150,
      easing: "easeInOut",
      iterations: "infinite",
    });
    return m;
  });
  cleanup(() => bars.forEach((b) => b.stop()));
  return (
    <View class="h-3.5 flex-row items-center gap-[2.5px]">
      {bars.map((m) => (
        <View class="h-full w-[2.5px] rounded-full bg-current" style={{ transform: m.transform }} />
      ))}
    </View>
  );
}

export function PromptBar(props: PromptBarProps) {
  const t = (k: keyof PromptBarLabels) => props.labels?.[k] ?? DEFAULT_LABELS[k];
  const pill = () => props.variant === "pill";
  const own = signal("");
  const draft = () => props.value ?? own();
  const setDraft = (text: string) => {
    own.set(text);
    props.onChange?.(text);
  };

  const plusOpen = signal(false);
  const dismissed = signal(false);
  const modelOpen = signal(false);
  const active = signal(0);
  const textWidth = signal(0);
  const inlineWidth = signal(0);
  const contentHeight = signal(18);
  let input: InputRef | undefined;

  const token = () => (dismissed() ? null : parseToken(draft()));
  const menu = (): "at" | "slash" | null => (plusOpen() ? "at" : token()?.kind ?? null);
  const query = () => (plusOpen() ? "" : token()?.query ?? "");
  const rows = (): { key: string; name: string; desc: string }[] => {
    const q = query();
    if (menu() === "at") return (props.sources ?? []).filter((s) => s.name.toLowerCase().includes(q));
    if (menu() === "slash") return (props.commands ?? []).filter((c) => c.name.slice(1).startsWith(q));
    return [];
  };
  effect(() => {
    void menu();
    void query();
    active.set(0);
  });

  // Bare: no plus and no models; the dictation button, when shown, sits in the same row (an
  // extension for the app, see PORTING.md).
  const bare = () => props.hideAttach === true && (props.models?.length ?? 0) === 0;
  const bareMic = () => bare() && props.hideDictation !== true;
  const wide = () =>
    !bare() &&
    (props.tall === true || draft().includes("\n") || (inlineWidth() > 0 && textWidth() + 8 > inlineWidth()));

  let lastFocusKey = props.focusKey;
  effect(() => {
    const key = props.focusKey;
    if (key !== undefined && key !== lastFocusKey) input?.focus();
    lastFocusKey = key;
  });

  const glide = createGlide();
  const modelGlide = createGlide();
  const sweep = createAnimatedValue(0);
  const currentModel = () => (props.models ?? []).find((m) => m.key === props.model) ?? props.models?.[0];

  const celebrate = () => {
    if (reduceMotion() || !shadersAvailable()) return;
    sweep.set(0);
    void sweep.timing(1, { duration: 650, easing: Easing.out(Easing.exp) });
  };

  const pick = (row: { key: string; name: string }) => {
    const source = (props.sources ?? []).find((s) => s.key === row.key);
    const tk = token();
    const before = tk ? draft().slice(0, tk.start) : draft();
    if (source?.attach) {
      props.onAttach?.();
      if (tk) setDraft(before);
    } else if (menu() === "at") {
      setDraft(`${before}@${row.name} `);
    } else {
      setDraft(`${before}${row.name} `);
    }
    plusOpen.set(false);
    dismissed.set(false);
    input?.focus();
  };

  const canSend = () => draft().trim().length > 0 || (props.attachments?.length ?? 0) > 0;
  const send = () => {
    if (!canSend()) return;
    props.onSend?.(draft().trim());
    setDraft("");
    plusOpen.set(false);
    modelOpen.set(false);
  };

  const radius = () =>
    pill()
      ? (props.attachments?.length ?? 0) > 0 || wide()
        ? "rounded-[24px]"
        : "rounded-full"
      : props.tall
        ? "rounded-[22px]"
        : "rounded-[14px]";
  const control = () => (pill() ? "rounded-full" : "rounded-[8px]");

  return (
    <View class="relative w-full">
      <If when={menu()}>
        <MenuPopup onMouseLeave={glide.leave}>
          <View class="relative flex-col" onMouseLeave={glide.leave}>
            <glide.Highlight class="inset-x-0 rounded-[6px] bg-hover" />
            <Each of={rows()} key={(r: { key: string; name: string; desc: string }) => r.key}>
              {(row, i) => {
                const source = () => (menu() === "at" ? (props.sources ?? []).find((s) => s.key === row().key) : undefined);
                return (
                  <Button
                    {...glide.row(row().key)}
                    onMouseEnter={() => {
                      glide.moveTo(row().key);
                      active.set(i());
                    }}
                    onPress={() => pick(row())}
                    class="z-10 h-9 w-full flex-row items-center gap-2.5 rounded-[6px] px-2"
                  >
                    <If when={source()}>
                      {(s) => (
                        <View class="size-[22px] shrink-0 items-center justify-center text-ink-2">
                          {s().icon ?? <Icon glyph={s().glyph ?? "clip"} size={15} />}
                        </View>
                      )}
                    </If>
                    <Text class="shrink-0 text-[12.5px] font-medium text-ink">{row().name}</Text>
                    <Text class="min-w-0 flex-1 truncate text-[12px] text-ink-3">{row().desc}</Text>
                    <If when={source()?.connect}>
                      <Button
                        onPress={() => props.onConnect?.(row().key)}
                        class={`shrink-0 ${source()?.connected ? "text-green" : "text-accent-ink"}`}
                      >
                        <Text class={`text-[12px] font-medium ${source()?.connected ? "" : "hover:underline"}`}>
                          {source()?.connected ? t("connected") : t("connect")}
                        </Text>
                      </Button>
                    </If>
                  </Button>
                );
              }}
            </Each>
            <If when={rows().length === 0}>
              <View class="h-9 flex-row items-center px-2">
                <Text class="text-[12px] text-ink-3">{`${t("noMatches")} “${query()}”`}</Text>
              </View>
            </If>
          </View>
          <View class="mt-1 border-t border-line px-2 pb-1 pt-1.5">
            <Text class="text-[11px] text-ink-3">{menu() === "at" ? t("sourcesHint") : t("commandsHint")}</Text>
          </View>
        </MenuPopup>
      </If>

      <View
        class={`relative flex-col overflow-hidden border border-line bg-surface ${shadow.card} transition-colors duration-150 focus-within:border-line-strong ${
          props.tall ? "gap-2.5 p-3.5" : "gap-1.5 p-1.5"
        } ${radius()}`}
      >
        <If when={shadersAvailable() && (props.models ?? []).some((m) => m.celebrate)}>
          <Shader
            source={SWEEP}
            uniforms={{ progress: sweep }}
            accessibilityElementsHidden
            class="pointer-events-none absolute inset-0"
          />
        </If>
        <Text
          accessibilityElementsHidden
          class="invisible absolute whitespace-nowrap text-[13px] leading-[18px]"
          onLayout={(e) => textWidth.set(e.bounds.size.width)}
        >
          {draft()}
        </Text>

        <If when={(props.attachments?.length ?? 0) > 0}>
          <View class={`flex-row flex-wrap gap-1.5 pt-0.5 ${pill() ? "px-1" : "px-0.5"}`}>
            <Each of={props.attachments ?? []} key="index">
              {(file, i) => (
                <AttachmentChip file={file()} pill={pill()} onRemove={() => props.onRemoveAttachment?.(i())} />
              )}
            </Each>
          </View>
        </If>

        <View
          class={`grid items-end gap-x-1 gap-y-1.5 ${
            bare()
              ? bareMic()
                ? "grid-cols-[minmax(0,1fr)_28px_28px]"
                : "grid-cols-[minmax(0,1fr)_28px]"
              : wide()
                ? "grid-cols-[28px_auto_minmax(0,1fr)_28px_28px]"
                : "grid-cols-[28px_minmax(0,1fr)_auto_28px_28px]"
          }`}
        >
          <If when={!bare()}>
            <Button
              onPress={() => {
                modelOpen.set(false);
                if (props.sources && props.sources.length > 0) plusOpen.set(!plusOpen());
                else props.onAttach?.();
                input?.focus();
              }}
              expanded={plusOpen()}
              disabled={props.hideAttach ?? false}
              accessibilityLabel="Add attachments and sources"
              class={`size-7 items-center justify-center justify-self-start text-ink-3 transition-all duration-150 hover:bg-hover hover:text-ink active:scale-[0.94] ${control()} ${
                plusOpen() ? "bg-hover text-ink" : ""
              } ${props.hideAttach ? "invisible" : ""} ${wide() ? "col-start-1 row-start-2" : "col-start-1 row-start-1"}`}
            >
              <Icon glyph="plus" size={16} />
            </Button>
          </If>

          <View
            class={bare() ? "col-start-1 row-start-1" : wide() ? "col-span-5 col-start-1 row-start-1" : "col-start-2 row-start-1"}
            onLayout={(e) => {
              if (!wide()) inlineWidth.set(e.bounds.size.width);
            }}
          >
            <Input
              ref={(node: InputRef) => (input = node)}
              multiline
              scrollbar={false}
              value={draft()}
              onChange={({ value }) => {
                setDraft(value);
                dismissed.set(false);
                plusOpen.set(false);
              }}
              submitBehavior="submit"
              onSubmit={() => {
                const list = rows();
                if (menu() && list.length > 0) pick(list[active()] ?? list[0]!);
                else send();
              }}
              onContentSizeChange={({ size }) => contentHeight.set(size.height)}
              placeholder={props.listening ? t("listening") : t("placeholder")}
              accessibilityLabel="Prompt"
              class={`w-full min-w-0 bg-transparent text-ink placeholder:text-ink-3 ${
                props.tall ? "px-2 py-2 text-[14px] leading-5" : "px-1 py-[5px] text-[13px] leading-[18px]"
              }`}
              style={{
                // A bare tall bar needs no room for a row of controls under the text.
                height: Math.min(100, Math.max(props.tall ? (bare() ? 36 : 68) : 28, contentHeight() + (props.tall ? 16 : 10))),
              }}
            />
          </View>

          <If when={currentModel()}>
            {(model) => (
              <View class={wide() ? "col-start-2 row-start-2 justify-self-start" : "col-start-3 row-start-1"}>
                <Popover
                  open={modelOpen()}
                  onOpenChange={(e) => {
                    plusOpen.set(false);
                    modelOpen.set(e.open);
                  }}
                  placement="top"
                  align="start"
                  offset={8}
                  popupClass={`w-44 rounded-[10px] bg-surface p-1 ${shadow.raised} transition-all duration-150 ease-out-strong`}
                  popupStartingClass="opacity-0 scale-95"
                  popupEndingClass="opacity-0 scale-95"
                  trigger={
                    <View
                      role="button"
                      accessibilityLabel="Choose model"
                      class={`h-7 flex-row items-center gap-1 px-1.5 text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink ${control()}`}
                    >
                      <Text class="text-[12px] font-medium">{model().name}</Text>
                      <Icon glyph="chevronDown" size={11} class="text-ink-3" />
                    </View>
                  }
                >
                  <View class="relative flex-col" onMouseLeave={modelGlide.leave}>
                    <modelGlide.Highlight class="inset-x-0 rounded-[6px] bg-hover" />
                    {(props.models ?? []).map((m) => (
                      <Button
                        {...modelGlide.row(m.key)}
                        onPress={() => {
                          modelOpen.set(false);
                          props.onModelChange?.(m.key);
                          if (m.celebrate && m.key !== props.model) celebrate();
                          input?.focus();
                        }}
                        selected={m.key === model().key}
                        class="z-10 h-[30px] w-full flex-row items-center gap-2 rounded-[6px] px-2"
                      >
                        <Text class="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">{m.name}</Text>
                        <Text class="shrink-0 text-[11px] text-ink-3">{m.tag}</Text>
                        <View class={`text-ink ${m.key === model().key ? "" : "opacity-0"}`}>
                          <Icon glyph="check" size={13} />
                        </View>
                      </Button>
                    ))}
                  </View>
                </Popover>
              </View>
            )}
          </If>

          <If when={!bare() || bareMic()}>
            <Button
              onPress={() => props.onDictationToggle?.()}
              accessibilityLabel={props.listening ? t("stopDictating") : t("dictate")}
              testID="prompt-mic"
              accessibilityState={{ pressed: props.listening ?? false }}
              disabled={props.hideDictation ?? false}
              class={`size-7 items-center justify-center transition-all duration-150 active:scale-[0.94] ${control()} ${
                props.listening ? "bg-accent-tint text-accent-ink" : "text-ink-3 hover:bg-hover hover:text-ink"
              } ${props.hideDictation ? "invisible" : ""} ${bare() ? "col-start-2 row-start-1" : `col-start-4 ${wide() ? "row-start-2" : "row-start-1"}`}`}
            >
              <If when={props.listening} else={<Icon glyph="mic" size={15} />}>
                <LevelMeter />
              </If>
            </Button>
          </If>

          <View class={bare() ? `${bareMic() ? "col-start-3" : "col-start-2"} row-start-1` : `col-start-5 ${wide() ? "row-start-2" : "row-start-1"}`}>
            <SendButton enabled={canSend()} round={pill()} testID="prompt-send" onPress={send} />
          </View>
        </View>
      </View>
    </View>
  );
}

function AttachmentChip(props: { file: string; pill: boolean; onRemove: () => void }) {
  const m = createMotion({ enter: popIn({ duration: 200 }) });
  return (
    <View
      class={`h-[26px] flex-row items-center gap-1.5 bg-field py-1 pl-1.5 pr-1 text-ink-2 ${shadow.hairline} ${
        props.pill ? "rounded-full" : "rounded-chip"
      }`}
      style={m.style}
    >
      <Icon glyph="file" size={12} />
      <Text class="max-w-36 truncate text-[11.5px]">{props.file}</Text>
      <Button
        onPress={props.onRemove}
        accessibilityLabel={`Remove ${props.file}`}
        class={`-my-1 size-6 items-center justify-center text-ink-3 transition-colors duration-100 hover:bg-line/70 hover:text-ink ${
          props.pill ? "rounded-full" : "rounded-[5px]"
        }`}
      >
        <Icon glyph="x" size={10} />
      </Button>
    </View>
  );
}
