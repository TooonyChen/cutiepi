// Mounts the real Main screen on the in-memory daemon, with the calls the app
// made shown in a line at the bottom so tests can read them.

import { Text, View, mount, signal } from "nsh";
import { Button } from "nsh/base";
import { createApi } from "../../data/api";
import { type PrefsStore, loadPrefs } from "../../data/prefs";
import { createStore } from "../../data/store";
import { type Page, Main } from "../../screens/Main";
import type { SettingsKey } from "../../screens/settings/Settings";
import { baseText } from "../../theme/tokens";
import { createFakeDaemon } from "./fakeDaemon";

export function mountApp(
  options: {
    page?: Page;
    settings?: SettingsKey;
    setup?: (daemon: ReturnType<typeof createFakeDaemon>) => void;
    controls?: Record<string, (daemon: ReturnType<typeof createFakeDaemon>) => void>;
  } = {},
) {
  const daemon = createFakeDaemon();
  options.setup?.(daemon);
  const connection = { address: "http://127.0.0.1:4717", token: "secret" };
  const store = createStore({ api: createApi(connection, daemon.fetchImpl), openSocket: daemon.openSocket });
  const calls = signal("");
  // What the app asked the daemon for, and what it asked of the app around it (save, forget).
  const events: string[] = [];
  setInterval(() => calls.set([...daemon.calls.filter((c) => !c.startsWith("GET")), ...events].join(" | ")), 30);
  // Prefs come from the test's storage, so a test can reopen the app and find them.
  const prefs = signal<PrefsStore | null>(null);
  void loadPrefs().then((loaded) => prefs.set(loaded));
  mount(() => (
    <View testID="app-root" class={`flex-1 bg-canvas ${baseText}`}>
      {options.controls ? (
        <View class="flex-row gap-1">
          {Object.entries(options.controls).map(([name, run]) => (
            <Button testID={`ctl-${name}`} onPress={() => run(daemon)} class="h-4 px-1">
              <Text class="text-[8px]">{name}</Text>
            </Button>
          ))}
        </View>
      ) : null}
      <If when={prefs()}>
        {(loaded) => (
          <Main
            store={store}
            prefs={loaded()}
            connection={connection}
            initialPage={options.page ?? "chat"}
            {...(options.settings ? { initialSettings: options.settings } : {})}
            onSaveConnection={async (next) => {
              events.push(`save ${next.address}`);
              return { ok: true };
            }}
            onForget={() => events.push("forget")}
          />
        )}
      </If>
      <Text class="h-5 text-[9px]" testID="calls">{`calls: ${calls()}`}</Text>
    </View>
  ));
  return daemon;
}
