// The app once it is connected: the sidebar (对话, 活动, 记忆, the triggers
// under 在留意, 连接设置), the header with the status and the 更多 menu, and
// the page shown in the main window.

import { Text, View, computed, signal } from "nsh";
import { AlertDialog, Button as BaseButton, Popover } from "nsh/base";
import { AppShell } from "../components/AppShell";
import { SidebarNav } from "../components/SidebarNav";
import type { Connection } from "../data/api";
import { shortBrief } from "../data/format";
import type { Store } from "../data/store";
import { s } from "../strings";
import { shadow } from "../theme/tokens";
import { ActivityPage } from "./ActivityPage";
import { ChatPage } from "./ChatPage";
import { type ConnectResult, ConnectForm } from "./ConnectForm";
import { MemoryPage } from "./MemoryPage";

export type Page = "chat" | "activity" | "memory" | "settings";

/** The header's status: the first that applies. */
export function statusText(store: Store): string {
  const c = store.connection();
  if (c === "unauthorized") return s.statusUnauthorized;
  if (c !== "open") return s.statusOffline;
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
  initialPage?: Page;
}) {
  const store = props.store;
  const page = signal<Page>(props.initialPage ?? "chat");
  const drawer = signal(false);
  const menuOpen = signal(false);
  const status = computed(() => statusText(store));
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
      title: result.ok ? s.tidyDone() : s.tidyRefusedTitle,
      ...(result.ok ? {} : { description: (result.code ? s.tidyRefused[result.code] : undefined) ?? s.tidyRefusedOther }),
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
      groupRows={store.triggers().map((t) => ({ id: t.name, label: shortBrief(t.brief) }))}
      onPick={() => go("activity")}
      onFooterPress={() => go("settings")}
      labels={{ group: s.watching, footer: s.connectionSettings, searchPlaceholder: s.searchPlaceholder, groupEmpty: s.nothingWatching }}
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
              {menuRow(s.connectionSettings, "menu-settings", () => {
                menuOpen.set(false);
                go("settings");
              })}
            </Popover>
          ),
        },
      ]}
    >
      <If when={page() === "chat"}>
        <ChatPage store={store} />
      </If>
      <If when={page() === "activity"}>
        <ActivityPage store={store} />
      </If>
      <If when={page() === "memory"}>
        <MemoryPage store={store} />
      </If>
      <If when={page() === "settings"}>
        <View class="min-h-0 flex-1 items-center px-4 pt-10">
          <ConnectForm
            embedded
            initialAddress={props.connection.address}
            onConnect={props.onSaveConnection}
            onCancel={() => go("chat")}
            onForget={props.onForget}
          />
        </View>
      </If>
    </AppShell>
  );
}
