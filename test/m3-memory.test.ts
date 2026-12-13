// M3 "done when": after a forced rotation, "what did we decide about X
// yesterday" is answered from the handoff, and a detail that is not in the
// handoff is found through the pointer to the raw transcript.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { HANDOFF_WRITER_PROMPT } from "../src/handoff.ts";
import {
	conversationOf,
	type FakeLlm,
	type FakeReply,
	lastMessageOf,
	type RecordedRequest,
	startFakeLlm,
	systemPromptOf,
} from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

// Searching runs the real zg binary, which loads an embedding model: seconds, not milliseconds.
setDefaultTimeout(60_000);

let llm: FakeLlm;
let dataDir: string;
let daemon: Daemon | undefined;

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

async function start(rotation: Partial<Config["rotation"]> = {}) {
	daemon = await startDaemon(testConfig(dataDir, llm, {}, rotation));
	const client = await connect(daemon.port, channelToken(dataDir));
	return { daemon, client };
}

const isWriter = (request: RecordedRequest) => systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT);
const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
const lastFrontRequest = () => {
	const request = llm.requests.filter(isFront).at(-1);
	if (!request) throw new Error("no front request yet");
	return request;
};
const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });

/** The handoff writer answers with `handoff`. The front session answers through `front`, or echoes. */
function script(handoff: string | ((request: RecordedRequest) => string), front?: (last: { role: string; text: string }, request: RecordedRequest) => FakeReply | undefined) {
	llm.setResponder((request) => {
		if (isWriter(request)) return { text: typeof handoff === "string" ? handoff : handoff(request) };
		const last = lastMessageOf(request);
		return front?.(last, request) ?? { text: `FRONT: heard "${last.text.slice(0, 40)}"` };
	});
}

const DATABASE_HANDOFF = [
	"TITLE: Choosing the database for the ledger",
	"",
	"## Decisions",
	"- Decided to use Postgres for the ledger [m1-m2]",
	"",
	"## Facts and preferences",
	"- Talked about the staging database setup [m3-m4]",
	"",
	"## Open threads",
	"- none",
].join("\n");

test("after a forced rotation the decision is in context, and a missing detail is found through the pointer", async () => {
	let latestSession = "";
	script(DATABASE_HANDOFF, (last, request) => {
		if (last.role === "user" && last.text === "Which port does staging use?") {
			// Follows the pointer [m3-m4] of the handoff bullet about staging.
			latestSession = systemPromptOf(request).match(/<latest_handoff session="([^"]+)"/)?.[1] ?? "";
			return call("history_read", { session: latestSession, from: 3, to: 4 });
		}
		if (last.role === "tool") return { text: `FRONT: found it: ${last.text.includes("5433") ? "5433" : "unknown"}` };
		return undefined;
	});
	// Only two raw turns carry over, so the port is not in the new context by accident.
	const { daemon, client } = await start({ recentTurns: 2 });

	await client.say("Let's use Postgres for the ledger.");
	await client.say("The staging database listens on port 5433.");
	await client.say("Thanks, that is all for today.");
	const oldSession = daemon.frontSessionId;
	const oldFile = daemon.frontSessionFile;

	const handoff = await daemon.rotate("forced");
	expect(handoff).toMatchObject({ session: oldSession, title: "Choosing the database for the ledger", messages: 6 });
	expect(handoff?.transcript).toBe(oldFile as string);
	expect(daemon.frontSessionId).not.toBe(oldSession);
	expect(daemon.handoffs.list()).toHaveLength(1);

	// The handoff was written from the raw transcript of that period.
	const writerInput = lastMessageOf(llm.requests.find(isWriter) as RecordedRequest).text;
	expect(writerInput).toContain("[m1] user: Let's use Postgres for the ledger.");
	expect(writerInput).toContain("[m3] user: The staging database listens on port 5433.");

	// "What did we decide about X yesterday": the fresh session has the decision in front of it.
	await client.say("What did we decide about the database yesterday?");
	const request = lastFrontRequest();
	const system = systemPromptOf(request);
	expect(system).toContain(`<latest_handoff session="${oldSession}"`);
	expect(system).toContain("- Decided to use Postgres for the ledger [m1-m2]");
	expect(system).toContain("[m5] user: Thanks, that is all for today.");
	// It is a fresh context: none of the old messages, and not the detail.
	expect(conversationOf(request)).toEqual([["user", "What did we decide about the database yesterday?"]]);
	expect(JSON.stringify(request.body)).not.toContain("5433");

	// The detail is not in the handoff. It is found by following the pointer into the raw transcript.
	expect(await client.say("Which port does staging use?")).toBe("FRONT: found it: 5433");
	expect(latestSession).toBe(oldSession);
	const toolResult = conversationOf(lastFrontRequest()).find(([role]) => role === "tool")?.[1] ?? "";
	expect(toolResult).toContain("[m3] user: The staging database listens on port 5433.");
});

test("history_search finds handoff bullets and raw messages, each with a pointer", async () => {
	script(DATABASE_HANDOFF, (last) => {
		if (last.role === "user" && last.text.startsWith("search:")) return call("history_search", { query: last.text.slice(7) });
		if (last.role === "tool") return { text: "FRONT: searched." };
		return undefined;
	});
	const { daemon, client } = await start({ recentTurns: 0 });
	await client.say("Let's use Postgres for the ledger.");
	await client.say("The staging database listens on port 5433.");
	const oldSession = daemon.frontSessionId;
	await daemon.rotate("forced");

	await client.say("search: staging port");
	const result = conversationOf(lastFrontRequest()).find(([role]) => role === "tool")?.[1] ?? "";
	expect(result).toContain("From handoffs:");
	expect(result).toContain(`Talked about the staging database setup (session ${oldSession} [m3-m4])`);
	expect(result).toContain("From raw transcripts:");
	expect(result).toContain(`user: The staging database listens on port 5433. (session ${oldSession} [m3])`);

	// The search also goes by meaning, across languages, so different words still find it.
	await client.say("search: 测试环境的数据库端口");
	expect(conversationOf(lastFrontRequest()).filter(([role]) => role === "tool").at(-1)?.[1]).toContain(
		`The staging database listens on port 5433. (session ${oldSession} [m3])`,
	);
});

test("a user message that matches an older handoff gets a recall, once", async () => {
	const handoffs = [
		"TITLE: Tea order\n\n## Decisions\n- Ordered oolong tea from Fujian, two tins [m1-m2]",
		"TITLE: Bike repair\n\n## Decisions\n- Booked the bike repair for Friday [m1-m2]",
	];
	script(() => handoffs.shift() ?? "TITLE: later\n\n## Decisions\n- none");
	const { daemon, client } = await start({ recentTurns: 0 });

	await client.say("Please remember I ordered oolong tea from Fujian.");
	const teaSession = daemon.frontSessionId;
	await daemon.rotate("forced");
	await client.say("The bike repair is on Friday.");
	const bikeSession = daemon.frontSessionId;
	await daemon.rotate("forced");

	// Indexing runs in the background after each rotation. Recall never waits for it, so the test does.
	await daemon.index.refresh();

	// Third session: the bike handoff is here in full, the tea handoff only as an index line.
	await client.say("Which tea did I order?");
	const request = lastFrontRequest();
	const system = systemPromptOf(request);
	expect(system).toContain(`<latest_handoff session="${bikeSession}"`);
	expect(system).toContain(`Tea order  (session ${teaSession})`);
	expect(system).not.toContain("two tins");

	const recalls = () => conversationOf(lastFrontRequest()).filter(([, text]) => text.startsWith("<recall>"));
	expect(recalls()).toHaveLength(1);
	expect(recalls()[0]?.[1]).toContain(`Ordered oolong tea from Fujian, two tins (session ${teaSession} [m1-m2])`);

	// Unrelated talk gets no recall, and the same memory is not injected twice.
	await client.say("How are you today?");
	await client.say("Tell me about that oolong tea order again.");
	expect(recalls()).toHaveLength(1);
});

test("notes written by the front session carry over, and a stale write is refused", async () => {
	const toolResults: string[] = [];
	script("TITLE: Preferences\n\n## Facts and preferences\n- Prefers short answers [m1]", (last) => {
		if (last.role === "user" && last.text.startsWith("note:")) {
			return call("notes_write", { version: 0, action: "append", text: last.text.slice(5).trim() });
		}
		if (last.role === "tool") {
			toolResults.push(last.text);
			return { text: "FRONT: ok." };
		}
		return undefined;
	});
	const first = await start();

	await first.client.say("note: Prefers short answers.");
	expect(toolResults.at(-1)).toBe("Saved. The notes are now at version 1.");
	// The script always names version 0, so the second write is based on a stale version.
	await first.client.say("note: Likes tea.");
	expect(toolResults.at(-1)).toContain("The notes are at version 1 now.");
	expect(toolResults.at(-1)).toContain("Prefers short answers.");
	expect(first.daemon.notes.read()).toEqual({ version: 1, text: "Prefers short answers.\n" });

	// After a rotation, and after a restart, the next session starts with the notes.
	await first.daemon.rotate("forced");
	await first.client.say("hello again");
	expect(systemPromptOf(lastFrontRequest())).toContain('<notes version="1">\nPrefers short answers.\n</notes>');
	first.client.close();
	await first.daemon.stop();

	const second = await start();
	await second.client.say("hello after restart");
	const system = systemPromptOf(lastFrontRequest());
	expect(system).toContain('<notes version="1">\nPrefers short answers.\n</notes>');
	expect(system).toContain("<latest_handoff session=");
});

test("a restart right after a rotation keeps the seed of the new session", async () => {
	script(DATABASE_HANDOFF);
	const first = await start();
	await first.client.say("Let's use Postgres for the ledger.");
	const oldSession = first.daemon.frontSessionId;
	await first.daemon.rotate("forced");
	first.client.close();
	await first.daemon.stop();

	const second = await start();
	await second.client.say("What did we decide?");
	const request = lastFrontRequest();
	expect(systemPromptOf(request)).toContain(`<latest_handoff session="${oldSession}"`);
	expect(conversationOf(request)).toEqual([["user", "What did we decide?"]]);
});

test("the front session rotates on its own once its context is large and the conversation is quiet", async () => {
	llm.setResponder((request) => {
		if (isWriter(request)) return { text: DATABASE_HANDOFF };
		// Every front reply reports a context far above the threshold.
		return { text: "FRONT: ok.", usage: { input: 5000, output: 10 } };
	});
	const { daemon, client } = await start({ atTokens: 1000, quietMs: 150, checkIntervalMs: 20 });
	const oldSession = daemon.frontSessionId;

	await client.say("Let's use Postgres for the ledger.");
	// Not in the middle of an exchange: nothing happens until the quiet period has passed.
	expect(daemon.frontSessionId).toBe(oldSession);
	await waitFor(() => daemon.frontSessionId !== oldSession, "the automatic rotation");
	expect(daemon.handoffs.list().map((h) => h.session)).toEqual([oldSession]);

	// The fresh session has had no user message, so it is left alone.
	const fresh = daemon.frontSessionId;
	await Bun.sleep(300);
	expect(daemon.frontSessionId).toBe(fresh);
	expect(daemon.handoffs.list()).toHaveLength(1);
});

test("a message sent while the session is being replaced is answered by the new session", async () => {
	llm.setResponder((request) => {
		if (isWriter(request)) return { text: DATABASE_HANDOFF, delayMs: 300 };
		return { text: `FRONT: ${systemPromptOf(request).includes("<latest_handoff session=") ? "new session" : "old session"}` };
	});
	const { daemon, client } = await start();
	expect(await client.say("Let's use Postgres for the ledger.")).toBe("FRONT: old session");

	const rotation = daemon.rotate("forced");
	await Bun.sleep(50);
	const reply = client.say("Are you still there?");
	await rotation;
	expect(await reply).toBe("FRONT: new session");
});

test("a failed handoff leaves the old session in place, and a result that arrived meanwhile reaches it", async () => {
	let writerCalls = 0;
	llm.setResponder((request) => {
		if (isWriter(request)) {
			writerCalls++;
			return { text: "", delayMs: writerCalls === 1 ? 0 : 500 };
		}
		// The background task reports while the second handoff is being written.
		if (!isFront(request)) return writerCalls >= 2 ? call("report", { summary: "RESULT-WHILE-WRITING" }) : call("bash", { command: "sleep 0.1" });
		const last = lastMessageOf(request);
		if (last.role === "user" && last.text === "delegate") return call("delegate", { brief: "something slow" });
		return { text: "FRONT: ok." };
	});
	const { daemon, client } = await start();
	await client.say("hello");
	const session = daemon.frontSessionId;

	expect(daemon.rotate("forced")).rejects.toThrow("the handoff writer returned nothing");
	await Bun.sleep(100);
	expect(daemon.frontSessionId).toBe(session);
	expect(daemon.handoffs.list()).toHaveLength(0);
	expect(await client.say("still here?")).toBe("FRONT: ok.");

	// A running task does not stop a rotation. When the rotation fails, what the task sent while
	// the handoff was being written was held, and goes to the session that stayed in place.
	await client.say("delegate");
	await waitFor(() => daemon.supervisor.liveSessions === 1 && !daemon.frontBusy, "the background session");
	const prompt = systemPromptOf(lastFrontRequest());
	expect(daemon.rotate("forced")).rejects.toThrow("the handoff writer returned nothing");
	await waitFor(() => daemon.ledger.get("t1")?.status === "done", "the task to report");
	await waitFor(() => llm.requests.some((r) => isFront(r) && lastMessageOf(r).text.includes("RESULT-WHILE-WRITING")), "the result at the front session");
	expect(daemon.frontSessionId).toBe(session);
	expect(systemPromptOf(llm.requests.find((r) => isFront(r) && lastMessageOf(r).text.includes("RESULT-WHILE-WRITING")) as RecordedRequest)).toBe(prompt);
	expect(daemon.ledger.get("t1")?.requester).toBe(session);
});

test("/new from the user channel starts a new session and says so, or says why not", async () => {
	script("TITLE: Tea order\n- The user ordered oolong. [m1-m2]");
	const { daemon, client } = await start();

	// Nothing has been said yet, so there is nothing to save.
	let from = client.send({ type: "new_session" });
	expect((await client.next("notice", from)).text).toStartWith("No new session");

	await client.say("Order some oolong.");
	const session = daemon.frontSessionId;
	from = client.send({ type: "new_session" });
	expect((await client.next("notice", from)).text).toBe("Started a new session. The last one is saved as: Tea order");
	expect(daemon.frontSessionId).not.toBe(session);
	expect(daemon.handoffs.list()).toHaveLength(1);
});
