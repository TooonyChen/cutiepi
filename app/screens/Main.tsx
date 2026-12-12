// The app once it is connected: the sidebar (对话, 活动, 记忆, the triggers
// under 在留意, and the account row with its menu), the header with the status and
// the 更多 menu, the page shown in the main window, and the settings window.

import { Text, View, computed, keymap, signal, windowSize } from "nsh";
import { AlertDialog, Button as BaseButton, Popover } from "nsh/base";
import { AppShell } from "../components/AppShell";
import { SidebarNav } from "../components/SidebarNav";
import type { Connection } from "../data/api";
import type { PrefsStore } from "../data/prefs";
import { triggerLabel } from "../data/names";
import type { Store } from "../data/store";
import { s } from "../strings";
import { shadow } from "../theme/tokens";
import { AccountMenu, SETTINGS_KEYS, confirmDisconnect } from "./AccountMenu";
import { ActivityPage } from "./ActivityPage";
import { ChatPage } from "./ChatPage";
import type { ConnectResult } from "./ConnectForm";
import { MemoryPage } from "./MemoryPage";
import { Settings, type SettingsKey } from "./settings/Settings";

export type Page = "chat" | "activity" | "memory";

/** The header's status: the first that applies. */
export function statusText(store: Store): string {
  const c = store.connection();
  if (c === "unauthorized") return s.statusUnauthorized;
  if (c !== "open") return s.statusOffline;
  if (store.daemonSettings.notReady()) return s.statusNoModel;
  const control = store.browser()?.control;
  if (control === "user") return s.statusUserBrowser;
  if (control === "assistant") return s.statusAssistantBrowser;
  const waiting = store.waitingTasks().length;
  if (waiting > 0) return s.statusWaiting(waiting);
  if (store.replying()) return s.statusReplying;
  return s.statusIdle;
}

export function Main(props: {
  store: Store;
  connection: Connection;
  onSaveConnection: (connection: Connection) => Promise<ConnectResult>;
  onForget: () => void;
  prefs: PrefsStore;
  initialPage?: Page;
  /** Open the settings window at start, on this section (tests and screenshots). */
  initialSettings?: SettingsKey;
}) {
  const store = props.store;
  const page = signal<Page>(props.initialPage ?? "chat");
  const drawer = signal(false);
  const menuOpen = signal(false);
  const status = computed(() => statusText(store));
  const settingsOpen = signal(props.initialSettings !== undefined);
  /** The section a jump asked for; null opens where the window was. */
  const settingsSection = signal<SettingsKey | null>(null);
  const openSettings = (section: SettingsKey | null = null) => {
    menuOpen.set(false);
    drawer.set(false);
    settingsSection.set(section);
    settingsOpen.set(true);
  };
  const displayName = () => props.prefs.prefs().name || s.defaultName;
  // The settings shortcut works wherever there is a keyboard.
  keymap.bind(SETTINGS_KEYS, () => openSettings(), { when: "always" });
  store.start();

  const go = (next: Page) => {
    page.set(next);
    drawer.set(false);
    if (next === "activity") {
      void store.refreshTasks();
      void store.refreshTriggers();
    }
  };

  const tidy = async () => {
    menuOpen.set(false);
    const answer = await AlertDialog.show({
      title: s.tidyTitle,
      description: s.tidyBody,
      actions: [
        { id: "cancel", label: s.cancel, role: "cancel" },
        { id: "tidy", label: s.tidyConfirm, role: "default" },
      ],
    });
    if (answer.action !== "tidy") return;
    const result = await store.newSession();
    await AlertDialog.show({
      title: result.ok ? s.tidyDoneFor() : s.tidyRefusedTitle,
      ...(result.ok ? {} : { description: s.tidyRefusedFor(result.code) }),
      actions: [{ id: "ok", label: s.ok, role: "default" }],
    });
  };

  const waiting = () => store.waitingTasks().length;

  const sidebar = (
    <SidebarNav
      fill
      workspace={{ name: s.appName, monogram: "c", glyph: "sparkle" }}
      navItems={[
        { key: "chat", label: s.navChat, glyph: "home" },
        { key: "activity", label: s.navActivity, glyph: "list", ...(waiting() > 0 ? { count: s.waitingBadge(waiting()) } : {}) },
        { key: "memory", label: s.navMemory, glyph: "book" },
      ]}
      activeNav={page()}
      onNavigate={(key) => go(key as Page)}
      groupRows={store.triggers().map((t) => ({ id: t.name, label: triggerLabel(t) }))}
      onPick={() => go("activity")}
      renderFooter={(collapsed) => (
        <AccountMenu
          name={displayName()}
          address={props.connection.address}
          connected={store.connection() === "open"}
          collapsed={collapsed}
          onSettings={() => openSettings()}
          onForget={props.onForget}
        />
      )}
      labels={{ group: s.watching, searchPlaceholder: s.searchPlaceholder, groupEmpty: s.nothingWatching }}
    />
  );

  const menuRow = (label: string, testID: string, onPress: () => void) => (
    <BaseButton onPress={onPress} testID={testID} class="h-9 w-full flex-row items-center rounded-[8px] px-2.5 hover:bg-hover">
      <Text class="text-[13.5px] text-ink">{label}</Text>
    </BaseButton>
  );

  return (
    <AppShell
      sidebar={sidebar}
      title={s.appName}
      status={status()}
      menuLabel={s.menu}
      drawerOpen={drawer()}
      onDrawerOpenChange={(open) => drawer.set(open)}
      actions={[
        {
          key: "more",
          glyph: "ellipsis",
          label: s.more,
          render: (button) => (
            <Popover
              open={menuOpen()}
              onOpenChange={(e) => menuOpen.set(e.open)}
              placement="bottom"
              align="end"
              offset={6}
              margin={8}
              popupClass={`w-48 rounded-[12px] bg-surface p-1 ${shadow.overlay} transition-all duration-150 ease-out-strong`}
              popupStartingClass="opacity-0 scale-95"
              popupEndingClass="opacity-0 scale-95"
              trigger={<View>{button}</View>}
            >
              {menuRow(s.tidyContext, "menu-tidy", () => void tidy())}
              {menuRow(s.settings, "menu-settings", () => openSettings())}
            </Popover>
          ),
        },
      ]}
    >
      <If when={page() === "chat"}>
        <ChatPage store={store} onOpenSettings={(section) => openSettings(section)} />
      </If>
      <If when={page() === "activity"}>
        <ActivityPage store={store} />
      </If>
      <If when={page() === "memory"}>
        <MemoryPage store={store} />
      </If>
      <Settings
        open={settingsOpen()}
        onOpenChange={(open) => settingsOpen.set(open)}
        store={store}
        prefs={props.prefs}
        connection={props.connection}
        compact={windowSize().width < 720}
        {...(props.initialSettings ? { initialSection: props.initialSettings } : {})}
        section={settingsSection()}
        onSaveConnection={props.onSaveConnection}
        onDisconnect={() => void confirmDisconnect(props.onForget)}
      />
    </AppShell>
  );
}
