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
