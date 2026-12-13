// cutiepi: one assistant, one conversation that never ends, plus its activity
// and its memory. This is the app's entry; the component gallery is
// Gallery.tsx.

import { View, mount, platform, signal } from "nsh";
import { type Connection, ApiError, createApi } from "./data/api";
import { type PrefsStore, loadPrefs } from "./data/prefs";
import { defaultAddress, forgetConnection, loadConnection, saveConnection } from "./data/settings";
import { type Store, createStore } from "./data/store";
import { httpFetch, socketOpener } from "./data/transport";
import { webRecorder, webRecorderAvailable } from "./data/webRecorder";
import { type ConnectResult, ConnectForm } from "./screens/ConnectForm";
import { Main } from "./screens/Main";
import { s } from "./strings";
import { baseText } from "./theme/tokens";

/** Checks an address and token against the daemon before keeping them. */
export async function check(connection: Connection): Promise<ConnectResult> {
  try {
    await createApi(connection, httpFetch).status();
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { ok: false, message: s.tokenRejected };
    return { ok: false, message: s.connectFailed(error instanceof Error ? error.message : String(error)) };
  }
}

function makeStore(connection: Connection): Store {
  // The microphone only on the web, where the browser's capture is reachable (data/webRecorder.ts).
  const recorder = platform.os === "web" && webRecorderAvailable() ? webRecorder : undefined;
  return createStore({ api: createApi(connection, httpFetch), openSocket: socketOpener(connection), ...(recorder ? { recorder } : {}) });
}

function App() {
  const connection = signal<Connection | null | undefined>(undefined);
  const store = signal<Store | null>(null);
  const prefs = signal<PrefsStore | null>(null);
  // The language and the appearance apply before anything is shown.
  void Promise.all([loadPrefs(), loadConnection()]).then(([loaded, saved]) => {
    prefs.set(loaded);
    connection.set(saved);
    if (saved) store.set(makeStore(saved));
  });

  const use = async (next: Connection): Promise<ConnectResult> => {
    const result = await check(next);
    if (!result.ok) return result;
    await saveConnection(next);
    store()?.stop();
    connection.set(next);
    store.set(makeStore(next));
    return result;
  };

  const forget = async () => {
    store()?.stop();
    store.set(null);
    await forgetConnection();
    connection.set(null);
  };

  return (
    <View class={`flex-1 bg-canvas ${baseText}`}>
      <If when={connection() !== undefined && prefs()}>
        <If
          when={store()}
          else={
            <View class="flex-1 items-center justify-center bg-canvas px-4">
              <ConnectForm initialAddress={defaultAddress()} onConnect={use} />
            </View>
          }
        >
          {(current) => (
            <Main
              store={current()}
              prefs={prefs() as PrefsStore}
              connection={connection() ?? { address: "", token: "" }}
              onSaveConnection={use}
              onForget={() => void forget()}
            />
          )}
        </If>
      </If>
    </View>
  );
}

mount(App);
