// 通知: quiet hours, as the daemon has them: one stretch "HH:MM-HH:MM" in the local time
// of the computer it runs on, or off. A message nobody asked for waits until it ends.

import { View, effect, signal, untracked } from "nsh";
import { SettingsRow } from "../../components/SettingsRow";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import type { DaemonSettings } from "../../data/daemonSettings";
import type { SettingsView } from "../../data/types";
import { s } from "../../strings";
import { ActionRow, DaemonGate, type Outcome } from "./common";

/** "23:00-08:00" as its two ends; "off" as off, with a usual stretch ready to switch on. */
export function splitQuietHours(value: string): { on: boolean; from: string; to: string } {
  const match = value.trim().match(/^(\S+)\s*-\s*(\S+)$/);
  if (!match || value.trim().toLowerCase() === "off") return { on: false, from: "23:00", to: "08:00" };
  return { on: true, from: match[1] ?? "", to: match[2] ?? "" };
}

function QuietHours(props: { settings: DaemonSettings; view: () => SettingsView; compact?: boolean }) {
  const on = signal(false);
  const from = signal("");
  const to = signal("");
  const dirty = signal(false);
  const error = signal<string | undefined>(undefined);
  const outcome = signal<Outcome>(null);
  const saving = signal(false);

  // From the daemon, and again when it changes, unless something was changed here.
  effect(() => {
    const value = props.view().quietHours;
    untracked(() => {
      if (dirty()) return;
      const parts = splitQuietHours(value);
      on.set(parts.on);
      from.set(parts.from);
      to.set(parts.to);
    });
  });

  const edit = (apply: () => void) => {
    apply();
    dirty.set(true);
    error.set(undefined);
    outcome.set(null);
  };

  const save = async () => {
    error.set(undefined);
    saving.set(true);
    const result = await props.settings.save({ quietHours: on() ? `${from().trim()}-${to().trim()}` : "off" });
    saving.set(false);
    if (!result.ok) {
      error.set(s.settingError(result.field, result.message));
      return;
    }
    dirty.set(false);
    const parts = splitQuietHours(result.view.quietHours);
    on.set(parts.on);
    if (parts.on) {
      from.set(parts.from);
      to.set(parts.to);
    }
    outcome.set({ tone: "quiet", text: s.saved });
  };

  const time = (label: string, value: () => string, set: (v: string) => void, testID: string) => (
    <Input
      value={value()}
      onChange={({ value: next }) => edit(() => set(next))}
      placeholder="00:00"
      accessibilityLabel={s.fieldOf(s.quietHours, label)}
      testID={testID}
      invalid={!!error()}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="numbers-and-punctuation"
      style={{ width: 88 }}
    />
  );

  return (
    <View>
      <SettingsRow title={s.quietHours} description={s.quietHoursHint} error={on() ? undefined : error()} testID="settings-row-quiet">
        <Switch checked={on()} onCheckedChange={(next) => edit(() => on.set(next))} accessibilityLabel={s.quietHours} testID="quiet-switch" />
      </SettingsRow>
      <If when={on()}>
        <SettingsRow title={s.quietFrom} testID="settings-row-quiet-from">
          {time(s.quietFrom, from, (v) => from.set(v), "quiet-from")}
        </SettingsRow>
        <SettingsRow title={s.quietTo} error={error()} testID="settings-row-quiet-to">
          {time(s.quietTo, to, (v) => to.set(v), "quiet-to")}
        </SettingsRow>
      </If>
      <ActionRow outcome={outcome()} testID="quiet-outcome">
        <Button disabled={!dirty()} pending={saving()} onPress={() => void save()} testID="quiet-save">
          {s.save}
        </Button>
      </ActionRow>
    </View>
  );
}

export function NotificationsSection(props: { settings: DaemonSettings; compact?: boolean }) {
  return (
    <DaemonGate settings={props.settings}>
      {(view) => <QuietHours settings={props.settings} view={view} compact={props.compact} />}
    </DaemonGate>
  );
}
