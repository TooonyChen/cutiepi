// Ported to NSH from Beautiful UI (MIT, (c) 2026 Shane Levine).
// A recommendation that holds its shape: a question, a body line, a signal
// meter with its label, and two pill actions. "Alternatives" opens a drawer
// listing the other options; picking one promotes it, the primary action
// confirms it.

import { Text, View, createMotion, signal } from "nsh";
import { Button as BaseButton, Collapsible } from "nsh/base";
import { fadeIn } from "../theme/motion";
import { shadow } from "../theme/tokens";
import { Button, type ButtonVariant } from "./Button";
import { EntityChip, type EntityChipProps } from "./EntityChip";
import { ValuePill, type ValueTone } from "./ValuePill";

/** A piece of the body line: plain text, an entity chip, a value pill or emphasis. */
export type RecommendationPart =
  | string
  | { entity: EntityChipProps }
  | { value: string; tone?: ValueTone }
  | { strong: string };

export type RecommendationTone = "green" | "orange" | "neutral";

export type RecommendationOption = {
  key: string;
  body: RecommendationPart[];
  /** One line for the alternatives list. */
  short: string;
  /** Bars lit on the meter, 0 to 3. */
  signal: number;
  tone: RecommendationTone;
  /** The meter's label ("High confidence"). */
  label: string;
  /** The primary action's label. */
  cta: string;
  ctaVariant?: ButtonVariant;
};

export type RecommendationLabels = {
  title: string;
  alternatives: string;
  otherOptions: string;
  accepted: string;
};

export type RecommendationCardProps = {
  options: RecommendationOption[];
  labels: Partial<RecommendationLabels> & { title: string };
  /** The primary action was pressed on an option. */
  onAccept?: (key: string) => void;
  /** Another option was promoted. */
  onSelect?: (key: string) => void;
  /** The primary action does something else than accept (reply, go somewhere): it keeps its label. */
  keepAction?: boolean;
};

const TONE_BG: Record<RecommendationTone, string> = { green: "bg-green", orange: "bg-orange", neutral: "bg-ink-3" };

function Meter(props: { signal: number; tone: RecommendationTone }) {
  return (
    <View class="flex-row items-end gap-0.5">
      {[0, 1, 2].map((bar) => (
        <View
          class={`h-2.5 w-1 rounded-full transition-colors duration-300 ${bar < props.signal ? TONE_BG[props.tone] : "bg-line-strong"}`}
        />
      ))}
    </View>
  );
}

function Body(props: { parts: RecommendationPart[] }) {
  const m = createMotion({ enter: fadeIn({ duration: 180 }) });
  return (
    <View style={m.style}>
      <Text class="mt-1.5 min-h-12 text-[13px] leading-[21px] text-ink-2">
        {props.parts.map((p) =>
          typeof p === "string" ? (
            p
          ) : "entity" in p ? (
            <EntityChip {...p.entity} />
          ) : "value" in p ? (
            <ValuePill tone={p.tone}>{p.value}</ValuePill>
          ) : (
            <Text class="font-medium text-ink">{p.strong}</Text>
          ),
        )}
      </Text>
    </View>
  );
}

export function RecommendationCard(props: RecommendationCardProps) {
  const selected = signal(0);
  const open = signal(false);
  const accepted = signal(false);
  const t = (k: keyof RecommendationLabels, fallback: string) => props.labels[k] ?? fallback;
  const active = () => props.options[selected()] ?? props.options[0]!;
  const others = () => props.options.map((o, i) => ({ o, i })).filter(({ i }) => i !== selected());

  return (
    <View class={`w-full max-w-[380px] overflow-hidden rounded-card bg-surface ${shadow.card}`}>
      <View class="p-3">
        <Text class="text-[14px] font-medium text-ink">{props.labels.title}</Text>
        <Each of={[active().key]} key={(k: string) => k}>
          {() => <Body parts={active().body} />}
        </Each>
      </View>

      <Collapsible
        open={open()}
        reveal
        content={
          <View class="border-t border-line bg-surface p-2">
            <Text class="px-1.5 pb-1 text-[11px] font-medium text-ink-3">{t("otherOptions", "Other options")}</Text>
            <Each of={others()} key={(x: { o: RecommendationOption; i: number }) => x.o.key}>
              {(x) => (
                <BaseButton
                  onPress={() => {
                    selected.set(x().i);
                    accepted.set(false);
                    props.onSelect?.(x().o.key);
                  }}
                  class="w-full flex-row items-center gap-2.5 rounded-control px-1.5 py-1.5 transition-colors duration-100 hover:bg-hover"
                >
                  <Meter signal={x().o.signal} tone={x().o.tone} />
                  <Text class="min-w-0 flex-1 truncate text-[12.5px] text-ink">{x().o.short}</Text>
                  <Text class="shrink-0 text-[11px] text-ink-3">{x().o.label}</Text>
                </BaseButton>
              )}
            </Each>
          </View>
        }
      />

      <View class="flex-row items-center justify-between gap-3 bg-surface p-2.5">
        <View class="flex-row items-center gap-2">
          <Meter signal={active().signal} tone={active().tone} />
          <Text class="text-[12.5px] font-medium text-ink-2">{active().label}</Text>
        </View>
        <View class="-mr-0.5 flex-row items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            label={t("alternatives", "Alternatives")}
            expanded={open()}
            class="px-2.5 text-[12.5px]"
            onPress={() => open.set(!open())}
          />
          <Button
            variant={accepted() ? "success" : (active().ctaVariant ?? "accent")}
            size="sm"
            label={accepted() ? t("accepted", "Accepted") : active().cta}
            class="text-[12.5px]"
            onPress={() => {
              if (!props.keepAction) accepted.set(true);
              props.onAccept?.(active().key);
            }}
          />
        </View>
      </View>
    </View>
  );
}
