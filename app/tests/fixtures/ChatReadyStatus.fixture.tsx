// The real main header reconciling a ready snapshot while chat history is unchanged.
import { Text, View, mount, signal } from "nsh";
import { Button } from "../../components/Button";
import { createApi } from "../../data/api";
import { createPrefs } from "../../data/prefs";
import { createStore } from "../../data/store";
import type { ServerEvent } from "../../data/types";
import { Main } from "../../screens/Main";
import { baseText } from "../../theme/tokens";
import { createFakeDaemon } from "./fakeDaemon";

const daemon = createFakeDaemon();
daemon.history.push({ id: daemon.history.length + 1, at: new Date().toISOString(), role: "user", text: "Previously accepted message, still in the history." });
daemon.tasks.splice(0);
const connection = { address: "http://127.0.0.1:4717", token: "fixture-session" };
const prefs = createPrefs();
const writes = signal(0);
let busy = true;
let disconnect: (() => void) | undefined;
let reconnect: (() => void) | undefined;

const store = createStore({
  api: createApi(connection, async (url, request) => {
    if (request.method === "POST") writes.set(writes() + 1);
    return daemon.fetchImpl(url, { ...request, headers: { ...request.headers, authorization: "Bearer secret" } });
  }),
  openSocket(handlers) {
    const socket = daemon.openSocket({
      onClose: handlers.onClose,
      onMessage(text) {
        const event = JSON.parse(text) as ServerEvent;
        handlers.onMessage(event.type === "ready" ? JSON.stringify({ ...event, busy }) : text);
        if (event.type !== "ready" || !busy) return;
        // A queued earlier answer may be offered right after the busy snapshot.
        const older = daemon.history.find((message) => message.role === "assistant");
        if (older) handlers.onMessage(JSON.stringify({ ...older, type: "assistant_message" }));
      },
    });
    disconnect = () => {
      socket.close();
      handlers.onClose();
    };
    return { ...socket, send(text) { writes.set(writes() + 1); socket.send(text); } };
  },
  scheduler: {
    setTimeout(fn) { reconnect = fn; return fn; },
    clearTimeout(handle) { if (handle === reconnect) reconnect = undefined; },
    now: () => Date.now(),
  },
});

function reconnectWith(snapshot: boolean) {
  busy = snapshot;
  disconnect?.();
  reconnect?.();
}

mount(() => (
  <View class={`flex-1 bg-canvas ${baseText}`}>
    <View class="flex-row items-center">
      <Button size="xs" label="Reconnect to idle daemon" onPress={() => reconnectWith(false)} />
      <Button size="xs" label="Reconnect to busy daemon" onPress={() => reconnectWith(true)} />
      <Text>{`Fixture sends: ${writes()}`}</Text>
    </View>
    <Main store={store} prefs={prefs} connection={connection} onSaveConnection={async () => ({ ok: true })} onForget={() => {}} />
  </View>
));
