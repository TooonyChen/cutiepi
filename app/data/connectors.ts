// The connectors on the daemon (docs/api.md "Connectors") and the GitHub CLI's state ("GitHub"),
// as signals: the list with its presets, fetched when the socket is ready and again on every
// `connectors` event; adding, changing, reconnecting and deleting one; the OAuth sign-in in its
// two halves (start, then the address the browser ended on, pasted) and signing out. Secret
// values (header and variable values, a client secret) are only ever sent: the daemon returns
// their names, and nothing here keeps them. A daemon from before connectors answers 404, and the
// settings show no section. No UI here.

import { signal } from "nsh";
import { type Api, ApiError } from "./api";
import type { ConnectorBody, ConnectorPreset, ConnectorView, GithubStatus, SignInStart } from "./types";

/** A refused request: the daemon's `code`, the field it names (a dotted path), its English text and `detail`. */
export type ConnectorRefusal = { ok: false; status: number; code?: string; field?: string; reason: string; detail?: string };
export type ConnectorResult = { ok: true; connector: ConnectorView } | ConnectorRefusal;

export type Connectors = ReturnType<typeof createConnectors>;

export function createConnectors(api: Api, fail: (error: unknown) => void) {
  const list = signal<ConnectorView[] | null>(null);
  const presets = signal<ConnectorPreset[]>([]);
  /** null until the daemon answered; false when it has no connector routes (404). */
  const available = signal<boolean | null>(null);
  const github = signal<GithubStatus | null>(null);
  /** null until asked; false when the daemon has no GitHub route. */
  const githubAvailable = signal<boolean | null>(null);
  let seq = 0;

  function refusal(error: unknown): ConnectorRefusal {
    if (error instanceof ApiError && error.status !== 401 && error.status !== 0) {
      return {
        ok: false,
        status: error.status,
        reason: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.field ? { field: error.field } : {}),
        ...(error.detail ? { detail: error.detail } : {}),
      };
    }
    fail(error);
    return { ok: false, status: error instanceof ApiError ? error.status : 0, reason: error instanceof Error ? error.message : String(error) };
  }

  /** Puts one connector the daemon answered with into the list (a newer list replaces it anyway). */
  function upsert(connector: ConnectorView) {
    const current = list() ?? [];
    const i = current.findIndex((c) => c.name === connector.name);
    list.set(i >= 0 ? [...current.slice(0, i), connector, ...current.slice(i + 1)] : [...current, connector]);
  }

  async function refresh() {
    const mine = ++seq;
    try {
      const next = await api.connectors();
      if (mine !== seq) return;
      available.set(true);
      list.set(next.connectors ?? []);
      presets.set(next.presets ?? []);
    } catch (error) {
      if (mine !== seq) return;
      if (error instanceof ApiError && error.status === 404) {
        available.set(false);
        list.set(null);
        return;
      }
      fail(error);
    }
  }

  async function refreshGithub() {
    try {
      github.set(await api.github());
      githubAvailable.set(true);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) githubAvailable.set(false);
      else fail(error);
    }
  }

  const withConnector = async (run: () => Promise<{ connector: ConnectorView }>): Promise<ConnectorResult> => {
    try {
      const { connector } = await run();
      upsert(connector);
      return { ok: true, connector };
    } catch (error) {
      return refusal(error);
    }
  };

  return {
    list,
    presets,
    available,
    github,
    githubAvailable,
    refresh,
    refreshGithub,
    add: (body: ConnectorBody) => withConnector(() => api.addConnector(body)),
    change: (name: string, body: ConnectorBody) => withConnector(() => api.changeConnector(name, body)),
    reconnect: (name: string) => withConnector(() => api.reconnectConnector(name)),
    signOut: (name: string) => withConnector(() => api.signOut(name)),
    /** The pasted address of the page the browser ended on; the daemon checks it and never follows it. */
    completeSignIn: (name: string, url: string) => withConnector(() => api.completeSignIn(name, url)),
    async remove(name: string): Promise<{ ok: true } | ConnectorRefusal> {
      try {
        await api.deleteConnector(name);
        list.set((list() ?? []).filter((c) => c.name !== name));
        return { ok: true };
      } catch (error) {
        return refusal(error);
      }
    },
    async startSignIn(name: string): Promise<{ ok: true; start: SignInStart } | ConnectorRefusal> {
      try {
        return { ok: true, start: await api.startSignIn(name) };
      } catch (error) {
        return refusal(error);
      }
    },
    async cancelSignIn(name: string): Promise<void> {
      try {
        await api.cancelSignIn(name);
      } catch (error) {
        refusal(error);
      }
    },
  };
}
