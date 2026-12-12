// M1 "done when": restart the daemon, send a message, and the session answers
// with the earlier conversation intact.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataPaths } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT, FRONT_TOOLS } from "../src/front-prompt.ts";
import { conversationOf, type FakeLlm, startFakeLlm, systemPromptOf, toolNamesOf } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig } from "./support/harness.ts";

let llm: FakeLlm;
let dataDir: string;
let daemon: Daemon | undefined;

const config = () => testConfig(dataDir, llm);
const token = () => channelToken(dataDir);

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
	expect(conversationOf(afterRestart)).toEqual([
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

test("the front session is thin: custom prompt, peer tools only, no context files", async () => {
	daemon = await startDaemon(config());
	const client = await connect(daemon.port, token());
	await client.say("hello");
	client.close();

	const request = llm.requests[0];
	if (!request) throw new Error("expected a model request");
	const system = systemPromptOf(request);
	expect(system.startsWith(FRONT_SYSTEM_PROMPT)).toBe(true);
	expect(system).not.toContain("<project_context>");
	// No file or shell tools, and none of the tools that only make sense inside a task.
	expect(toolNamesOf(request).sort()).toEqual([...FRONT_TOOLS].sort());

	// Development request log is written when enabled.
	const logged = readFileSync(join(dataPaths(dataDir).logsDir, "requests.jsonl"), "utf8").trim().split("\n");
	expect(logged).toHaveLength(1);
});

test("a user message starting with a slash reaches the model as plain text", async () => {
	daemon = await startDaemon(config());
	const client = await connect(daemon.port, token());
	await client.say("/compact please");
	client.close();
	const request = llm.requests[0];
	if (!request) throw new Error("expected a model request");
	expect(conversationOf(request)).toEqual([["user", "/compact please"]]);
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
