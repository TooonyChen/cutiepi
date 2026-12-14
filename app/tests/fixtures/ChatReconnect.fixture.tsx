// Real chat and store, with an HTTP response lost between two socket connections.
import { Text, View, mount, signal } from "nsh";
import { Button } from "../../components/Button";
import { createApi } from "../../data/api";
import { createStore } from "../../data/store";
import { ChatPage } from "../../screens/ChatPage";
import { baseText } from "../../theme/tokens";
import { createFakeDaemon } from "./fakeDaemon";

const daemon = createFakeDaemon();
let finishPost: (() => void) | undefined;
let reconnect: (() => void) | undefined;
let drop: (() => void) | undefined;
let suppressSocketWrite = false;
const attempts = signal(0);
const store = createStore({
  api: createApi({ address: "http://127.0.0.1:4717", token: "secret" }, async (url, request) => {
    if (new URL(url).pathname.endsWith("/messages") && request.method === "POST") {
      attempts.set(attempts() + 1);
      await new Promise<void>((resolve) => (finishPost = resolve));
      throw new Error("connection reset");
    }
    return daemon.fetchImpl(url, request);
  }),
  openSocket(handlers) {
    const socket = daemon.openSocket(handlers);
    drop = () => {
      socket.close();
      handlers.onClose();
    };
    return {
      ...socket,
      send(text) {
        if (suppressSocketWrite) {
          suppressSocketWrite = false;
          return;
        }
        socket.send(text);
      },
    };
  },
  scheduler: {
    setTimeout(fn) {
      reconnect = fn;
      return fn;
    },
    clearTimeout(timer) {
      if (timer === reconnect) reconnect = undefined;
    },
    now: () => Date.now(),
  },
});
store.start();
mount(() => (
  <View class={`flex-1 bg-canvas ${baseText}`}>
    <View class="flex-col">
      <View class="flex-row items-center">
        <Button size="xs" label="Disconnect fixture" onPress={() => drop?.()} />
        <Button size="xs" label="Reconnect fixture" onPress={() => reconnect?.()} />
        <Button size="xs" label="Lose HTTP response" onPress={() => finishPost?.()} />
      </View>
      <Button size="xs" label="Lose next socket write" onPress={() => { suppressSocketWrite = true; }} />
      <Text>{`Connection: ${store.connection()}; POSTs: ${attempts()}; error: ${store.lastError() ?? "none"}`}</Text>
    </View>
    <ChatPage store={store} />
  </View>
));
