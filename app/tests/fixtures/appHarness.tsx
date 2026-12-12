// Mounts the real Main screen on the in-memory daemon, with the calls the app
// made shown in a line at the bottom so tests can read them.

import { Text, View, mount, signal } from "nsh";
import { createApi } from "../../data/api";
import { createStore } from "../../data/store";
import { type Page, Main } from "../../screens/Main";
import { baseText } from "../../theme/tokens";
import { createFakeDaemon } from "./fakeDaemon";

export function mountApp(options: { page?: Page; setup?: (daemon: ReturnType<typeof createFakeDaemon>) => void } = {}) {
  const daemon = createFakeDaemon();
  options.setup?.(daemon);
  const connection = { address: "http://127.0.0.1:4717", token: "secret" };
  const store = createStore({ api: createApi(connection, daemon.fetchImpl), openSocket: daemon.openSocket });
  const calls = signal("");
  setInterval(() => calls.set(daemon.calls.filter((c) => !c.startsWith("GET")).join(" | ")), 30);
  mount(() => (
    <View class={`flex-1 ${baseText}`}>
      <Main
        store={store}
        connection={connection}
        initialPage={options.page ?? "chat"}
        onSaveConnection={async () => ({ ok: true })}
        onForget={() => calls.set("forget")}
      />
      <Text class="h-5 text-[9px]" testID="calls">{`calls: ${calls()}`}</Text>
    </View>
  ));
  return daemon;
}
