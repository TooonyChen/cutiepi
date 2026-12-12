// M1 "done when": restart the daemon, send a message, and the session answers
// with the earlier conversation intact.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "../src/channel.ts";
import { type Config, dataPaths } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { type FakeLlm, startFakeLlm } from "./support/fake-llm.ts";

let llm: FakeLlm;
let dataDir: string;
let daemon: Daemon | undefined;

function config(): Config {
	return {
		dataDir,
		host: "127.0.0.1",
		port: 0,
		model: { baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 },
		logRequests: true,
	};
}

beforeEach(() => {
	llm = startFakeLlm();
	dataDir = mkdtempSync(join(tmpdir(), "cutiepi-test-"));
	daemon = undefined;
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dataDir, { recursive: true, force: true });
});

/** A connected client that can send one user message and wait for the reply. */
async function connect(port: number, token: string) {
	const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { authorization: `Bearer ${token}` } });
	const received: ServerMessage[] = [];
	const waiters: Array<() => void> = [];
	ws.addEventListener("message", (event) => {
		received.push(JSON.parse(String(event.data)) as ServerMessage);
		for (const wake of waiters.splice(0)) wake();
	});

	async function next<T extends ServerMessage["type"]>(type: T, from = 0): Promise<Extract<ServerMessage, { type: T }>> {
		const deadline = Date.now() + 10_000;
		for (;;) {
			const hit = received.slice(from).find((m) => m.type === type);
			if (hit) return hit as Extract<ServerMessage, { type: T }>;
			if (Date.now() > deadline) throw new Error(`timed out waiting for ${type}; got ${JSON.stringify(received)}`);
			await Promise.race([new Promise<void>((resolve) => waiters.push(resolve)), Bun.sleep(200)]);
		}
	}

	const ready = await next("ready");
	return {
		sessionId: ready.sessionId,
		received,
		async say(text: string): Promise<string> {
			const from = received.length;
			ws.send(JSON.stringify({ type: "user_message", text }));
			return (await next("assistant_message", from)).text;
		},
		close: () => ws.close(),
	};
}

function token(): string {
	return readFileSync(dataPaths(dataDir).channelTokenFile, "utf8").trim();
}

/** The non-system messages of a request the fake model received, as [role, text] pairs. */
function conversation(body: Record<string, unknown>): Array<[string, string]> {
	const messages = body.messages as Array<{ role: string; content: string | Array<{ text?: string }> }>;
	return messages
		.filter((m) => m.role !== "system")
		.map((m) => [m.role, typeof m.content === "string" ? m.content : m.content.map((b) => b.text ?? "").join("")]);
}

function systemPrompt(body: Record<string, unknown>): string {
	const messages = body.messages as Array<{ role: string; content: string }>;
	return messages.find((m) => m.role === "system")?.content ?? "";
}

test("the front session keeps its conversation across a daemon restart", async () => {
	daemon = await startDaemon(config());
	const first = await connect(daemon.port, token());
	expect(await first.say("My favourite colour is teal.")).toBe("fake reply #1");
	const sessionId = first.sessionId;
	const transcript = daemon.frontSessionFile;
	first.close();

	await daemon.stop();
	daemon = await startDaemon(config());

	const second = await connect(daemon.port, token());
	expect(second.sessionId).toBe(sessionId);
	expect(daemon.frontSessionFile).toBe(transcript);
	expect(await second.say("What is my favourite colour?")).toBe("fake reply #2");
	second.close();

	// The model was shown the whole earlier exchange, in order, after the restart.
	const afterRestart = llm.requests[1];
	if (!afterRestart) throw new Error("expected a second model request");
	expect(conversation(afterRestart.body)).toEqual([
		["user", "My favourite colour is teal."],
		["assistant", "fake reply #1"],
		["user", "What is my favourite colour?"],
	]);

	// The raw transcript is on disk and holds both exchanges.
	if (!transcript) throw new Error("expected a transcript file");
	const raw = readFileSync(transcript, "utf8");
	for (const text of ["My favourite colour is teal.", "fake reply #1", "What is my favourite colour?", "fake reply #2"]) {
		expect(raw).toContain(text);
	}
});

test("the front session is thin: custom prompt, no tools, no context files", async () => {
	daemon = await startDaemon(config());
	const client = await connect(daemon.port, token());
	await client.say("hello");
	client.close();

	const body = llm.requests[0]?.body;
	if (!body) throw new Error("expected a model request");
	const system = systemPrompt(body);
	expect(system.startsWith(FRONT_SYSTEM_PROMPT)).toBe(true);
	expect(system).not.toContain("<project_context>");
	expect(body.tools ?? []).toEqual([]);

	// Development request log is written when enabled.
	const logged = readFileSync(join(dataPaths(dataDir).logsDir, "requests.jsonl"), "utf8").trim().split("\n");
	expect(logged).toHaveLength(1);
});

test("a user message starting with a slash reaches the model as plain text", async () => {
	daemon = await startDaemon(config());
	const client = await connect(daemon.port, token());
	await client.say("/compact please");
	client.close();
	expect(conversation(llm.requests[0]?.body ?? {})).toEqual([["user", "/compact please"]]);
});

test("the channel refuses clients without the token and browser origins", async () => {
	daemon = await startDaemon(config());
	const url = `http://127.0.0.1:${daemon.port}`;
	const upgrade = { connection: "Upgrade", upgrade: "websocket" };

	expect((await fetch(url, { headers: upgrade })).status).toBe(401);
	expect((await fetch(url, { headers: { ...upgrade, authorization: "Bearer wrong" } })).status).toBe(401);
	expect(
		(await fetch(url, { headers: { ...upgrade, authorization: `Bearer ${token()}`, origin: "https://example.com" } })).status,
	).toBe(403);

	// The token file is readable by its owner only.
	expect(statSync(dataPaths(dataDir).channelTokenFile).mode & 0o777).toBe(0o600);
});
