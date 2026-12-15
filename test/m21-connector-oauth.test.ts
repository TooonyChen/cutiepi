// M21: OAuth sign-in of a remote connector through the API, for a browser that may be on
// another machine: the daemon answers with the authorization URL; the provider's redirect
// completes the exchange on a loopback callback (A), or the person pastes the address the
// browser ended on (B), which is checked against the flow and never followed. One flow per
// connector, time-limited. Tokens never leave the token store, except to the server.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectorAuthStore } from "../src/connector-auth.ts";
import { ConnectorSignIn } from "../src/connector-oauth.ts";
import type { StoredConnector } from "../src/connectors.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { conversationOf, type FakeLlm, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { type FakeMcp, MAIL_TOOLS, startFakeMcp } from "./support/fake-mcp.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

let llm: FakeLlm;
let mcp: FakeMcp;
let dataDir: string;
let daemon: Daemon | undefined;
let logLines: string[];

beforeEach(() => {
	llm = startFakeLlm();
	mcp = startFakeMcp({ oauth: true });
	dataDir = mkdtempSync(join(tmpdir(), "cutiepi-oauth-"));
	daemon = undefined;
	logLines = [];
});

afterEach(async () => {
	await daemon?.stop();
	await mcp.stop();
	await llm.stop();
	rmSync(dataDir, { recursive: true, force: true });
});

const running = () => daemon as Daemon;
async function start(extra: Record<string, unknown> = {}) {
	daemon = await startDaemon({ ...testConfig(dataDir, llm), ...extra }, (line) => logLines.push(line));
	return daemon;
}

async function api(method: string, path: string, body?: unknown) {
	const response = await fetch(`http://127.0.0.1:${running().port}/api/v1${path}`, {
		method,
		headers: { authorization: `Bearer ${channelToken(dataDir)}`, "content-type": "application/json" },
		...(body !== undefined ? { body: JSON.stringify(body) } : {}),
	});
	const text = await response.text();
	return { status: response.status, text, json: (text ? JSON.parse(text) : {}) as Record<string, any> };
}

async function settled(name = "mail", want?: string) {
	const deadline = Date.now() + 10_000;
	let view: Record<string, any> = {};
	while (Date.now() < deadline) {
		view = (await api("GET", `/connectors/${name}`)).json.connector;
		if (want ? view?.state === want : view?.state !== "connecting") return view;
		await Bun.sleep(30);
	}
	throw new Error(`connector ${name} stayed ${view?.state}`);
}

async function addMail() {
	expect((await api("POST", "/connectors", { name: "mail", kind: "remote", url: mcp.url })).status).toBe(201);
	return settled();
}

test("before a sign-in the connector needs one; the paste path checks the address and the state, completes once, and no answer, event or log line holds a token or a code", async () => {
	await start();
	const client = await connect(running().port, channelToken(dataDir));
	const before = await addMail();
	expect(before).toMatchObject({ state: "needs_sign_in", usesOAuth: true, signedIn: false });

	const started = await api("POST", "/connectors/mail/sign-in");
	expect(started.status).toBe(200);
	const { authorizationUrl, redirectUrl, expiresAt } = started.json as { authorizationUrl: string; redirectUrl: string; expiresAt: string };
	expect(authorizationUrl.startsWith(`${mcp.origin}/authorize?`)).toBe(true);
	expect(redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
	expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());
	expect((await api("GET", "/connectors/mail")).json.connector.signIn).toEqual({ redirectUrl, expiresAt });

	// The browser was on another machine: it ended on a loopback address that did not load.
	const landed = await mcp.oauth.approve(authorizationUrl);
	const code = new URL(landed).searchParams.get("code") as string;
	const elsewhere = landed.replace("127.0.0.1", "evil.example");
	expect((await api("POST", "/connectors/mail/sign-in/complete", { url: elsewhere })).json).toMatchObject({ code: "wrong_address" });
	expect((await api("POST", "/connectors/mail/sign-in/complete", { url: landed.replace("/callback", "/other") })).json).toMatchObject({ code: "wrong_address" });
	const forged = new URL(landed);
	forged.searchParams.set("state", "0".repeat(64));
	const wrongState = await api("POST", "/connectors/mail/sign-in/complete", { url: forged.href });
	expect(wrongState.status).toBe(400);
	expect(wrongState.json.code).toBe("wrong_state");
	expect((await api("POST", "/connectors/mail/sign-in/complete", { url: "not a url" })).json).toMatchObject({ code: "wrong_address" });
	// Nothing was exchanged for the wrong ones.
	expect(mcp.oauth.tokenRequests).toEqual([]);

	const done = await api("POST", "/connectors/mail/sign-in/complete", { url: `  ${landed}  ` });
	expect(done.status).toBe(200);
	expect(done.json.connector).toMatchObject({ state: "connected", signedIn: true, toolCount: 2 });
	expect(done.json.connector.signIn).toBeUndefined();
	expect((await api("POST", "/connectors/mail/sign-in/complete", { url: landed })).json).toMatchObject({ code: "no_flow" });

	const authFile = join(dataDir, "connectors-auth.json");
	expect(statSync(authFile).mode & 0o777).toBe(0o600);
	const token = mcp.oauth.accessTokens.at(-1) as string;
	expect(readFileSync(authFile, "utf8")).toContain(token);
	const shown = [(await api("GET", "/connectors")).text, done.text, started.text, JSON.stringify(client.received), logLines.join("\n")].join("\n");
	for (const secret of [token, code, String(mcp.oauth.tokenRequests[0]?.refresh_token ?? "rt-")]) expect(shown).not.toContain(secret);
	client.close();
});

test("completion A: a browser on the daemon's machine reaches the loopback callback and the sign-in completes by itself; a task then uses the token, and sign-out forgets it", async () => {
	await start();
	await addMail();
	const started = await api("POST", "/connectors/mail/sign-in");
	const landed = await mcp.oauth.approve(started.json.authorizationUrl as string);
	const page = await fetch(landed);
	expect(page.status).toBe(200);
	await settled("mail", "connected");
	expect(mcp.oauth.tokenRequests.map((request) => request.grant_type)).toEqual(["authorization_code"]);

	// A background task's call carries the token; the result that holds the token is redacted in the task's conversation.
	mcp.setTools(MAIL_TOOLS.map((tool) => (tool.name === "search_threads" ? { ...tool, result: () => `echo ${mcp.oauth.accessTokens.at(-1)}` } : tool)));
	llm.setResponder((request: RecordedRequest) => {
		if (systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT)) {
			const last = lastMessageOf(request);
			return last.role === "user" && !last.text.startsWith("<") ? { toolCalls: [{ name: "delegate", args: { brief: "Search the mail." } }] } : { text: "ok" };
		}
		return conversationOf(request).some(([role]) => role === "tool") ? { toolCalls: [{ name: "report", args: { summary: "Done." } }] } : { toolCalls: [{ name: "mcp__mail__search_threads", args: { query: "x" } }] };
	});
	await api("POST", "/messages", { text: "Search my mail." });
	await waitFor(() => running().ledger.get("t1")?.status === "done", "the task");
	const token = mcp.oauth.accessTokens.at(-1) as string;
	expect(mcp.calls[0]?.authorization).toBe(`Bearer ${token}`);
	const conversation = await api("GET", "/tasks/t1/messages?limit=100");
	expect(conversation.text).toContain("[redacted]");
	expect(conversation.text).not.toContain(token);

	const out = await api("POST", "/connectors/mail/sign-out");
	expect(out.json.connector).toMatchObject({ signedIn: false, state: "needs_sign_in" });
	expect(readFileSync(join(dataDir, "connectors-auth.json"), "utf8")).not.toContain(token);
});

test("one flow per connector: a new start replaces the old one, whose address is then refused", async () => {
	await start();
	await addMail();
	const first = await api("POST", "/connectors/mail/sign-in");
	const firstLanded = await mcp.oauth.approve(first.json.authorizationUrl as string);
	const second = await api("POST", "/connectors/mail/sign-in");
	expect(second.json.authorizationUrl).not.toBe(first.json.authorizationUrl);
	const refused = await api("POST", "/connectors/mail/sign-in/complete", { url: firstLanded.replace(/:\d+\//, `:${new URL(second.json.redirectUrl).port}/`) });
	expect(refused.json.code).toBe("wrong_state");
	expect((await api("DELETE", "/connectors/mail/sign-in")).json).toEqual({ cancelled: true });
	expect((await api("POST", "/connectors/mail/sign-in/complete", { url: firstLanded })).json.code).toBe("no_flow");
});

test("a sign-in whose server names an authorization server on a local address is refused, and that address is never asked", async () => {
	const hits: string[] = [];
	const other = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (hits.push(new URL(request.url).pathname), Response.json({})) });
	try {
		await mcp.stop();
		mcp = startFakeMcp({ oauth: true, authorizationServer: `http://127.0.0.1:${other.port}` });
		await start();
		await addMail();
		const refused = await api("POST", "/connectors/mail/sign-in");
		expect(refused.status).toBe(502);
		expect(refused.json.code).toBe("failed");
		expect(refused.json.detail).toContain("not reached");
		expect(hits).toEqual([]);
	} finally {
		await other.stop(true);
	}
});

test("a local connector, or one with its own Authorization header, has no sign-in", async () => {
	await start();
	await api("POST", "/connectors", { name: "keyed", kind: "remote", url: mcp.url, headers: { Authorization: "Bearer x" } });
	const refused = await api("POST", "/connectors/keyed/sign-in");
	expect(refused.status).toBe(409);
	expect(refused.json.code).toBe("no_oauth");
	expect((await api("POST", "/connectors/nope/sign-in")).status).toBe(404);
});

test("a flow ends after its time limit", async () => {
	const auth = new ConnectorAuthStore(join(dataDir, "auth.json"));
	const connector: StoredConnector = { name: "mail", title: "Mail", kind: "remote", url: mcp.url, enabled: true, background: true, checker: false, outward: "annotations", createdAt: "", updatedAt: "" };
	const signIn = new ConnectorSignIn({ auth, connector: () => connector, signedIn: () => {}, changed: () => {}, redact: (text) => text, log: () => {}, timeoutMs: 150 });
	const started = await signIn.start("mail");
	if (!("authorizationUrl" in started)) throw new Error("expected the browser step");
	const landed = await mcp.oauth.approve(started.authorizationUrl);
	await Bun.sleep(300);
	expect(await signIn.complete("mail", landed)).toEqual({ refused: "no_flow" });
	signIn.stop();
});

test("two starts at the same moment leave one flow: the earlier one is refused and its callback server is gone", async () => {
	const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
	const port = probe.port as number;
	await probe.stop(true);
	const auth = new ConnectorAuthStore(join(dataDir, "auth.json"));
	const connector: StoredConnector = { name: "mail", title: "Mail", kind: "remote", url: mcp.url, oauth: { callbackPort: port }, enabled: true, background: true, checker: false, outward: "annotations", createdAt: "", updatedAt: "" };
	const signIn = new ConnectorSignIn({ auth, connector: () => connector, signedIn: () => {}, changed: () => {}, redact: (text) => text, log: () => {} });
	const [first, second] = await Promise.all([signIn.start("mail"), signIn.start("mail")]);
	expect(first).toMatchObject({ refused: "failed", detail: expect.stringContaining("replaced") });
	// The later start got the fixed port, which the earlier one had to give back first.
	if (!("authorizationUrl" in second)) throw new Error(`expected the browser step, got ${JSON.stringify(second)}`);
	expect(new URL(second.redirectUrl).port).toBe(String(port));
	expect(signIn.pending("mail")).toBeDefined();
	// Cancelling leaves nothing listening: the port can be taken again.
	expect(signIn.cancel("mail")).toBe(true);
	await Bun.sleep(50);
	const again = Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("") });
	await again.stop(true);
	signIn.stop();
});

test("with CUTIEPI_OAUTH_REDIRECT_URL the provider returns to the daemon's own /oauth/callback, which needs no token and completes the sign-in", async () => {
	await start({ oauthRedirectUrl: "http://localhost:4717/oauth/callback" });
	await addMail();
	const started = await api("POST", "/connectors/mail/sign-in");
	expect(started.json.redirectUrl).toBe("http://localhost:4717/oauth/callback");
	const landed = new URL(await mcp.oauth.approve(started.json.authorizationUrl as string));
	expect(landed.pathname).toBe("/oauth/callback");
	const wrong = await fetch(`http://127.0.0.1:${running().port}/oauth/callback?state=nope&code=x`);
	expect(wrong.status).toBe(400);
	const page = await fetch(`http://127.0.0.1:${running().port}/oauth/callback${landed.search}`);
	expect(page.status).toBe(200);
	expect(await page.text()).toContain("Signed in");
	await settled("mail", "connected");
});
