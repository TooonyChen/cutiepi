// The settings window: 通用, 连接 and 关于. It loads what the daemon says about itself
// when it opens.

import { signal, effect, untracked } from "nsh";
import { SettingsWindow, type SettingsSection } from "../../components/SettingsWindow";
import type { Connection } from "../../data/api";
import type { PrefsStore } from "../../data/prefs";
import type { Store } from "../../data/store";
import type { Status } from "../../data/types";
import { s } from "../../strings";
import type { ConnectResult } from "../ConnectForm";
import { AboutSection } from "./AboutSection";
import { ConnectionSection } from "./ConnectionSection";
import { GeneralSection } from "./GeneralSection";

export type SettingsKey = "general" | "connection" | "about";

export function Settings(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  store: Store;
  prefs: PrefsStore;
  connection: Connection;
  compact: boolean;
  initialSection?: SettingsKey;
  onSaveConnection: (connection: Connection) => Promise<ConnectResult>;
  onDisconnect: () => void;
}) {
  // On a narrow window the list of sections comes first.
  const active = signal<SettingsKey | null>(props.compact ? null : (props.initialSection ?? "general"));
  const status = signal<Status | null>(null);
  effect(() => {
    if (!props.open) return;
    untracked(() => {
      if (props.compact && !props.initialSection) active.set(null);
      void props.store.status().then((value) => status.set(value));
    });
  });
  const sections = (): SettingsSection[] => [
    { key: "general", label: s.sectionGeneral, glyph: "gear", group: s.groupApp },
    { key: "connection", label: s.sectionConnection, glyph: "web", group: s.groupDaemon },
    { key: "about", label: s.sectionAbout, glyph: "sparkle", group: s.groupDaemon },
  ];
  return (
    <SettingsWindow
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={s.settingsTitle}
      sections={sections()}
      active={active()}
      onSelect={(key) => active.set(key as SettingsKey | null)}
      compact={props.compact}
      labels={{ close: s.close, back: s.back, sections: s.settingsSections }}
      testID="settings-window"
    >
      <If when={active() === "general"}>
        <GeneralSection prefs={props.prefs} compact={props.compact} />
      </If>
      <If when={active() === "connection"}>
        <ConnectionSection
          connection={props.connection}
          state={props.store.connection()}
          status={status()}
          compact={props.compact}
          onSave={props.onSaveConnection}
          onDisconnect={props.onDisconnect}
        />
      </If>
      <If when={active() === "about"}>
        <AboutSection status={status()} />
      </If>
    </SettingsWindow>
  );
}
