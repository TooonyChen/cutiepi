// The settings window: 通用 (this device), then the daemon's 模型, 渠道, 通知, 连接 and
// 关于. It loads what the daemon says about itself when it opens; the daemon's settings
// are the store's, kept fresh by the `settings` event.

import { signal, effect, untracked } from "nsh";
import { SettingsWindow, type SettingsSection } from "../../components/SettingsWindow";
import type { Connection } from "../../data/api";
import type { PrefsStore } from "../../data/prefs";
import type { Store } from "../../data/store";
import type { Status } from "../../data/types";
import { s } from "../../strings";
import type { ConnectResult } from "../ConnectForm";
import { AboutSection } from "./AboutSection";
import { ChannelsSection } from "./ChannelsSection";
import { ConnectionSection } from "./ConnectionSection";
import { GeneralSection } from "./GeneralSection";
import { ModelsSection } from "./ModelsSection";
import { NotificationsSection } from "./NotificationsSection";

export type SettingsKey = "general" | "models" | "channels" | "notifications" | "connection" | "about";

export function Settings(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  store: Store;
  prefs: PrefsStore;
  connection: Connection;
  compact: boolean;
  initialSection?: SettingsKey;
  /** Open on this section (a jump from elsewhere in the app, such as the not-ready conversation). */
  section?: SettingsKey | null;
  onSaveConnection: (connection: Connection) => Promise<ConnectResult>;
  onDisconnect: () => void;
}) {
  // On a narrow window the list of sections comes first.
  const active = signal<SettingsKey | null>(props.compact ? null : (props.initialSection ?? "general"));
  const status = signal<Status | null>(null);
  effect(() => {
    if (!props.open) return;
    const wanted = props.section;
    untracked(() => {
      if (wanted) active.set(wanted);
      else if (props.compact && !props.initialSection) active.set(null);
      void props.store.status().then((value) => status.set(value));
      void props.store.daemonSettings.refresh();
    });
  });
  const sections = (): SettingsSection[] => [
    { key: "general", label: s.sectionGeneral, glyph: "gear", group: s.groupApp },
    { key: "models", label: s.sectionModels, glyph: "model", group: s.groupDaemon },
    { key: "channels", label: s.sectionChannels, glyph: "send", group: s.groupDaemon },
    { key: "notifications", label: s.sectionNotifications, glyph: "bell", group: s.groupDaemon },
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
      <If when={active() === "models"}>
        <ModelsSection settings={props.store.daemonSettings} compact={props.compact} />
      </If>
      <If when={active() === "channels"}>
        <ChannelsSection settings={props.store.daemonSettings} compact={props.compact} />
      </If>
      <If when={active() === "notifications"}>
        <NotificationsSection settings={props.store.daemonSettings} compact={props.compact} />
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
