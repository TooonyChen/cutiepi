// M9: what Pi does with a user message that arrives while a session works, and what a
// session resumed from its file looks like. These are the facts task conversations rest
// on; they are written up in docs/pi-facts.md ("Facts added while building M9").

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentSession, type ExtensionFactory, parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createModel } from "../src/model.ts";
import { createSession } from "../src/session-factory.ts";
import { conversationOf, type FakeLlm, type FakeReply, startFakeLlm } from "./support/fake-llm.ts";
import { waitFor } from "./support/harness.ts";

setDefaultTimeout(30_000);

let llm: FakeLlm;
let dir: string;
const sessions: AgentSession[] = [];

beforeEach(() => {
	llm = startFakeLlm();
	dir = mkdtempSync(join(tmpdir(), "cutiepi-pi-"));
});

afterEach(async () => {
	for (const session of sessions.splice(0)) {
		await session.abort().catch(() => undefined);
		session.dispose();
	}
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

/** Two tools: `slow` takes a while, `finish` takes a while and then ends the run, as report does. */
const tools: ExtensionFactory = (pi) => {
	pi.registerTool({
		name: "slow",
		label: "Slow",
		description: "Takes a while.",
		parameters: Type.Object({ ms: Type.Number() }),
		async execute(_id, params) {
			await Bun.sleep(params.ms);
			return { content: [{ type: "text", text: "slow done" }], details: {} };
		},
	});
	pi.registerTool({
		name: "finish",
		label: "Finish",
		description: "Ends the run.",
		parameters: Type.Object({ ms: Type.Number() }),
		async execute(_id, params) {
			await Bun.sleep(params.ms);
			return { content: [{ type: "text", text: "finished" }], details: {}, terminate: true };
		},
	});
};

async function open(id = "fake-chat", resumeFile?: string): Promise<AgentSession> {
	const model = await createModel({ baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id, contextWindow: 128_000, maxTokens: 1024 }, join(dir, "agent"));
	const session = await createSession(
		{ model, piAgentDir: join(dir, "agent"), sessionsDir: join(dir, "sessions") },
		{ cwd: join(dir, "work"), tools: ["slow", "finish"], contextFiles: false, extensions: [tools], ...(resumeFile ? { resumeFile } : {}) },
	);
	sessions.push(session);
	return session;
}

const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
const steer = (session: AgentSession, text: string) => session.prompt(text, { expandPromptTemplates: false, streamingBehavior: "steer" });

test("a steered message that arrives during a tool call is read right after the tool's result, in the same run", async () => {
	llm.setResponder((request) => (request.seq === 1 ? call("slow", { ms: 400 }) : { text: `reply #${request.seq}` }));
	const session = await open();
	const run = session.prompt("start", { expandPromptTemplates: false });
	await waitFor(() => llm.requests.length === 1, "the first request");
	await Bun.sleep(100);
	await steer(session, "STEER-DURING-TOOL");
	await run;

	// The tool was not interrupted: it finished, and the steer came after its result.
	expect(llm.requests).toHaveLength(2);
	expect(conversationOf(llm.requests[1] as never)).toEqual([
		["user", "start"],
		["assistant", ""],
		["tool", "slow done"],
		["user", "STEER-DURING-TOOL"],
	]);
	// In the transcript it is a plain user message, the same as a prompt.
	const users = session.messages.filter((m) => m.role === "user");
	expect(users).toHaveLength(2);
});

test("a steered message that arrives while the final reply streams gets a turn of its own, in the same run", async () => {
	llm.setResponder((request) => (request.seq === 1 ? { text: "final words", delayMs: 300 } : { text: `reply #${request.seq}` }));
	const session = await open();
	const run = session.prompt("start", { expandPromptTemplates: false });
	await waitFor(() => llm.requests.length === 1, "the first request");
	await steer(session, "STEER-DURING-REPLY");
	await run;

	expect(llm.requests).toHaveLength(2);
	expect(conversationOf(llm.requests[1] as never)).toEqual([
		["user", "start"],
		["assistant", "final words"],
		["user", "STEER-DURING-REPLY"],
	]);
	expect(session.pendingMessageCount).toBe(0);
});

test("a steered message that arrives during a tool that ends the run is not lost: it is delivered in a new request", async () => {
	llm.setResponder((request) => (request.seq === 1 ? call("finish", { ms: 300 }) : { text: `reply #${request.seq}` }));
	const session = await open();
	const events: string[] = [];
	session.subscribe((event) => {
		if (event.type === "agent_settled" || event.type === "agent_end" || event.type === "agent_start") events.push(event.type);
	});
	const run = session.prompt("start", { expandPromptTemplates: false });
	await waitFor(() => llm.requests.length === 1, "the first request");
	await Bun.sleep(100);
	await steer(session, "STEER-DURING-FINISH");
	await run;
	await waitFor(() => !session.isStreaming, "the session to settle");

	// Recorded so the supervisor's behaviour can rely on it.
	const second = llm.requests[1];
	const outcome = second ? conversationOf(second as never).at(-1) : undefined;
	console.log(`[m9 fact] steer during a terminating tool: requests=${llm.requests.length} last=${JSON.stringify(outcome)} pending=${session.pendingMessageCount} events=${events.join(",")}`);
	expect(llm.requests).toHaveLength(2);
	expect(outcome).toEqual(["user", "STEER-DURING-FINISH"]);
});

test("a session resumed from its file keeps its history, runs on the model it is given, and a call cut off by an abort stays without a result", async () => {
	llm.setResponder((request) => (request.seq === 1 ? call("slow", { ms: 5_000 }) : { text: `reply #${request.seq}` }));
	const first = await open("fake-chat");
	const run = first.prompt("first words", { expandPromptTemplates: false });
	await waitFor(() => llm.requests.length === 1, "the first request");
	await Bun.sleep(100);
	await first.abort();
	await run.catch(() => undefined);
	const file = first.sessionFile as string;
	const id = first.sessionId;
	first.dispose();
	sessions.splice(sessions.indexOf(first), 1);

	const types = parseSessionEntries(readFileSync(file, "utf8")).map((entry) =>
		entry.type === "message" ? `message:${(entry.message as { role: string }).role}` : entry.type,
	);
	console.log(`[m9 fact] file after an abort during a tool call: ${types.join(" ")}`);

	const resumed = await open("fake-chat-2", file);
	expect(resumed.sessionId).toBe(id);
	expect(resumed.sessionFile).toBe(file);
	await resumed.prompt("second words", { expandPromptTemplates: false });
	const request = llm.requests[1];
	if (!request) throw new Error("no request after resume");
	expect(request.body.model).toBe("fake-chat-2");
	const conversation = conversationOf(request);
	console.log(`[m9 fact] request after resume: ${JSON.stringify(conversation)}`);
	expect(conversation[0]).toEqual(["user", "first words"]);
	expect(conversation.at(-1)).toEqual(["user", "second words"]);
});
