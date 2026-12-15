// cutiepi: one assistant, one conversation that never ends, plus its activity
// and its memory. This is the app's entry; the component gallery is
// Gallery.tsx.

import { View, mount, platform, signal } from "nsh";
import { type Connection, ApiError, createApi, normalizeAddress } from "./data/api";
import { type PrefsStore, loadPrefs } from "./data/prefs";
import { defaultAddress, forgetConnection, loadConnection, saveConnection } from "./data/settings";
import { type Store, createStore } from "./data/store";
import { httpFetch, socketOpener } from "./data/transport";
import { webRecorder, webRecorderAvailable, webRecorderBlocked } from "./data/webRecorder";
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
  // Over plain http from another machine the browser hides the microphone; the composer then says why.
  const insecure = platform.os === "web" && webRecorderBlocked();
  return createStore({
    api: createApi(connection, httpFetch),
    openSocket: socketOpener(connection),
    ...(recorder ? { recorder } : {}),
    ...(insecure ? { recorderMissing: "insecure" as const } : {}),
  });
}

function App() {
  const active = signal<{ connection: Connection; store: Store } | null | undefined>(undefined);
  // A new connection replaces the whole subtree, including the store-scoped composer.
  const sessions = () => {
    const current = active();
    return current ? [current] : [];
  };
  const prefs = signal<PrefsStore | null>(null);
  // The language and the appearance apply before anything is shown.
  void Promise.all([loadPrefs(), loadConnection()]).then(([loaded, saved]) => {
    prefs.set(loaded);
    active.set(saved ? { connection: saved, store: makeStore(saved) } : null);
  });

  const use = async (next: Connection): Promise<ConnectResult> => {
    const result = await check(next);
    if (!result.ok) return result;
    await saveConnection(next);
    const current = active();
    if (current && normalizeAddress(current.connection.address) === normalizeAddress(next.address) && current.connection.token === next.token) {
      // Verifying unchanged credentials should not replace the open conversation and its draft.
      if (current.store.connection() === "unauthorized") {
        current.store.stop();
        current.store.start();
      }
      return result;
    }
    current?.store.stop();
    active.set({ connection: next, store: makeStore(next) });
    return result;
  };

  const forget = async () => {
    active()?.store.stop();
    active.set(null);
    await forgetConnection();
  };

  return (
    <View class={`flex-1 bg-canvas ${baseText}`}>
      <If when={active() !== undefined && prefs()}>
        <If
          when={active()}
          else={
            <View class="flex-1 items-center justify-center bg-canvas px-4">
              <ConnectForm initialAddress={defaultAddress()} onConnect={use} />
            </View>
          }
        >
          <Each of={sessions()}>
            {(current) => (
              <Main
                store={current().store}
                prefs={prefs() as PrefsStore}
                connection={current().connection}
                onSaveConnection={use}
                onForget={() => void forget()}
              />
            )}
          </Each>
        </If>
      </If>
    </View>
  );
}

mount(App);
