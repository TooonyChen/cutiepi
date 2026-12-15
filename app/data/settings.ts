// Connection settings on the device: the daemon's address and token, kept
// with NSH's Storage. The token is never logged or shown.

import { Storage, platform } from "nsh";
import { type Connection, normalizeAddress } from "./api";

const KEY = "cutiepi.connection";

export async function loadConnection(): Promise<Connection | null> {
  try {
    const raw = await Storage.getItem(KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Connection>;
    if (typeof value.address !== "string" || typeof value.token !== "string" || !value.token) return null;
    return { address: value.address, token: value.token };
  } catch {
    return null;
  }
}

export async function saveConnection(connection: Connection): Promise<void> {
  await Storage.setItem(KEY, JSON.stringify({ address: normalizeAddress(connection.address), token: connection.token.trim() }));
}

export async function forgetConnection(): Promise<void> {
  await Storage.removeItem(KEY);
}

export type ConnectionCheckResult = { ok: true } | { ok: false; message: string };
export type ConnectResult = ConnectionCheckResult | { ok: false; cancelled: true };

/** A confirmed disconnect wins over validation or credential writes already underway. */
export function createConnectionActions(options: {
  check: (connection: Connection) => Promise<ConnectionCheckResult>;
  activate: (connection: Connection) => void;
  deactivate: () => void;
  save?: typeof saveConnection;
  remove?: typeof forgetConnection;
}) {
  const save = options.save ?? saveConnection;
  const remove = options.remove ?? forgetConnection;
  const superseded = { ok: false, cancelled: true } as const;
  let disconnectVersion = 0;
  let storageWrites = Promise.resolve();
  function persist(write: () => Promise<void>) {
    const pending = storageWrites.then(write);
    // Keep processing after a rejected write, including a queued disconnect.
    storageWrites = pending.catch(() => {});
    return pending;
  }
  return {
    async use(connection: Connection): Promise<ConnectResult> {
      const version = disconnectVersion;
      const result = await options.check(connection);
      if (version !== disconnectVersion) return superseded;
      if (!result.ok) return result;
      try {
        await persist(async () => {
          if (version === disconnectVersion) await save(connection);
        });
      } catch (error) {
        if (version === disconnectVersion) throw error;
      }
      if (version !== disconnectVersion) return superseded;
      options.activate(connection);
      return result;
    },
    async forget(): Promise<void> {
      disconnectVersion++;
      options.deactivate();
      await persist(remove);
    },
  };
}

/** On the web the app is usually served by the daemon itself: its own origin is the address. */
export function defaultAddress(): string {
  if (platform.os !== "web") return "";
  // The app runs in a frame of the page; the page's own address is its base URI.
  const g = globalThis as { document?: { baseURI?: string }; location?: { href?: string } };
  for (const candidate of [g.document?.baseURI, g.location?.href]) {
    if (!candidate || !/^https?:/i.test(candidate)) continue;
    try {
      return new URL(candidate).origin;
    } catch {
      // Not a URL; try the next.
    }
  }
  return "";
}
