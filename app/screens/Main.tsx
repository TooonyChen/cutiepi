// The app once it is connected: the sidebar (对话, 活动, 记忆, the triggers and the
// follow-ups being watched under 在留意, and the account row with its menu), the header with the status and
// the 更多 menu, the page shown in the main window, and the settings window. Questions are
// shadcn-nsh AlertDialogs, the 更多 menu is its Menu, and what an action came to is a Toast
// (the Toaster is mounted here, once). A task opened from the conversation or the activity
// page takes the main window's place until its back control returns to where it was opened;
// on the web the page's address names it (`#task=<id>`), so a reload comes back to it. A
// follow-up opened from the activity page or the sidebar does the same (`#followup=<id>`).

import { UrlScheme, cleanup, computed, keymap, platform, signal, windowSize } from "nsh";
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
import { activeFollowups } from "../data/followups";
import { triggerLabel } from "../data/names";
import { followupFromUrl, taskFromUrl, urlForFollowup, urlForTask } from "../data/route";
import type { Store } from "../data/store";
import { s } from "../strings";
import { AccountMenu, DisconnectConfirm, SETTINGS_KEYS } from "./AccountMenu";
import { ActivityPage } from "./ActivityPage";
import { ChatPage } from "./ChatPage";
import type { ConnectResult } from "./ConnectForm";
import { FollowupPage } from "./FollowupPage";
import { stateLook, stateOf } from "./followups";
import { MemoryPage } from "./MemoryPage";
import { Settings, type SettingsKey } from "./settings/Settings";
import { TaskPage } from "./TaskPage";

export type Page = "chat" | "activity" | "memory";

/** The header's status: the first that applies. */
export function statusText(store: Store): string {
  const c = store.connection();
  if (c === "unauthorized") return s.statusUnauthorized;
  if (c !== "open") return s.statusOffline;
  if (store.daemonSettings.notReady()) return s.statusNoModel;
  const control = store.browser()?.control;
  // What waits for the person comes first: the browser they took over, then questions.
  if (control === "user") return s.statusUserBrowser;
  const waiting = store.waitingTasks().length;
  if (waiting > 0) return s.statusWaiting(waiting);
  // Then work going on in the background, then the assistant's own.
  // Subtasks are part of their parent's work: the parent counts once.
  const running = store.topTasks().filter((t) => t.status === "running" && !t.waiting).length;
  if (running > 0) return s.statusRunningFor(running);
  if (control === "assistant") return s.statusAssistantBrowser;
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
  /** Open this task's page at start (tests); on the web the address can name one too. */
  initialTask?: string;
  /** Open this follow-up's page at start (tests); on the web the address can name one too. */
  initialFollowup?: string;
}) {
  const store = props.store;
  const page = signal<Page>(props.initialPage ?? "chat");
  /** The page's address on the web, where it can carry the open task; null elsewhere. */
  const address = (): string | null => (platform.os === "web" ? UrlScheme.url() : null);
  /** The task whose page is open, in place of `page`. */
  const task = signal<string | null>(props.initialTask ?? taskFromUrl(address()) ?? null);
  /** The follow-up whose page is open, in place of `page` (a task's page comes first). */
  const followup = signal<string | null>(props.initialFollowup ?? followupFromUrl(address()) ?? null);
  const setAddress = (id: string | null, history: "push" | "replace") => {
    const url = address();
    if (url && taskFromUrl(url) !== (id ?? undefined)) UrlScheme.setUrl(urlForTask(url, id), { history });
  };
  const setFollowupAddress = (id: string | null, history: "push" | "replace") => {
    const url = address();
    if (url && followupFromUrl(url) !== (id ?? undefined)) UrlScheme.setUrl(urlForFollowup(url, id), { history });
  };
  /** Opens a task's page; `replace` takes the place of the page shown (a subtask's way back to its parent). */
  const openTask = (id: string, replace = false) => {
    followup.set(null);
    task.set(id);
    drawer.set(false);
    setAddress(id, replace ? "replace" : "push");
  };
  const closeTask = () => {
    if (task() === null) return;
    task.set(null);
    setAddress(null, "replace");
    if (page() === "activity") void store.refreshTasks();
  };
  const openFollowup = (id: string) => {
    task.set(null);
    followup.set(id);
    drawer.set(false);
    setFollowupAddress(id, "push");
  };
  const closeFollowup = () => {
    if (followup() === null) return;
    followup.set(null);
    setFollowupAddress(null, "replace");
  };
  // The browser's back and forward, or an address typed: show the task or follow-up it names, or none.
  if (platform.os === "web") {
    const stop = UrlScheme.on("change", () => {
      task.set(taskFromUrl(address()) ?? null);
      followup.set(followupFromUrl(address()) ?? null);
    });
    cleanup(stop);
  }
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
    closeTask();
    closeFollowup();
    page.set(next);
    drawer.set(false);
    if (next === "activity") {
      void store.refreshTasks();
      void store.refreshTriggers();
      void store.refreshFollowups();
    }
  };

  /** Follow-up rows of the sidebar are told apart from triggers by this prefix (a trigger's name could be "f1"). */
  const FOLLOWUP_ROW = "followup:";
  /**
   * 在留意 in the sidebar: the triggers, then the follow-ups being watched. Where the daemon has
   * follow-ups, a clock marks a trigger and a follow-up's state icon marks it (an eye while
   * watched); a daemon without them gets the triggers as before, with no icons.
   */
  const watchedRows = () => {
    const triggers = store.triggers();
    if (store.followupsAvailable() !== true) return triggers.map((t) => ({ id: t.name, label: triggerLabel(t) }));
    const now = Date.now();
    return [
      ...triggers.map((t) => ({ id: t.name, label: triggerLabel(t), glyph: "clock" as const, accessibilityLabel: s.labelWithState(triggerLabel(t), s.scheduledGroup) })),
      ...activeFollowups(store.followups()).map((f) => {
        const look = stateLook(stateOf(store, f, now));
        return {
          id: `${FOLLOWUP_ROW}${f.id}`,
          label: f.title,
          glyph: look.glyph,
          glyphClass: `${look.tone}${look.spin ? " animate-spin" : ""}`,
          accessibilityLabel: s.labelWithState(f.title, look.label),
        };
      }),
    ];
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
      groupRows={watchedRows()}
      activeRow={followup() !== null && task() === null ? `${FOLLOWUP_ROW}${followup()}` : null}
      onPick={(id) => (id.startsWith(FOLLOWUP_ROW) ? openFollowup(id.slice(FOLLOWUP_ROW.length)) : go("activity"))}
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
      <Each of={task() ? [task() as string] : []} key={(id: string) => id}>
        {(id) => <TaskPage store={store} id={id()} onBack={closeTask} onOpenTask={openTask} onOpenSettings={(section) => openSettings(section)} />}
      </Each>
      <Each of={task() === null && followup() ? [followup() as string] : []} key={(id: string) => id}>
        {(id) => <FollowupPage store={store} id={id()} onBack={closeFollowup} />}
      </Each>
      <If when={task() === null && followup() === null}>
        <If when={page() === "chat"}>
          <ChatPage store={store} onOpenSettings={(section) => openSettings(section)} onOpenTask={(id) => openTask(id)} />
        </If>
        <If when={page() === "activity"}>
          <ActivityPage store={store} onOpenTask={(id) => openTask(id)} onOpenFollowup={openFollowup} />
        </If>
        <If when={page() === "memory"}>
          <MemoryPage store={store} />
        </If>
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
