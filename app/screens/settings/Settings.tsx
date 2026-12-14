// The settings window: 通用 (this device), then the daemon's 模型, 语音, 连接器 and 技能 (only
// where the daemon has them), 渠道, 通知, 连接 and 关于. It loads what the daemon says about itself when it opens; the daemon's settings
// are the store's, kept fresh by the `settings` event.
//
// Composed from the libraries (app/README.md, "Where components come from"): shadcn-nsh's
// Dialog is the window (Escape closes it); the sections are shadcn-nsh Items, each in a
// Pressable, under their group's heading; close and back are Beautiful UI Buttons. Wide, the
// sections are a column beside the active one; on a narrow window the window fills the
// screen and shows the sections first, then one section with a back button.

import type { JSX } from "nsh";
import { Scroll, Text, View, effect, signal, untracked, windowSize } from "nsh";
import { Button } from "../../components/Button";
import { Icon } from "../../components/Icon";
import type { GlyphName } from "../../components/icons";
import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "../../components/ui/item";
import { Pressable } from "../../components/ui/pressable";
import type { Connection } from "../../data/api";
import type { PrefsStore } from "../../data/prefs";
import type { Store } from "../../data/store";
import type { Status } from "../../data/types";
import { s } from "../../strings";
import type { ConnectResult } from "../ConnectForm";
import { AboutSection } from "./AboutSection";
import { ChannelsSection } from "./ChannelsSection";
import { ConnectorsSection } from "./ConnectorsSection";
import { ConnectionSection } from "./ConnectionSection";
import { GeneralSection } from "./GeneralSection";
import { ModelsSection } from "./ModelsSection";
import { NotificationsSection } from "./NotificationsSection";
import { SkillsSection } from "./SkillsSection";
import { VoiceSection } from "./VoiceSection";

export type SettingsKey = "general" | "models" | "voice" | "connectors" | "skills" | "channels" | "notifications" | "connection" | "about";

type Section = { key: SettingsKey; label: string; glyph: GlyphName; group: string };

const WIDE_WIDTH = 860;

/** The sections in their groups, each group under its heading. */
function SectionList(props: { sections: Section[]; active: SettingsKey | null; compact: boolean; onSelect: (key: SettingsKey) => void }) {
  const groups = () => {
    const out: Array<{ name: string; sections: Section[] }> = [];
    for (const section of props.sections) {
      const last = out[out.length - 1];
      if (last && last.name === section.group) last.sections.push(section);
      else out.push({ name: section.group, sections: [section] });
    }
    return out;
  };
  return (
    <View accessibilityLabel={s.settingsSections} class="gap-0.5">
      <Each of={groups()} key={(group: { name: string; sections: Section[] }) => group.name}>
        {(group) => (
          <View class="gap-0.5">
            <Text class="px-2.5 pb-1 pt-3 text-[11.5px] font-medium text-ink-3">{group().name}</Text>
            <ItemGroup>
              <Each of={group().sections} key={(section: Section) => section.key}>
                {(section) => {
                  const current = () => !props.compact && section().key === props.active;
                  return (
                    <View>
                      <Pressable
                        onPress={() => props.onSelect(section().key)}
                        selected={current()}
                        accessibilityLabel={section().label}
                        testID={`settings-section-${section().key}`}
                      >
                        <Item size="sm" variant={current() ? "muted" : "default"} selectable={false}>
                          <ItemMedia>
                            <Icon glyph={section().glyph} size={16} />
                          </ItemMedia>
                          <ItemContent>
                            <ItemTitle>{section().label}</ItemTitle>
                          </ItemContent>
                          <If when={props.compact}>
                            <ItemActions>
                              <Icon glyph="chevronRight" size={14} />
                            </ItemActions>
                          </If>
                        </Item>
                      </Pressable>
                      <If when={props.compact}>
                        <ItemSeparator />
                      </If>
                    </View>
                  );
                }}
              </Each>
            </ItemGroup>
          </View>
        )}
      </Each>
    </View>
  );
}

/** An icon-only Beautiful UI Button for the window's bar. */
const barButton = (glyph: GlyphName, label: string, onPress: () => void, testID: string): JSX.Element => (
  <Button variant="quiet" size="xs" class="size-8 px-0" leading={<Icon glyph={glyph} size={16} />} accessibilityLabel={label} onPress={onPress} testID={testID} />
);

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
      void props.store.skills.refresh();
      void props.store.connectors.refresh();
    });
  });
  const sections = (): Section[] => [
    { key: "general", label: s.sectionGeneral, glyph: "gear", group: s.groupApp },
    { key: "models", label: s.sectionModels, glyph: "model", group: s.groupDaemon },
    { key: "voice", label: s.sectionVoice, glyph: "mic", group: s.groupDaemon },
    // Only where the daemon has them: an older daemon answers 404 and gets no section.
    ...(props.store.connectors.available() === true ? [{ key: "connectors" as const, label: s.sectionConnectors, glyph: "connector" as const, group: s.groupDaemon }] : []),
    ...(props.store.skills.available() === true ? [{ key: "skills" as const, label: s.sectionSkills, glyph: "skill" as const, group: s.groupDaemon }] : []),
    { key: "channels", label: s.sectionChannels, glyph: "send", group: s.groupDaemon },
    { key: "notifications", label: s.sectionNotifications, glyph: "bell", group: s.groupDaemon },
    { key: "connection", label: s.sectionConnection, glyph: "web", group: s.groupDaemon },
    { key: "about", label: s.sectionAbout, glyph: "sparkle", group: s.groupDaemon },
  ];
  const current = () => sections().find((section) => section.key === active()) ?? null;
  const page = (): JSX.Element => (
    <Scroll class="min-h-0 flex-1" contentClass={props.compact ? "px-4 pb-8" : "px-8 pb-8"}>
      <If when={!props.compact}>
        <Text role="header" class="pb-2 pt-6 text-[18px] font-semibold text-ink">
          {current()?.label ?? ""}
        </Text>
      </If>
        <If when={active() === "general"}>
          <GeneralSection prefs={props.prefs} compact={props.compact} />
        </If>
        <If when={active() === "models"}>
          <ModelsSection settings={props.store.daemonSettings} compact={props.compact} />
        </If>
        <If when={active() === "voice"}>
          <VoiceSection settings={props.store.daemonSettings} compact={props.compact} />
        </If>
        <If when={active() === "connectors" && props.store.connectors.available() === true}>
          <ConnectorsSection connectors={props.store.connectors} compact={props.compact} />
        </If>
        <If when={active() === "skills" && props.store.skills.available() === true}>
          <SkillsSection skills={props.store.skills} />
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
    </Scroll>
  );
  const list = () => <SectionList sections={sections()} active={active()} compact={props.compact} onSelect={(key) => active.set(key)} />;
  const size = () => windowSize();
  return (
    <Dialog open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <DialogContent
        scroll={false}
        width={props.compact ? size().width : WIDE_WIDTH}
        style={
          props.compact
            ? { width: size().width, maxWidth: size().width, height: size().height, maxHeight: size().height, margin: 0, padding: 0, borderRadius: 0, borderWidth: 0, gap: 0 }
            : { height: Math.min(640, Math.round(size().height * 0.86)), padding: 0, gap: 0 }
        }
        accessibilityLabel={s.settingsTitle}
        testID="settings-window"
      >
        <View class="h-14 flex-row items-center gap-2 border-b border-line px-3">
          <If when={props.compact && current()}>{barButton("chevronLeft", s.back, () => active.set(null), "settings-back")}</If>
          <DialogTitle class={`min-w-0 flex-1 ${props.compact && current() ? "" : "pl-2"}`}>{props.compact && current() ? (current()?.label ?? "") : s.settingsTitle}</DialogTitle>
          {barButton("x", s.close, () => props.onOpenChange(false), "settings-close")}
        </View>
        <If
          when={props.compact}
          else={
            <View class="min-h-0 flex-1 flex-row">
              <View class="w-[220px] border-r border-line px-2 py-2">{list()}</View>
              <View class="min-w-0 flex-1">{page()}</View>
            </View>
          }
        >
          <If when={current()} else={<View class="flex-1 px-2">{list()}</View>}>
            {page()}
          </If>
        </If>
      </DialogContent>
    </Dialog>
  );
}
