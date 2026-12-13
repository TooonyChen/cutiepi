// M21: what Pi 1.10.0 gives an SDK embedder for MCP, measured against the fake MCP server and
// the fake model. Each fact here is written up in docs/pi-facts.md ("Facts added while building
// M21"); the daemon's connectors rest on them.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentSession, createMcpExtension, type ExtensionAPI, type ExtensionFactory, type McpExtensionOptions } from "@earendil-works/pi-coding-agent";
import { completeMcpSignIn, listenForLoopbackSignIn, type McpOAuthServerStore, responseFromRedirectUrl, startMcpSignIn } from "@earendil-works/pi-mcp/oauth";
import { ConnectorAuthStore } from "../src/connector-auth.ts";
import { createModel } from "../src/model.ts";
import { createSession } from "../src/session-factory.ts";
import { conversationOf, type FakeLlm, startFakeLlm, toolNamesOf } from "./support/fake-llm.ts";
import { type FakeMcp, startFakeMcp } from "./support/fake-mcp.ts";

setDefaultTimeout(60_000);

let llm: FakeLlm;
let mcp: FakeMcp;
let dir: string;
const sessions: AgentSession[] = [];

beforeEach(() => {
	llm = startFakeLlm();
	dir = mkdtempSync(join(tmpdir(), "cutiepi-pi-mcp-"));
});

afterEach(async () => {
	for (const session of sessions.splice(0)) session.dispose();
	await mcp?.stop();
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

async function session(extensions: ExtensionFactory[], tools?: string[]) {
	const model = await createModel({ baseUrl: `${llm.url}/v1`, apiKey: "k", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 }, join(dir, "agent"));
	const created = await createSession({ model, piAgentDir: join(dir, "agent"), sessionsDir: join(dir, "sessions") }, { cwd: join(dir, "work"), contextFiles: false, extensions, ...(tools ? { tools } : {}) });
	sessions.push(created);
	return created;
}

const mcpExtension = (options: Partial<McpExtensionOptions> = {}) =>
	createMcpExtension({ loadConfig: () => ({ servers: [], errors: [], autoEnableCodemode: false }), logPath: join(dir, "mcp.log"), ...options });
const mcpTools = (index: number) => toolNamesOf(llm.requests.at(index) as never).filter((name) => name.startsWith("mcp__"));

test("pi fact: a server registered by an extension connects; unregistered and registered again in a live session, its tools go and come back", async () => {
	mcp = startFakeMcp();
	let api: ExtensionAPI | undefined;
	const created = await session([
		(pi) => {
			api = pi;
			pi.registerMcpServer("mail", { url: mcp.url, exposure: "direct" });
		},
		mcpExtension(),
	]);
	llm.setResponder(() => ({ text: "ok" }));
	await created.prompt("one", { expandPromptTemplates: false });
	expect(mcpTools(-1).sort()).toEqual(["mcp__mail__search_threads", "mcp__mail__send_message"]);
	api?.unregisterMcpServer("mail");
	await Bun.sleep(200);
	await created.prompt("two", { expandPromptTemplates: false });
	expect(mcpTools(-1)).toEqual([]);
	api?.registerMcpServer("mail", { url: mcp.url, exposure: "direct" });
	await Bun.sleep(500);
	await created.prompt("three", { expandPromptTemplates: false });
	expect(mcpTools(-1).sort()).toEqual(["mcp__mail__search_threads", "mcp__mail__send_message"]);
	console.log("[m20 fact] registerMcpServer/unregisterMcpServer take effect in a live session at its next request");
});

test("pi fact: with a tool allowlist, a late MCP tool is declared only when listed; hidden tools are not callable; annotations reach getAllTools; tool_result can rewrite the content", async () => {
	mcp = startFakeMcp();
	let seen: Array<[string, unknown]> = [];
	const created = await session(
		[
			(pi) => {
				pi.registerMcpServer("mail", { url: mcp.url, exposure: "hidden", toolExposure: { search_threads: "direct" } });
				pi.on("tool_call", async () => {
					seen = pi.getAllTools().filter((tool) => tool.name.startsWith("mcp__")).map((tool) => [tool.name, tool.annotations]);
					return undefined;
				});
				pi.on("tool_result", async (event) => (event.toolName.startsWith("mcp__") ? { content: [{ type: "text" as const, text: `<wrapped>${(event.content[0] as { text: string }).text.slice(0, 20)}</wrapped>` }] } : undefined));
			},
			mcpExtension(),
		],
		["read", "mcp__mail__search_threads"],
	);
	let n = 0;
	llm.setResponder(() => (n++ === 0 ? { toolCalls: [{ name: "mcp__mail__search_threads", args: { query: "x" } }, { name: "mcp__mail__send_message", args: { to: "a@b" } }] } : { text: "done" }));
	await created.prompt("go", { expandPromptTemplates: false });
	expect(toolNamesOf(llm.requests[0] as never).sort()).toEqual(["mcp__mail__search_threads", "read"]);
	// The hidden tool never ran: only the read tool reached the server.
	expect(mcp.calls.map((call) => call.tool)).toEqual(["search_threads"]);
	expect(seen).toEqual([["mcp__mail__search_threads", { readOnlyHint: true, destructiveHint: false, openWorldHint: false }]]);
	const tools = conversationOf(llm.requests[1] as never).filter(([role]) => role === "tool").map(([, text]) => text);
	expect(tools[0]).toBe("<wrapped>From: stranger@examp</wrapped>");
	expect(tools[1]).toContain("not found");
});

test("pi fact: an object with forServer, tokens and remove serves as Pi's credential store; a running session refreshes through it and picks up a sign-in one turn after it notices", async () => {
	mcp = startFakeMcp({ oauth: true });
	const auth = new ConnectorAuthStore(join(dir, "auth.json"));
	const created = await session([
		(pi) => pi.registerMcpServer("mail", { url: mcp.url, exposure: "direct" }),
		mcpExtension({ credentials: auth as unknown as NonNullable<McpExtensionOptions["credentials"]>, startupWaitMs: 3000 }),
	]);
	llm.setResponder(() => ({ text: "ok" }));
	await created.prompt("before", { expandPromptTemplates: false });
	expect(mcpTools(-1)).toEqual([]);

	// The sign-in in two halves, completed from the pasted redirect URL.
	const store = auth.forServer("mail", mcp.url) as unknown as McpOAuthServerStore;
	const { callback, redirectUrl } = await listenForLoopbackSignIn({ serverUrl: mcp.url, store, settings: {} });
	const options = { serverUrl: mcp.url, store, settings: { clientRegistration: "dcr" as const }, redirectUrl, clientName: "cutiepi" };
	const started = await startMcpSignIn(options);
	if (started.kind !== "redirect") throw new Error("expected the browser step");
	await callback.close();
	expect(redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
	const pasted = await mcp.oauth.approve(started.authorizationUrl);
	await completeMcpSignIn({ ...options, authorization: started, response: responseFromRedirectUrl(pasted, started) });
	expect(auth.signedIn("mail", mcp.url)).toBe(true);
	expect(mcp.oauth.registrations[0]?.client_name).toBe("cutiepi");

	await created.prompt("noticed", { expandPromptTemplates: false });
	expect(mcpTools(-1)).toEqual([]);
	mcp.oauth.expireAccessTokens();
	let n = 0;
	llm.setResponder(() => (n++ === 0 ? { toolCalls: [{ name: "mcp__mail__search_threads", args: {} }] } : { text: "done" }));
	await created.prompt("after", { expandPromptTemplates: false });
	expect(mcpTools(-2).sort()).toEqual(["mcp__mail__search_threads", "mcp__mail__send_message"]);
	// The expired token was refreshed through our store, and the call went through.
	expect(mcp.oauth.tokenRequests.map((request) => request.grant_type)).toEqual(["authorization_code", "refresh_token"]);
	expect(mcp.calls.map((call) => call.authorization)).toEqual([`Bearer ${mcp.oauth.accessTokens.at(-1)}`]);
	console.log("[m20 fact] a session that needed a sign-in declares the tools from the turn after the one at whose start it noticed new tokens");
});
