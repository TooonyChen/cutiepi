// The app once it is connected: the sidebar (对话, 活动, 记忆, the triggers
// under 在留意, and the account row with its menu), the header with the status and
// the 更多 menu, the page shown in the main window, and the settings window. Questions are
// shadcn-nsh AlertDialogs, the 更多 menu is its Menu, and what an action came to is a Toast
// (the Toaster is mounted here, once).

import { computed, keymap, signal, windowSize } from "nsh";
import { AppShell } from "../components/AppShell";
import { SidebarNav } from "../components/SidebarNav";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../components/ui/menu";
import { Toaster } from "../components/ui/toast";
import type { Connection } from "../data/api";
import type { PrefsStore } from "../data/prefs";
import { triggerLabel } from "../data/names";
import type { Store } from "../data/store";
import { s } from "../strings";
import { AccountMenu, DisconnectConfirm, SETTINGS_KEYS } from "./AccountMenu";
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
  /** The question before the connection is forgotten is open. */
  const askDisconnect = signal(false);
  /** The question before 整理上下文 is open. */
  const askTidy = signal(false);
  /** What 整理上下文 came to, shown once it answered. */
  const tidied = signal<{ ok: true } | { ok: false; code?: string } | null>(null);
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
    const result = await store.newSession();
    tidied.set(result.ok ? { ok: true } : { ok: false, ...(result.code !== undefined ? { code: result.code } : {}) });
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
          onDisconnect={() => askDisconnect.set(true)}
        />
      )}
      labels={{ group: s.watching, searchPlaceholder: s.searchPlaceholder, groupEmpty: s.nothingWatching }}
    />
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
            <Menu open={menuOpen()} onOpenChange={(open) => menuOpen.set(open)}>
              <MenuTrigger>{button}</MenuTrigger>
              <MenuContent side="bottom" align="end" minWidth={192}>
                <MenuItem onSelect={() => askTidy.set(true)} testID="menu-tidy">
                  {s.tidyContext}
                </MenuItem>
                <MenuItem onSelect={() => openSettings()} testID="menu-settings">
                  {s.settings}
                </MenuItem>
              </MenuContent>
            </Menu>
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
        onDisconnect={() => askDisconnect.set(true)}
      />
      <DisconnectConfirm open={askDisconnect()} onOpenChange={(open) => askDisconnect.set(open)} onConfirm={props.onForget} />
      <AlertDialog
        open={askTidy()}
        onOpenChange={(open) => askTidy.set(open)}
        onAction={({ action }) => {
          if (action === "tidy") void tidy();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>{s.tidyTitle}</AlertDialogTitle>
          <AlertDialogDescription>{s.tidyBody}</AlertDialogDescription>
          <AlertDialogCancel>{s.cancel}</AlertDialogCancel>
          <AlertDialogAction id="tidy" role="default">
            {s.tidyConfirm}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={tidied() !== null} onOpenChange={(open) => !open && tidied.set(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{tidied()?.ok ? s.tidyDoneFor() : s.tidyRefusedTitle}</AlertDialogTitle>
          <If when={tidied() && !tidied()?.ok}>
            <AlertDialogDescription>{s.tidyRefusedFor((tidied() as { code?: string } | null)?.code)}</AlertDialogDescription>
          </If>
          <AlertDialogAction id="ok" role="default">
            {s.ok}
          </AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
      <Toaster />
    </AppShell>
  );
}
