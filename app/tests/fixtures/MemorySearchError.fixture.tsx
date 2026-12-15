// Real MemoryPage and store, with one failed read to the fake daemon.
import { View, mount } from "nsh";
import { createApi } from "../../data/api";
import { createStore } from "../../data/store";
import { MemoryPage } from "../../screens/MemoryPage";
import { baseText } from "../../theme/tokens";
import { createFakeDaemon } from "./fakeDaemon";

const daemon = createFakeDaemon();
let passportReads = 0;
const store = createStore({
  api: createApi({ address: "http://127.0.0.1:4717", token: "secret" }, async (url, request) => {
    const target = new URL(url);
    if (target.pathname.endsWith("/memory/search") && target.searchParams.get("q") === "passport" && ++passportReads === 1) {
      return { status: 503, text: async () => JSON.stringify({ error: "fixture-private-provider-diagnostic" }) };
    }
    return daemon.fetchImpl(url, request);
  }),
  openSocket: daemon.openSocket,
});
mount(() => (
  <View class={`flex-1 bg-canvas ${baseText}`}>
    <MemoryPage store={store} />
  </View>
));
