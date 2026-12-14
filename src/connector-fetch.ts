// The fetch every request to a connector goes through: the MCP requests themselves, the OAuth
// discovery, registration and token requests of a sign-in, and a token refresh. A connector's
// server chooses where those go (a redirect, the metadata it advertises), so each address is
// checked with the web tools' guard (web-guard.ts): local and private addresses are refused,
// since the daemon's API and the browser's live view listen there. The one exemption is the
// origin of the connector's own URL, which the person typed: a server on this machine or in
// their network is reachable at that origin and nowhere else.
//
// Redirects are never followed by fetch itself. One that stays on the same origin is followed
// by hand (and checked again); one that leaves it is refused, because the request carries the
// connector's headers or a token, which belong to the origin they were given for.
//
// pi-mcp takes a `fetch` for the transport, and the transport hands it to a refresh after a 401.
// Its sign-in (`startMcpSignIn`, `completeMcpSignIn`) and the refresh of a token about to expire
// use the global fetch and take none. For those, `withConnectorFetch` runs the call in a scope
// in which the global fetch is the guarded one: the global fetch is wrapped once, and the wrapper
// does nothing outside such a scope. Pi itself is not changed. No Pi imports here.

import { AsyncLocalStorage } from "node:async_hooks";
import { BlockedUrlError, checkUrl, type GuardOptions, MAX_REDIRECTS } from "./web-guard.ts";

export type ConnectorFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** A request to a connector went, or was redirected, where it may not go. */
export class ConnectorAddressError extends Error {}

/** The fetch before any wrapping: what the guarded fetch sends with. */
const plainFetch: typeof fetch = globalThis.fetch;
const scope = new AsyncLocalStorage<ConnectorFetch | undefined>();
let installed = false;

function install(): void {
	if (installed) return;
	installed = true;
	const before = globalThis.fetch;
	const wrapper = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const guarded = scope.getStore();
		if (!guarded || input instanceof Request) return before(input, init);
		return guarded(input as string | URL, init);
	}) as typeof fetch;
	globalThis.fetch = Object.assign(wrapper, before);
}

/**
 * The guarded fetch of a connector at `serverUrl`. `guard` is for tests (a resolver). `send`
 * replaces the fetch that goes out (tests).
 */
export function connectorFetch(serverUrl: string, guard: GuardOptions = {}, send: typeof fetch = plainFetch): ConnectorFetch {
	const own = new URL(serverUrl).origin;
	const check = async (url: URL): Promise<void> => {
		if (url.origin === own) return;
		try {
			await checkUrl(url, guard);
		} catch (error) {
			if (error instanceof BlockedUrlError) throw new ConnectorAddressError(`The connector's server points at an address that is not reached: ${error.message}`);
			throw error;
		}
	};
	return async (input, init = {}) => {
		let url = new URL(input);
		const method = (init.method ?? "GET").toUpperCase();
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			await check(url);
			// Outside the scope: the request itself must not come back here.
			const response = await scope.run(undefined, () => send(url, { ...init, redirect: "manual" }));
			const location = response.headers.get("location");
			if (response.status < 300 || response.status >= 400 || !location) return response;
			await response.body?.cancel().catch(() => {});
			let next: URL;
			try {
				next = new URL(location, url);
			} catch {
				throw new ConnectorAddressError("The connector's server redirects to an address that is not a URL.");
			}
			if (next.origin !== url.origin) throw new ConnectorAddressError(`The connector's server redirects to ${next.origin}, another address, which is not followed: put the address it redirects to in the connector's URL.`);
			// 307 and 308 repeat the request as it is. Any other redirect is followed only for a request without a body.
			if (response.status !== 307 && response.status !== 308 && method !== "GET" && method !== "HEAD") {
				throw new ConnectorAddressError(`The connector's server answered a ${method} request with a redirect (HTTP ${response.status}), which is not followed.`);
			}
			url = next;
		}
		throw new ConnectorAddressError(`The connector's server redirects more than ${MAX_REDIRECTS} times.`);
	};
}

/** Runs `fn` with the global fetch guarded for the connector at `serverUrl`: for the parts of pi-mcp that take no fetch. */
export function withConnectorFetch<T>(guarded: ConnectorFetch, fn: () => Promise<T>): Promise<T> {
	install();
	return scope.run(guarded, fn);
}
