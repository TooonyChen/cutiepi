// OAuth sign-in for remote connectors, driven through the API, for a browser that may not be on
// the daemon's machine. It is pi-mcp's sign-in in two halves (`startMcpSignIn`,
// `completeMcpSignIn`), which Pi's own `/mcp login` runs too:
//
// - Start: the daemon prepares the request (PKCE, a fresh state, a client registered with the
//   provider or the one configured) and answers with the authorization URL for the app to open.
// - Completion A: the provider redirects the browser to the callback and the daemon completes the
//   exchange. The callback is a loopback server on the daemon's machine (`http://127.0.0.1:<port>
//   /callback`, Pi's), which a browser on that machine reaches, or, when CUTIEPI_OAUTH_REDIRECT_URL
//   is set, the daemon's own `/oauth/callback` at that address.
// - Completion B: the browser lands on a loopback address that does not load (it is on another
//   machine). The person copies that address from the address bar and the app sends it here. It is
//   untrusted text: only a URL with the expected origin and path and the flow's state is taken, and
//   it is never fetched; only its code is used, in the exchange with the token endpoint.
//
// One flow per connector at a time: a new start cancels the one before. A flow ends after
// SIGN_IN_TIMEOUT_MS. Tokens go to the connectors' token store and nowhere else; nothing here
// logs or returns a code, a token or a client secret.

import { completeMcpSignIn, listenForLoopbackSignIn, type McpOAuthServerStore, type McpSignInRedirect, McpSignInCancelledError, type OAuthCallbackServer, responseFromRedirectUrl, startMcpSignIn, waitForLoopbackSignIn } from "@earendil-works/pi-mcp/oauth";
import type { ConnectorAuthStore } from "./connector-auth.ts";
import { CLIENT_NAME, oauthSettings } from "./connector-client.ts";
import { connectorFetch, withConnectorFetch } from "./connector-fetch.ts";
import { type StoredConnector, usesOAuth } from "./connectors.ts";

export const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
const PASTED_MAX_CHARS = 4096;

/** Why a sign-in could not start or complete. One value per cause; clients may rely on them. */
export type SignInRefusal =
	| "unknown_connector"
	| "no_oauth"
	| "no_flow"
	| "wrong_address"
	| "wrong_state"
	| "provider_refused"
	| "failed";

export const SIGN_IN_REASONS: Record<SignInRefusal, string> = {
	unknown_connector: "There is no such connector.",
	no_oauth: "This connector does not sign in with OAuth: it is local, or it sends its own Authorization header.",
	no_flow: "No sign-in is in progress for this connector, or it has ended. Start the sign-in again.",
	wrong_address: "That is not the address the sign-in returns to. Copy the whole address from the browser's address bar after approving, the one that failed to load.",
	wrong_state: "That address belongs to a different sign-in. Start the sign-in again and paste the address it ends on.",
	provider_refused: "The provider did not approve the sign-in.",
	failed: "The sign-in could not be completed.",
};

export interface SignInStarted {
	authorizationUrl: string;
	/** Where the browser is sent after approving: the address a person pastes starts with it. */
	redirectUrl: string;
	expiresAt: string;
}

interface Flow {
	connector: StoredConnector;
	serverUrl: string;
	redirectUrl: string;
	authorization: McpSignInRedirect;
	expiresAt: Date;
	abort: AbortController;
	timer: ReturnType<typeof setTimeout>;
	callback?: OAuthCallbackServer;
	finishing: boolean;
}

export interface SignInDeps {
	auth: ConnectorAuthStore;
	connector: (name: string) => StoredConnector | undefined;
	/** The daemon's own callback (CUTIEPI_OAUTH_REDIRECT_URL). Absent: a loopback server per flow. */
	redirectUrl?: string;
	/** A sign-in completed: check the connector again and tell running sessions. */
	signedIn: (name: string) => void;
	/** A flow started or ended. */
	changed: (name: string) => void;
	redact: (text: string) => string;
	log: (line: string) => void;
	timeoutMs?: number;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class ConnectorSignIn {
	private readonly flows = new Map<string, Flow>();
	/** Starts that have not become a flow yet, by connector: a newer start, or a cancel, ends one. */
	private readonly starting = new Map<string, { abort: AbortController; done: Promise<void> }>();

	constructor(private readonly deps: SignInDeps) {}

	private options(flow: Pick<Flow, "connector" | "serverUrl" | "redirectUrl">, signal?: AbortSignal) {
		return {
			serverUrl: flow.serverUrl,
			store: this.deps.auth.forServer(flow.connector.name, flow.serverUrl) as unknown as McpOAuthServerStore,
			settings: oauthSettings(flow.connector),
			redirectUrl: flow.redirectUrl,
			clientName: CLIENT_NAME,
			...(signal ? { signal } : {}),
		};
	}

	/** The sign-in in progress for a connector, as a client sees it. */
	pending(name: string): { redirectUrl: string; expiresAt: string } | undefined {
		const flow = this.flows.get(name);
		return flow ? { redirectUrl: flow.authorization.redirectUrl, expiresAt: flow.expiresAt.toISOString() } : undefined;
	}

	/** Ends a connector's flow, if any, without completing it. */
	cancel(name: string): boolean {
		const starting = this.starting.get(name);
		starting?.abort.abort();
		const flow = this.flows.get(name);
		if (!flow) return starting !== undefined;
		this.end(flow);
		return true;
	}

	private end(flow: Flow): void {
		if (this.flows.get(flow.connector.name) === flow) this.flows.delete(flow.connector.name);
		clearTimeout(flow.timer);
		flow.abort.abort();
		void flow.callback?.close().catch(() => undefined);
		this.deps.changed(flow.connector.name);
	}

	async start(name: string): Promise<SignInStarted | { signedIn: true } | { refused: SignInRefusal; detail?: string }> {
		const connector = this.deps.connector(name);
		if (!connector) return { refused: "unknown_connector" };
		if (connector.kind !== "remote" || !usesOAuth(connector) || !connector.url) return { refused: "no_oauth" };
		// One start at a time per connector: a start that is still preparing is told to stop and waited
		// for, so that it can neither become the flow after this one nor keep its callback server.
		const before = this.starting.get(name);
		this.cancel(name);
		const serverUrl = connector.url;
		const abort = new AbortController();
		let finished = () => {};
		const entry = { abort, done: new Promise<void>((resolve) => (finished = resolve)) };
		this.starting.set(name, entry);
		await before?.done;
		let callback: OAuthCallbackServer | undefined;
		let redirectUrl = this.deps.redirectUrl;
		const replaced = () => {
			if (abort.signal.aborted) throw new Error("A newer sign-in to this connector replaced this one.");
		};
		try {
			replaced();
			if (!redirectUrl) {
				const loopback = await listenForLoopbackSignIn({ serverUrl, store: this.deps.auth.forServer(name, serverUrl) as unknown as McpOAuthServerStore, settings: oauthSettings(connector) });
				callback = loopback.callback;
				redirectUrl = loopback.redirectUrl;
			}
			// Discovery, registration and a refresh go where the server says: each address is checked (connector-fetch.ts).
			const signInOptions = this.options({ connector, serverUrl, redirectUrl }, abort.signal);
			const started = await withConnectorFetch(connectorFetch(serverUrl), () => startMcpSignIn(signInOptions));
			replaced();
			if (started.kind === "authorized") {
				await callback?.close().catch(() => undefined);
				this.deps.log(`connectors: ${name} signed in again with its stored refresh token`);
				this.deps.signedIn(name);
				return { signedIn: true };
			}
			const timeoutMs = this.deps.timeoutMs ?? SIGN_IN_TIMEOUT_MS;
			const flow: Flow = {
				connector,
				serverUrl,
				redirectUrl,
				authorization: started,
				expiresAt: new Date(Date.now() + timeoutMs),
				abort,
				timer: setTimeout(() => {
					this.deps.log(`connectors: the sign-in to ${name} ended without an answer`);
					this.end(flow);
				}, timeoutMs),
				...(callback ? { callback } : {}),
				finishing: false,
			};
			flow.timer.unref?.();
			this.flows.set(name, flow);
			if (callback) {
				// Completion A: the browser on this machine reaches the loopback server.
				waitForLoopbackSignIn({ callback, authorization: started, signal: abort.signal }).then(
					(response) => void this.finish(flow, response),
					(error: unknown) => {
						if (!(error instanceof McpSignInCancelledError) && !abort.signal.aborted) this.deps.log(`connectors: the sign-in callback of ${name} failed: ${this.deps.redact(errorText(error))}`);
					},
				);
			}
			this.deps.changed(name);
			return { authorizationUrl: started.authorizationUrl, redirectUrl: started.redirectUrl, expiresAt: flow.expiresAt.toISOString() };
		} catch (error) {
			abort.abort();
			await callback?.close().catch(() => undefined);
			const detail = this.deps.redact(errorText(error)).slice(0, 300);
			this.deps.log(`connectors: the sign-in to ${name} could not start: ${detail}`);
			return { refused: "failed", detail };
		} finally {
			if (this.starting.get(name) === entry) this.starting.delete(name);
			finished();
		}
	}

	/** Completion B: the address the browser ended on, pasted by the person. */
	async complete(name: string, pasted: unknown): Promise<{ signedIn: true } | { refused: SignInRefusal; detail?: string }> {
		if (!this.deps.connector(name)) return { refused: "unknown_connector" };
		const flow = this.flows.get(name);
		if (!flow || flow.finishing) return { refused: "no_flow" };
		if (typeof pasted !== "string" || pasted.length > PASTED_MAX_CHARS) return { refused: "wrong_address" };
		let url: URL;
		try {
			url = new URL(pasted.trim());
		} catch {
			return { refused: "wrong_address" };
		}
		const expected = new URL(flow.authorization.redirectUrl);
		if (url.origin !== expected.origin || url.pathname !== expected.pathname) return { refused: "wrong_address" };
		if (url.searchParams.get("state") !== flow.authorization.state) return { refused: "wrong_state" };
		const providerError = url.searchParams.get("error");
		if (providerError) {
			this.end(flow);
			return { refused: "provider_refused", detail: providerError.replace(/[^\w.-]/g, "").slice(0, 64) };
		}
		let response;
		try {
			response = responseFromRedirectUrl(url.href, flow.authorization);
		} catch {
			return { refused: "wrong_address" };
		}
		return this.finish(flow, response);
	}

	/** Completion A through the daemon's own callback route. Answers a line for the browser. */
	async callback(query: URLSearchParams): Promise<{ ok: boolean; text: string }> {
		const state = query.get("state");
		const flow = [...this.flows.values()].find((candidate) => candidate.authorization.state === state && !candidate.callback);
		if (!flow || !state) return { ok: false, text: "This sign-in is not in progress any more. Start it again in the app." };
		const outcome = await this.complete(flow.connector.name, (() => {
			const url = new URL(flow.authorization.redirectUrl);
			url.search = query.toString();
			return url.href;
		})());
		return "signedIn" in outcome
			? { ok: true, text: `Signed in to ${flow.connector.title}. You can close this page.` }
			: { ok: false, text: `${SIGN_IN_REASONS[outcome.refused]}${outcome.detail ? ` (${outcome.detail})` : ""}` };
	}

	private async finish(flow: Flow, response: { code: string; state: string; iss?: string }): Promise<{ signedIn: true } | { refused: SignInRefusal; detail?: string }> {
		if (flow.finishing || this.flows.get(flow.connector.name) !== flow) return { refused: "no_flow" };
		flow.finishing = true;
		const name = flow.connector.name;
		try {
			await withConnectorFetch(connectorFetch(flow.serverUrl), () => completeMcpSignIn({ ...this.options(flow), authorization: flow.authorization, response }));
			this.deps.log(`connectors: ${name} signed in`);
			this.end(flow);
			this.deps.signedIn(name);
			return { signedIn: true };
		} catch (error) {
			const detail = this.deps.redact(errorText(error)).slice(0, 300);
			this.deps.log(`connectors: the sign-in to ${name} failed: ${detail}`);
			this.end(flow);
			return { refused: "failed", detail };
		}
	}

	stop(): void {
		for (const flow of [...this.flows.values()]) this.end(flow);
	}
}
