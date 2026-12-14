// The connector routes of the HTTP API, under the same origin check and token as the rest, and
// the daemon's own OAuth callback, which a browser reaches without the token (the flow's state
// guards it). Secrets go in through POST and PATCH and never come back out. No Pi imports here.

import type { Env, Hono } from "hono";
import type { ConnectorView, Outcome } from "./connector-service.ts";
import type { ConnectorPreset } from "./connector-presets.ts";
import type { SignInRefusal, SignInStarted } from "./connector-oauth.ts";
import type { GithubStatus } from "./gh-status.ts";

type Refused = { refused: SignInRefusal; reason: string; detail?: string };

export interface ConnectorApiDeps {
	list(): { connectors: ConnectorView[]; presets: readonly ConnectorPreset[] };
	get(name: string): ConnectorView | undefined;
	add(body: unknown): Outcome<ConnectorView>;
	change(name: string, body: unknown): Outcome<ConnectorView> | undefined;
	remove(name: string): boolean;
	reconnect(name: string): Promise<ConnectorView | undefined>;
	startSignIn(name: string): Promise<SignInStarted | { signedIn: true } | Refused>;
	completeSignIn(name: string, url: unknown): Promise<{ connector: ConnectorView } | Refused>;
	cancelSignIn(name: string): boolean;
	signOut(name: string): Promise<ConnectorView | undefined>;
	oauthCallback(query: URLSearchParams): Promise<{ ok: boolean; text: string }>;
	github(): Promise<GithubStatus>;
}

const NOT_JSON = Symbol("not json");
const fail = (error: string, field?: string) => ({ error, ...(field !== undefined ? { field } : {}) });
const UNKNOWN = "there is no such connector";

function refusalStatus(refused: SignInRefusal): 400 | 404 | 409 | 502 {
	if (refused === "unknown_connector") return 404;
	if (refused === "wrong_address" || refused === "wrong_state") return 400;
	if (refused === "provider_refused" || refused === "failed") return 502;
	return 409;
}

export function mountConnectorRoutes<E extends Env>(api: Hono<E>, deps: ConnectorApiDeps): void {
	api.get("/connectors", (c) => c.json(deps.list()));

	api.post("/connectors", async (c) => {
		const body: unknown = await c.req.json().catch(() => NOT_JSON);
		if (body === NOT_JSON) return c.json(fail("send a JSON object with the connector", ""), 400);
		const outcome = deps.add(body);
		return outcome.ok ? c.json({ connector: outcome.value }, 201) : c.json(fail(outcome.error, outcome.field), 400);
	});

	api.get("/connectors/:name", (c) => {
		const connector = deps.get(c.req.param("name"));
		return connector ? c.json({ connector }) : c.json(fail(UNKNOWN), 404);
	});

	api.patch("/connectors/:name", async (c) => {
		const body: unknown = await c.req.json().catch(() => NOT_JSON);
		if (body === NOT_JSON) return c.json(fail("send a JSON object with the fields to change", ""), 400);
		const outcome = deps.change(c.req.param("name"), body);
		if (!outcome) return c.json(fail(UNKNOWN), 404);
		return outcome.ok ? c.json({ connector: outcome.value }) : c.json(fail(outcome.error, outcome.field), 400);
	});

	api.delete("/connectors/:name", (c) => (deps.remove(c.req.param("name")) ? c.json({ removed: true }) : c.json(fail(UNKNOWN), 404)));

	api.post("/connectors/:name/reconnect", async (c) => {
		const connector = await deps.reconnect(c.req.param("name"));
		return connector ? c.json({ connector }) : c.json(fail(UNKNOWN), 404);
	});

	api.post("/connectors/:name/sign-in", async (c) => {
		const outcome = await deps.startSignIn(c.req.param("name"));
		if ("refused" in outcome) return c.json({ ...fail(outcome.reason), code: outcome.refused, ...(outcome.detail ? { detail: outcome.detail } : {}) }, refusalStatus(outcome.refused));
		return c.json(outcome);
	});

	api.post("/connectors/:name/sign-in/complete", async (c) => {
		const body = (await c.req.json().catch(() => undefined)) as { url?: unknown } | undefined;
		if (typeof body?.url !== "string" || !body.url.trim()) return c.json(fail('send {"url": "<the address the browser ended on>"}', "url"), 400);
		const outcome = await deps.completeSignIn(c.req.param("name"), body.url);
		if ("refused" in outcome) return c.json({ ...fail(outcome.reason), code: outcome.refused, ...(outcome.detail ? { detail: outcome.detail } : {}) }, refusalStatus(outcome.refused));
		return c.json(outcome);
	});

	api.delete("/connectors/:name/sign-in", (c) => c.json({ cancelled: deps.cancelSignIn(c.req.param("name")) }));

	api.post("/connectors/:name/sign-out", async (c) => {
		const connector = await deps.signOut(c.req.param("name"));
		return connector ? c.json({ connector }) : c.json(fail(UNKNOWN), 404);
	});

	api.get("/github", async (c) => c.json(await deps.github()));
}

/** The daemon's own OAuth callback. Mounted outside the token check: the browser that lands here has no token. */
export function mountOAuthCallback<E extends Env>(app: Hono<E>, deps: Pick<ConnectorApiDeps, "oauthCallback">): void {
	app.get("/oauth/callback", async (c) => {
		const outcome = await deps.oauthCallback(new URL(c.req.url).searchParams);
		return c.text(outcome.text, outcome.ok ? 200 : 400, { "cache-control": "no-store", "referrer-policy": "no-referrer" });
	});
}
