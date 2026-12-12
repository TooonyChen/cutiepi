// Pieces the daemon's sections share: the gate that shows a plain line while the settings
// are loading or when the daemon is too old to have them, and the row of buttons under a
// group with the outcome beside them.

import type { JSX } from "nsh";
import { Text, View } from "nsh";
import type { DaemonSettings } from "../../data/daemonSettings";
import type { SettingsView } from "../../data/types";
import { s } from "../../strings";

/** The width of a field beside its title; on a phone the field is under it and fills the row. */
export const fieldStyle = (compact?: boolean) => ({ width: compact ? undefined : 280 });

/** Draws `children` with the daemon's settings once they are there, a plain line until then. */
export function DaemonGate(props: { settings: DaemonSettings; children: (view: () => SettingsView) => JSX.Element }) {
  const missing = () => (props.settings.supported() === false ? s.settingsUnsupported : s.settingsLoading);
  return (
    <If
      when={props.settings.view()}
      else={
        <Text testID="settings-unavailable" class="py-6 text-[13px] leading-5 text-ink-2">
          {missing()}
        </Text>
      }
    >
      {(view) => props.children(view)}
    </If>
  );
}

export type Outcome = { tone: "ok" | "bad" | "quiet"; text: string } | null;

/** The buttons under a group, right-aligned, with what the last action came to on their left. */
export function ActionRow(props: { outcome: Outcome; children: JSX.Element; testID?: string }) {
  const tone = () => (props.outcome?.tone === "ok" ? "text-green" : props.outcome?.tone === "bad" ? "text-red" : "text-ink-3");
  return (
    <View class="flex-row flex-wrap items-center justify-end gap-3 py-3.5">
      <If when={props.outcome}>
        <Text testID={props.testID} accessibilityLiveRegion="polite" class={`min-w-0 flex-1 text-right text-[12.5px] leading-[18px] ${tone()}`}>
          {props.outcome?.text ?? ""}
        </Text>
      </If>
      {props.children}
    </View>
  );
}
