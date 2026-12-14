// 通知: the daemon holds unsolicited messages during this window. Use its local clock
// unless the person explicitly chooses an IANA time zone.

import { View, effect, signal, untracked } from "nsh";
import { Button } from "../../components/Button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import type { DaemonSettings } from "../../data/daemonSettings";
import { deviceTimezone } from "../../data/format";
import type { SettingsView } from "../../data/types";
import { s } from "../../strings";
import { Actions, DaemonGate, notify, pendingMark, Row } from "./common";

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
  const zone = signal("");
  const timeDirty = signal(false);
  const zoneDirty = signal(false);
  const supportsZone = () => props.view().quietHoursTimezone !== undefined;
  const error = signal<{ field: string; message: string } | undefined>(undefined);
  const zoneError = () => error()?.field === "quietHoursTimezone" ? error()?.message : undefined;
  const timeError = () => error()?.field === "quietHoursTimezone" ? undefined : error()?.message;
  const saving = signal(false);
  const savesZone = () => on() && supportsZone() && zoneDirty();
  // Switching on and then back off on an already disabled daemon is not a change.
  const savesTime = () => timeDirty() && (on() || splitQuietHours(props.view().quietHours).on);
  const canSave = () => !saving() && (savesTime() || savesZone());

  // From the daemon, and again when it changes, unless something was changed here.
  effect(() => {
    const { quietHours: value, quietHoursTimezone } = props.view();
    untracked(() => {
      if (!zoneDirty()) zone.set(quietHoursTimezone ?? "");
      if (timeDirty()) return;
      const parts = splitQuietHours(value);
      on.set(parts.on);
      from.set(parts.from);
      to.set(parts.to);
    });
  });

  const edit = (apply: () => void) => {
    apply();
    timeDirty.set(true);
    error.set(undefined);
  };

  const save = async () => {
    if (!canSave()) return;
    error.set(undefined);
    saving.set(true);
    const result = await props.settings.save({
      ...(savesTime() ? { quietHours: on() ? `${from().trim()}-${to().trim()}` : "off" } : {}),
      ...(savesZone() ? { quietHoursTimezone: zone().trim() || null } : {}),
    });
    saving.set(false);
    if (!result.ok) {
      error.set({ field: result.field, message: s.settingError(result.field, result.message) });
      return;
    }
    timeDirty.set(false);
    // Turning the window off discards the hidden edit, not the zone already saved on the daemon.
    zoneDirty.set(false);
    zone.set(result.view.quietHoursTimezone ?? "");
    const parts = splitQuietHours(result.view.quietHours);
    on.set(parts.on);
    if (parts.on) {
      from.set(parts.from);
      to.set(parts.to);
    }
    notify("quiet", { tone: "quiet", text: s.saved });
  };

  const time = (label: string, value: () => string, set: (v: string) => void, testID: string) => (
    <Input
      value={value()}
      onChange={({ value: next }) => edit(() => set(next))}
      placeholder="00:00"
      accessibilityLabel={s.fieldOf(s.quietHours, label)}
      testID={testID}
      invalid={!!timeError()}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="numbers-and-punctuation"
      style={{ width: 88 }}
    />
  );

  return (
    <View>
      <Row title={s.quietHours} description={supportsZone() ? s.quietHoursZonedHint : s.quietHoursHint} error={on() ? undefined : error()?.message} testID="settings-row-quiet">
        <Switch checked={on()} onCheckedChange={(next) => edit(() => on.set(next))} accessibilityLabel={s.quietHours} testID="quiet-switch" />
      </Row>
      <If when={on()}>
        <Row title={s.quietFrom} testID="settings-row-quiet-from">
          {time(s.quietFrom, from, (v) => from.set(v), "quiet-from")}
        </Row>
        <Row title={s.quietTo} error={timeError()} testID="settings-row-quiet-to">
          {time(s.quietTo, to, (v) => to.set(v), "quiet-to")}
        </Row>
        <If when={supportsZone()}>
          <Row title={s.quietTimezone} description={s.quietTimezoneHint} error={zoneError()} stacked={props.compact === true} testID="settings-row-quiet-timezone">
            <Input
              value={zone()}
              onChange={({ value }) => {
                zone.set(value);
                zoneDirty.set(true);
                error.set(undefined);
              }}
              placeholder={deviceTimezone() ?? ""}
              accessibilityLabel={s.quietTimezone}
              testID="quiet-timezone"
              invalid={!!zoneError()}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ width: props.compact ? undefined : 200 }}
            />
          </Row>
        </If>
      </If>
      <Actions>
        <Button
          variant="primary"
          size="sm"
          label={s.save}
          leading={pendingMark(saving())}
          disabled={!canSave()}
          onPress={() => void save()}
          testID="quiet-save"
        />
      </Actions>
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
