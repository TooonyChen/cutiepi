// Pieces the settings sections share, composed from the two component libraries (see
// "Where components come from" in app/README.md): a settings row is shadcn-nsh's Field
// (label, description, control, error) with a Separator under it; a group's heading is a
// FieldLegend; the gate while the daemon's settings load (a Spinner) or are missing (an
// Empty); the row of buttons under a group; and what an action came to, as a Toast.

import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldLegend } from "../../components/ui/field";
import { Separator } from "../../components/ui/separator";
import { Spinner } from "../../components/ui/spinner";
import { toast } from "../../components/ui/toast";
import { colors } from "../../lib/ui/theme";
import type { DaemonSettings } from "../../data/daemonSettings";
import type { SettingsView } from "../../data/types";
import { s } from "../../strings";

/** The width of a field beside its title; on a phone the field is under it and fills the row. */
export const fieldStyle = (compact?: boolean) => ({ width: compact ? undefined : 280 });

/**
 * One setting: shadcn-nsh's Field with its label and description beside the control (under it
 * when `stacked`), the refusal as its FieldError, and a Separator under the row.
 */
export function Row(props: {
  title: string;
  description?: string;
  /** Why the value was refused: the field turns invalid and says it under the label. */
  error?: string;
  stacked?: boolean;
  testID?: string;
  children?: JSX.Element;
}) {
  const error = () => (props.error ? [{ message: props.error }] : undefined);
  return (
    <View testID={props.testID}>
      <Field orientation={props.stacked ? "vertical" : "horizontal"} invalid={!!props.error} class="py-3.5">
        <FieldContent>
          {/* FieldLabel reads a string child once (it names the control with it), so a new title,
              such as the same row in another language, draws a new label. */}
          <Each of={[props.title]} key={(title: string) => title}>
            {(title) => <FieldLabel>{title()}</FieldLabel>}
          </Each>
          <If when={props.description}>
            <FieldDescription>{props.description ?? ""}</FieldDescription>
          </If>
          <If when={!props.stacked && props.error}>
            <FieldError errors={error()} />
          </If>
        </FieldContent>
        {props.children}
        <If when={props.stacked && props.error}>
          <FieldError errors={error()} />
        </If>
      </Field>
      <Separator />
    </View>
  );
}

/** The heading over a group of rows. */
export function Group(props: { title: string }) {
  return <FieldLegend class="pb-1 pt-5">{props.title}</FieldLegend>;
}

/** Draws `children` with the daemon's settings once they are there; a Spinner, or an Empty for a daemon without them. */
export function DaemonGate(props: { settings: DaemonSettings; children: (view: () => SettingsView) => JSX.Element }) {
  return (
    <If
      when={props.settings.view()}
      else={
        <If
          when={props.settings.supported() === false}
          else={
            <View testID="settings-unavailable" class="flex-row items-center gap-2.5 py-6">
              <Spinner size="sm" tint={colors.mutedForeground} />
              <Text class="text-[13px] leading-5 text-ink-2">{s.settingsLoading}</Text>
            </View>
          }
        >
          <Empty testID="settings-unavailable">
            <EmptyHeader>
              <EmptyTitle>{s.settingsUnsupportedTitle}</EmptyTitle>
              <EmptyDescription>{s.settingsUnsupported}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </If>
      }
    >
      {(view) => props.children(view)}
    </If>
  );
}

/** The buttons under a group, at its end. */
export function Actions(props: { children: JSX.Element }) {
  return <View class="flex-row flex-wrap items-center justify-end gap-3 py-3.5">{props.children}</View>;
}

/** A Beautiful UI Button's leading element while its action runs: shadcn-nsh's Spinner. */
export const pendingMark = (busy: boolean): JSX.Element | undefined => (busy ? <Spinner size="sm" tint={colors.mutedForeground} /> : undefined);

export type Outcome = { tone: "ok" | "bad" | "quiet"; text: string };

/**
 * What an action came to, as a Toast. `id` keeps one toast per place: a second save replaces
 * the first one's note instead of stacking under it.
 */
export function notify(id: string, outcome: Outcome): void {
  const options = { id };
  if (outcome.tone === "bad") toast.error(outcome.text, options);
  else if (outcome.tone === "ok") toast.success(outcome.text, options);
  else toast(outcome.text, options);
}

/**
 * A test's refusal of a value, in the app's words. The daemon sends a saved key only to the
 * saved address's origin, so a test naming another address without a key of its own is refused
 * under `apiKey` though no key was sent: that says the address needs its own key.
 */
export function testRefusal(field: string, message: string, sent: { apiKey?: unknown }): string {
  if (field.split(".").pop() === "apiKey" && sent.apiKey === undefined) return s.errApiKeyForAddress;
  return s.settingError(field, message);
}
