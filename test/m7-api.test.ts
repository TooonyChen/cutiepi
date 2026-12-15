// The client API: what a client with a screen needs beyond the chat stream. It finds
// the conversation so far when it connects, sees tasks change as they change, and
// manages triggers, all behind the same token as the channel.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "../src/channel.ts";
import { type Config, loadConfig } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { HANDOFF_WRITER_PROMPT } from "../src/handoff.ts";
import { Timeline, type TimelineEntry } from "../src/timeline.ts";
import { type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(30_000);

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

async function start(overrides: Partial<Config> = {}, limits: Partial<Config["limits"]> = {}) {
	daemon = await startDaemon({ ...testConfig(dataDir, llm, limits), ...overrides });
	return daemon;
}
const base = () => `http://127.0.0.1:${(daemon as Daemon).port}`;
const token = () => channelToken(dataDir);

/** Calls the API as the user. `json` is sent as the body. */
async function api(path: string, options: { method?: string; json?: unknown; headers?: Record<string, string>; token?: string | null } = {}) {
	const bearer = options.token === undefined ? token() : options.token;
	const response = await fetch(`${base()}${path}`, {
		method: options.method ?? (options.json === undefined ? "GET" : "POST"),
		headers: {
			...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
			...(options.json === undefined ? {} : { "content-type": "application/json" }),
			...options.headers,
		},
		...(options.json === undefined ? {} : { body: JSON.stringify(options.json) }),
	});
	const text = await response.text();
	let body: unknown = text;
	try {
		body = JSON.parse(text);
	} catch {
		// Not JSON.
	}
	return { status: response.status, body: body as Record<string, any>, headers: response.headers };
}

const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
/** The front session answers a user message with "Reply to: <message>". */
const echo = () =>
	llm.setResponder((request) => {
		if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) return { text: "TITLE: Small talk\n\n## Decisions\n- Said hello [m1-m2]" };
		return { text: `Reply to: ${lastMessageOf(request).text}` };
	});
/** The front session delegates and relays. Background sessions do what `worker` says. */
const delegating = (worker: (last: { role: string; text: string }) => FakeReply) =>
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) return { text: "TITLE: Work\n\n## Decisions\n- Delegated [m1-m2]" };
		if (!isFront(request)) return worker(last);
		if (last.role === "tool") return { text: "Started." };
		if (last.text.includes('type="question"')) return { text: "The task has a question." };
		if (last.text.includes("<peer_message")) return { text: "Finished." };
		return call("delegate", { brief: `Brief for: ${last.text}` });
	});

// ---------- the history file ----------

test("the timeline numbers entries, pages through them and survives a restart and a torn line", () => {
	const file = join(dataDir, "timeline.jsonl");
	const timeline = new Timeline(file, () => new Date("2026-12-12T10:00:00Z"));
	for (let n = 1; n <= 5; n++) timeline.append({ role: n % 2 ? "user" : "assistant", text: `message ${n}` });
	expect(timeline.lastId).toBe(5);

	expect(timeline.page({ limit: 2 })).toEqual({
		entries: [
			{ id: 4, at: "2026-12-12T10:00:00.000Z", role: "assistant", text: "message 4" },
			{ id: 5, at: "2026-12-12T10:00:00.000Z", role: "user", text: "message 5" },
		],
		hasMore: true,
	});
	expect(timeline.page({ limit: 2, before: 4 }).entries.map((entry) => entry.id)).toEqual([2, 3]);
	expect(timeline.page({ limit: 10, before: 3 })).toMatchObject({ hasMore: false });
	expect(timeline.page({ limit: 2, after: 2 })).toMatchObject({ entries: [{ id: 3 }, { id: 4 }], hasMore: true });
	expect(timeline.page({ limit: 10, after: 5 })).toEqual({ entries: [], hasMore: false });

	// Recording the same thing twice gives the same entry.
	const first = timeline.append({ role: "assistant", text: "once", key: "outbox-7" });
	expect(timeline.append({ role: "assistant", text: "once", key: "outbox-7" })).toBe(first);
	expect(timeline.lastId).toBe(6);

	// A crash in the middle of a write leaves half a line. What came before is kept.
	writeFileSync(file, '{"id":7,"at":"2026', { flag: "a" });
	const reloaded = new Timeline(file);
	expect(reloaded.lastId).toBe(6);
	expect(reloaded.append({ role: "assistant", text: "once", key: "outbox-7" }).id).toBe(6);
});

test("a complete last history entry without a newline remains intact on the next append", () => {
	const file = join(dataDir, "timeline.jsonl");
	const first: TimelineEntry = { id: 1, at: "2026-12-12T10:00:00Z", role: "assistant", text: "Already saved", key: "outbox-1" };
	writeFileSync(file, JSON.stringify(first));
	const timeline = new Timeline(file);
	expect(timeline.append({ role: "assistant", text: "Already saved", key: "outbox-1" })).toEqual(first);
	const next = timeline.append({ role: "assistant", text: "Next message", key: "outbox-2" });
	expect(new Timeline(file).page({ limit: 10 }).entries).toEqual([first, next]);
	expect(next.id).toBe(2);
});

test("allowed origins are a setting, and a malformed one is refused", () => {
	const env = { OPENAI_BASE_URL: "http://x.test/v1", OPENAI_API_KEY: "k", CUTIEPI_MODEL: "m" };
	expect(loadConfig(env).allowedOrigins).toEqual([]);
	expect(loadConfig({ ...env, CUTIEPI_ALLOWED_ORIGINS: "http://localhost:5173, https://box.tailnet.ts.net/" }).allowedOrigins).toEqual([
		"http://localhost:5173",
		"https://box.tailnet.ts.net",
	]);
	expect(() => loadConfig({ ...env, CUTIEPI_ALLOWED_ORIGINS: "*" })).toThrow("must list origins");
});

// ---------- who gets in ----------

test("the API needs the channel token and turns away pages from unknown sites", async () => {
	echo();
	await start();

	const anonymous = await api("/api/v1/status", { token: null });
	expect(anonymous.status).toBe(401);
	expect(anonymous.body).toEqual({ error: "unauthorized" });
	expect((await api("/api/v1/status", { token: "wrong" })).status).toBe(401);
	const ok = await api("/api/v1/status");
	expect(ok.status).toBe(200);
	expect(ok.body).toMatchObject({ api: 1, busy: false, runningTasks: 0, lastMessageId: 0, heldMessages: 0, browser: { enabled: false, liveView: false } });
	expect(ok.body.sessionId).toBe((daemon as Daemon).frontSessionId);

	// A page in a browser names itself. One that is not on the list gets nothing, token or not.
	expect((await api("/api/v1/status", { headers: { origin: "http://evil.test" } })).status).toBe(403);
	expect((await api("/api/v1/messages", { json: { text: "hi" }, headers: { origin: "http://evil.test" } })).status).toBe(403);
	expect((await api("/api/v1/status", { method: "OPTIONS", token: null, headers: { origin: "http://evil.test", "access-control-request-method": "GET" } })).status).toBe(403);
	expect(llm.requests).toHaveLength(0);

	expect((await api("/api/v1/nothing-here")).status).toBe(404);
	// The address of the WebSocket still says what it is for.
	expect((await api("/")).status).toBe(426);
	expect((await api("/", { token: null })).status).toBe(401);
});

test("a page from an allowed origin can call the API and open the channel", async () => {
	echo();
	await start({ allowedOrigins: ["http://localhost:5173"] });
	const origin = "http://localhost:5173";

	// The browser asks first, without the token, and is told it may.
	const preflight = await api("/api/v1/status", { method: "OPTIONS", token: null, headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization" } });
	expect(preflight.status).toBe(204);
	expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
	expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");

	const allowed = await api("/api/v1/status", { headers: { origin } });
	expect(allowed.status).toBe(200);
	expect(allowed.headers.get("access-control-allow-origin")).toBe(origin);
	expect((await api("/api/v1/status", { token: null, headers: { origin } })).status).toBe(401);

	// A browser cannot set a header on a WebSocket, so the token rides in the address.
	const open = (url: string, headers: Record<string, string>) =>
		new Promise<string>((resolve) => {
			const ws = new WebSocket(url, { headers });
			ws.addEventListener("message", (event) => {
				resolve(String(event.data));
				ws.close();
			});
			ws.addEventListener("close", () => resolve("refused"));
			ws.addEventListener("error", () => resolve("refused"));
		});
	const wsBase = `ws://127.0.0.1:${(daemon as Daemon).port}`;
	expect(JSON.parse(await open(`${wsBase}/?token=${token()}`, { origin }))).toMatchObject({ type: "ready", lastMessageId: 0 });
	expect(await open(`${wsBase}/?token=${token()}`, { origin: "http://evil.test" })).toBe("refused");
	expect(await open(`${wsBase}/?token=wrong`, { origin })).toBe("refused");
	expect(await open(`${wsBase}/`, { origin })).toBe("refused");
});

// ---------- the conversation ----------

test("a client that connects later finds the conversation, numbered the way the live events were", async () => {
	echo();
	const running = await start();
	const first = await connect(running.port, token());

	expect(await first.say("Hello")).toBe("Reply to: Hello");
	expect(await first.say("How are you?")).toBe("Reply to: How are you?");
	// Each live event carries its place in the history.
	const live = first.received.filter((m) => m.type === "user_message" || m.type === "assistant_message") as Array<Extract<ServerMessage, { id?: number }>>;
	expect(live.map((m) => [m.type, m.id])).toEqual([
		["user_message", 1],
		["assistant_message", 2],
		["user_message", 3],
		["assistant_message", 4],
	]);
	first.close();

	const history = await api("/api/v1/messages");
	expect(history.status).toBe(200);
	expect(history.body.hasMore).toBe(false);
	expect(history.body.messages.map((m: any) => [m.id, m.role, m.text])).toEqual([
		[1, "user", "Hello"],
		[2, "assistant", "Reply to: Hello"],
		[3, "user", "How are you?"],
		[4, "assistant", "Reply to: How are you?"],
	]);
	expect(Number.isNaN(Date.parse(history.body.messages[0].at))).toBe(false);

	// Paging: the newest first, then further back, or only what is new since an id.
	expect((await api("/api/v1/messages?limit=1")).body).toMatchObject({ messages: [{ id: 4 }], hasMore: true });
	expect((await api("/api/v1/messages?limit=2&before=4")).body.messages.map((m: any) => m.id)).toEqual([2, 3]);
	expect((await api("/api/v1/messages?after=2")).body.messages.map((m: any) => m.id)).toEqual([3, 4]);
	expect((await api("/api/v1/messages?limit=abc")).status).toBe(400);
	expect((await api("/api/v1/messages?before=3&after=1")).status).toBe(400);

	// The greeting tells a new client how far the history goes, and the status says the same.
	const second = await connect(running.port, token());
	expect(second.received[0]).toMatchObject({ type: "ready", lastMessageId: 4 });
	expect((await api("/api/v1/status")).body.lastMessageId).toBe(4);
	second.close();
});

test("the history is still there after a restart", async () => {
	echo();
	const first = await start();
	const client = await connect(first.port, token());
	await client.say("Remember this conversation.");
	client.close();
	await first.stop();

	await start();
	expect((await api("/api/v1/messages")).body.messages.map((m: any) => m.text)).toEqual(["Remember this conversation.", "Reply to: Remember this conversation."]);
});

test("a busy greeting can be followed by a replay of an older queued answer", async () => {
	const hold = Promise.withResolvers<void>();
	const early = "Earlier request with no connected listener";
	const current = "A newer request still being answered";
	llm.setResponder((request) => lastMessageOf(request).text === current
		? { text: "Current completed answer", waitUntil: hold.promise }
		: { text: "Earlier queued answer" });
	const running = await start();
	let client: Awaited<ReturnType<typeof connect>> | undefined;
	try {
		expect((await api("/api/v1/messages", { json: { text: early } })).status).toBe(202);
		await waitFor(() => !running.frontBusy && running.outbox.pending().length === 1 && running.timeline.lastId === 2, "the earlier answer to remain queued without a listener");
		expect((await api("/api/v1/messages", { json: { text: current } })).status).toBe(202);
		await waitFor(() => running.frontBusy, "the newer request to be active");
		client = await connect(running.port, token());
		const ready = await client.next("ready");
		const replay = await client.next("assistant_message");
		expect(ready).toMatchObject({ busy: true, lastMessageId: 3 });
		expect(replay).toMatchObject({ id: 2, text: "Earlier queued answer" });
		expect(client.received[0]).toEqual(ready);
		expect((await api("/api/v1/status")).body.busy).toBe(true);

		const from = client.received.length;
		hold.resolve();
		expect(await client.next("assistant_message", from)).toMatchObject({ id: 4, text: "Current completed answer" });
	} finally {
		hold.resolve();
		client?.close();
	}
});

test("the authenticated greeting reports live work, and is idle again after restart", async () => {
	const hold = Promise.withResolvers<void>();
	const text = "A controlled chat reply";
	llm.setResponder(() => ({ text: "A completed reply", waitUntil: hold.promise }));
	const running = await start();
	const before = await connect(running.port, token());
	let during: Awaited<ReturnType<typeof connect>> | undefined;
	try {
		expect(await before.next("ready")).toMatchObject({ busy: false, lastMessageId: 0 });
		const accepted = await api("/api/v1/messages", { json: { text } });
		expect(accepted.status).toBe(202);
		await waitFor(() => running.frontBusy, "the front to start a turn");
		during = await connect(running.port, token());
		expect(await during.next("ready")).toMatchObject({ busy: true, lastMessageId: 1 });
		expect((await api("/api/v1/status")).body.busy).toBe(true);

		hold.resolve();
		await during.next("assistant_message");
		await waitFor(() => !running.frontBusy, "the front to finish the controlled reply");
	} finally {
		hold.resolve();
		during?.close();
		before.close();
	}
	await running.stop();
	daemon = undefined;
	const restarted = await start();
	const after = await connect(restarted.port, token());
	try {
		expect(await after.next("ready")).toMatchObject({ busy: false, lastMessageId: 2 });
		expect((await api("/api/v1/status")).body).toMatchObject({ busy: false, lastMessageId: 2 });
		expect(llm.requests.filter((request) => isFront(request) && lastMessageOf(request).text === text)).toHaveLength(1);
	} finally {
		after.close();
	}
});

test("an outbox message after crash recovery is still in history after the next restart", async () => {
	echo();
	const first = await start();
	const client = await connect(first.port, token());
	await client.say("Before the interruption.");
	await first.outbox.flush();
	client.close();
	await first.stop();

	// Simulate being interrupted during the next JSONL write, before its newline.
	writeFileSync(join(dataDir, "timeline.jsonl"), '{"id":3,"role":"assistant","text":"cut off', { flag: "a" });
	const recovered = await start();
	expect((await api("/api/v1/messages")).body.messages).toHaveLength(2);
	const notification = "The export is ready.";
	expect(recovered.outbox.submit({ text: notification, urgent: false })).toBe("queued");
	await recovered.outbox.flush();
	expect(recovered.outbox.pending().map((entry) => entry.text)).toEqual([notification]);

	const watcher = await connect(recovered.port, token());
	expect(await watcher.next("assistant_message")).toMatchObject({ id: 3, text: notification });
	await recovered.outbox.flush();
	expect(recovered.outbox.pending()).toEqual([]);
	watcher.close();
	await recovered.stop();

	// Delivery already drained the outbox: a new client must get the message from history.
	await start();
	expect((await api("/api/v1/messages?after=2")).body).toMatchObject({
		messages: [{ id: 3, role: "assistant", text: notification }],
		hasMore: false,
	});
});

test("a message can be sent over HTTP, and every open client sees both sides of it", async () => {
	echo();
	const running = await start();
	const watcher = await connect(running.port, token());

	const sent = await api("/api/v1/messages", { json: { text: "Sent without a socket" } });
	expect(sent.status).toBe(202);
	expect(sent.body.message).toMatchObject({ id: 1, role: "user", text: "Sent without a socket" });

	expect(await watcher.next("user_message")).toMatchObject({ id: 1, text: "Sent without a socket" });
	expect(await watcher.next("assistant_message")).toMatchObject({ id: 2, text: "Reply to: Sent without a socket" });

	expect((await api("/api/v1/messages", { json: { text: "   " } })).status).toBe(400);
	expect((await api("/api/v1/messages", { json: { message: "wrong field" } })).status).toBe(400);
	expect((await api("/api/v1/messages", { json: { text: "x".repeat(300_000) } })).status).toBe(413);
	watcher.close();
});

test("replies made while nobody was connected are all in the history, and arrive once when a client connects", async () => {
	echo();
	const running = await start();

	await api("/api/v1/messages", { json: { text: "Is anyone there?" } });
	await waitFor(() => running.timeline.lastId === 2, "the first reply to be recorded");
	await api("/api/v1/messages", { json: { text: "Hello?" } });
	await waitFor(() => running.timeline.lastId === 4, "the second reply to be recorded");

	// No client took them, so they still wait to be pushed. The first one holds up the
	// second in that line, and both are already readable.
	expect(running.outbox.pending()).toHaveLength(2);
	expect((await api("/api/v1/status")).body).toMatchObject({ heldMessages: 2, lastMessageId: 4 });
	expect((await api("/api/v1/messages")).body.messages.map((m: any) => [m.id, m.role, m.text])).toEqual([
		[1, "user", "Is anyone there?"],
		[2, "assistant", "Reply to: Is anyone there?"],
		[3, "user", "Hello?"],
		[4, "assistant", "Reply to: Hello?"],
	]);

	const late = await connect(running.port, token());
	await waitFor(() => running.outbox.pending().length === 0, "the messages to be handed over");
	expect(late.received.filter((m) => m.type === "assistant_message")).toMatchObject([
		{ id: 2, text: "Reply to: Is anyone there?" },
		{ id: 4, text: "Reply to: Hello?" },
	]);
	// Handing them over did not record them again.
	expect(running.timeline.lastId).toBe(4);
	late.close();
});

test("a message held for quiet hours enters the history when it is let go, not before", async () => {
	llm.setResponder((request) => {
		if (!isFront(request)) return call("report", { summary: "The backup failed." });
		return { text: "Your backup failed last night." };
	});
	const running = await start({ quietHours: "00:00-23:59" });
	running.triggers.set({ name: "backup-check", kind: "cron", schedule: "0 0 29 2 *", brief: "Check the backup." });
	await running.triggers.fire("backup-check");

	await waitFor(() => running.outbox.pending().length === 1, "the message to be held");
	expect(running.outbox.pending()[0]?.notBefore).toBeDefined();
	// The user is not to be disturbed with it yet, so it is not part of what they saw.
	expect((await api("/api/v1/messages")).body.messages).toEqual([]);
	expect((await api("/api/v1/status")).body).toMatchObject({ heldMessages: 1, lastMessageId: 0 });
});

test("an error the user was shown is part of the history", async () => {
	llm.setResponder(() => ({ stall: true, text: "Hm" }));
	const running = await start({}, { modelSilenceMs: 200 });
	const client = await connect(running.port, token());

	client.send({ type: "user_message", text: "Anyone?" });
	const error = await client.next("error");
	expect(error.id).toBe(2);
	expect((await api("/api/v1/messages")).body.messages.map((m: any) => m.role)).toEqual(["user", "error"]);
	client.close();
});

// ---------- tasks ----------

test("tasks are listed, shown in detail, pushed as they change, and can be stopped", async () => {
	delegating((last) => {
		if (last.role === "user") return { ...call("ask", { question: "Which folder?" }), delayMs: 50 };
		if (last.role === "tool" && last.text.includes("Answer")) return call("report", { summary: "Sorted 12 files." });
		return call("report", { summary: `Sorted into ${last.text}.` });
	});
	const running = await start();
	const client = await connect(running.port, token());

	await client.say("Sort my files.");
	await waitFor(() => running.ledger.get("t1")?.questions.length === 1, "the question");

	const list = await api("/api/v1/tasks");
	expect(list.body.tasks).toHaveLength(1);
	expect(list.body.tasks[0]).toMatchObject({ id: "t1", status: "running", brief: "Brief for: Sort my files.", waiting: true });
	expect(typeof list.body.tasks[0].createdAt).toBe("string");

	// The front session answers, the task goes on and ends.
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		// Answered in the person's turn, so the person's message comes after the answer (M15).
		if (!isFront(request)) return call("report", { summary: `Sorted into ${/^<answer>\n([\s\S]*?)\n<\/answer>/.exec(last.text)?.[1] ?? last.text}.` });
		if (last.role === "tool") return { text: "Answered." };
		if (last.text.includes('type="result"')) return { text: "Finished." };
		return call("reply", { questionId: "q1", text: "Documents" });
	});
	await client.say("Use Documents.");
	await waitFor(() => running.ledger.get("t1")?.status === "done", "the task to finish");

	const detail = await api("/api/v1/tasks/t1");
	expect(detail.body.task).toMatchObject({
		id: "t1",
		status: "done",
		waiting: false,
		summary: "Sorted into Documents.",
		questions: [{ id: "q1", text: "Which folder?", answer: "Documents", answeredBy: "requester", withPersonMessage: true }],
		result: "Sorted into Documents.\n",
	});
	expect(typeof detail.body.task.finishedAt).toBe("string");
	expect((await api("/api/v1/tasks/t99")).status).toBe(404);

	// The client saw the task appear, wait, and end, without asking.
	const pushed = client.received.filter((m): m is Extract<ServerMessage, { type: "task" }> => m.type === "task").map((m) => `${m.task.status}${m.task.waiting ? " waiting" : ""}`);
	expect(pushed[0]).toBe("running");
	expect(pushed).toContain("running waiting");
	expect(pushed[pushed.length - 1]).toBe("done");

	// A task that hangs can be stopped by the user, and only once.
	delegating(() => ({ hang: true }));
	await client.say("Do something endless.");
	await waitFor(() => running.ledger.get("t2")?.status === "running", "the second task");
	expect((await api("/api/v1/tasks/t2/cancel", { method: "POST" })).body).toEqual({ cancelled: true });
	expect(running.ledger.get("t2")).toMatchObject({ status: "failed", failure: "killed: cancelled by the user" });
	expect((await api("/api/v1/tasks/t2/cancel", { method: "POST" })).body).toEqual({ cancelled: false });
	expect((await api("/api/v1/tasks/t99/cancel", { method: "POST" })).status).toBe(404);
	client.close();
});

// ---------- triggers ----------

test("triggers can be made, changed, fired and removed, and a webhook's secret is shown once", async () => {
	delegating(() => call("report", { summary: "Nothing new." }));
	const running = await start();

	const made = await api("/api/v1/triggers/morning-mail", { method: "PUT", json: { kind: "cron", schedule: "30 7 * * *", brief: "Check the inbox." } });
	expect(made.status).toBe(200);
	expect(made.body).toEqual({ trigger: { name: "morning-mail", kind: "cron", schedule: "30 7 * * *", brief: "Check the inbox.", fired: 0, dropped: 0, nextRunAt: running.triggers.nextRunAt("morning-mail") } });

	// What is wrong is said in words a person can act on.
	const badCron = await api("/api/v1/triggers/broken", { method: "PUT", json: { kind: "cron", schedule: "every morning", brief: "x" } });
	expect(badCron.status).toBe(400);
	expect(badCron.body.error).toContain("five-field pattern");
	expect((await api("/api/v1/triggers/broken", { method: "PUT", json: { kind: "daily", brief: "x" } })).status).toBe(400);
	expect((await api("/api/v1/triggers/broken", { method: "PUT", json: { kind: "cron", schedule: "0 9 * * *" } })).status).toBe(400);
	expect((await api("/api/v1/triggers/Not%20A%20Name", { method: "PUT", json: { kind: "cron", schedule: "0 9 * * *", brief: "x" } })).status).toBe(400);

	const hook = await api("/api/v1/triggers/deploy-done", { method: "PUT", json: { kind: "webhook", brief: "Summarise the deploy.", minIntervalMinutes: 0 } });
	expect(hook.status).toBe(200);
	expect(hook.body.path).toBe("/hooks/deploy-done");
	expect(hook.body.secret).toMatch(/^[0-9a-f]{48}$/);

	const list = await api("/api/v1/triggers");
	expect(list.body.triggers.map((trigger: any) => trigger.name)).toEqual(["morning-mail", "deploy-done"]);
	expect(JSON.stringify(list.body)).not.toContain(hook.body.secret);

	// The webhook itself is reached with its own secret, not with the user's token.
	const fired = await fetch(`${base()}/hooks/deploy-done`, { method: "POST", headers: { authorization: `Bearer ${hook.body.secret}` }, body: "deploy 42 finished" });
	expect(fired.status).toBe(202);
	expect(await fired.json()).toEqual({ outcome: "started" });
	expect((await fetch(`${base()}/hooks/deploy-done`, { method: "POST", headers: { authorization: `Bearer ${token()}` }, body: "x" })).status).toBe(404);
	expect((await fetch(`${base()}/hooks/deploy-done`)).status).toBe(405);
	expect((await fetch(`${base()}/hooks/deploy-done?token=${hook.body.secret}`, { method: "POST", body: "x".repeat(300_000) })).status).toBe(413);
	await waitFor(() => running.ledger.list().length === 1 && running.ledger.get("t1")?.status === "done", "the webhook's task");
	expect(running.ledger.get("t1")?.brief).toContain("deploy 42 finished");

	expect((await api("/api/v1/triggers/morning-mail/fire", { method: "POST" })).body).toEqual({ outcome: "started" });
	expect((await api("/api/v1/triggers/nobody/fire", { method: "POST" })).status).toBe(404);
	await waitFor(() => running.ledger.get("t2")?.status === "done", "the fired task");
	expect((await api("/api/v1/tasks/t2")).body.task).toMatchObject({ trigger: "morning-mail" });

	expect((await api("/api/v1/triggers/morning-mail", { method: "DELETE" })).body).toEqual({ removed: true });
	expect((await api("/api/v1/triggers/morning-mail", { method: "DELETE" })).status).toBe(404);
	expect((await api("/api/v1/triggers")).body.triggers.map((trigger: any) => trigger.name)).toEqual(["deploy-done"]);
});

test("saved schedule changes invalidate both connected devices without exposing private webhook keys", async () => {
	delegating(() => call("report", { summary: "Synthetic check complete." }));
	const running = await start();
	const deviceA = await connect(running.port, token());
	const deviceB = await connect(running.port, token());
	const clients = [deviceA, deviceB];
	const from = () => clients.map((client) => client.received.length);
	const event = { type: "triggers_changed" } as const;
	const changes = () => clients.map((client) => client.received.filter((message) => message.type === "triggers_changed").length);
	const expectEvent = async (after: number[]) => {
		for (const [i, client] of clients.entries()) expect(await client.next("triggers_changed", after[i])).toEqual(event);
	};
	const cron = { kind: "cron", schedule: "0 9 31 12 *", timezone: "Pacific/Auckland", brief: "Read synthetic practice notes.", title: "Year-end review" };
	const tmp = join(dataDir, "triggers.json.tmp");
	try {
		expect((await api("/api/v1/triggers")).body).toEqual({ triggers: [] });
		expect((await api("/api/v1/triggers/year-end", { method: "PUT", json: cron, token: null })).status).toBe(401);
		let after = from();
		const created = await api("/api/v1/triggers/year-end", { method: "PUT", json: cron });
		expect(created.status).toBe(200);
		await expectEvent(after);
		const nextRunAt = running.triggers.nextRunAt("year-end");
		expect(nextRunAt).toBeDefined();
		expect((await api("/api/v1/triggers")).body.triggers).toEqual([
			expect.objectContaining({ name: "year-end", timezone: cron.timezone, nextRunAt, fired: 0 }),
		]);

		after = from();
		const hook = await api("/api/v1/triggers/local-hook", { method: "PUT", json: { kind: "webhook", brief: "Read synthetic notes on demand." } });
		expect(hook.status).toBe(200);
		expect(hook.body.secret).toMatch(/^[0-9a-f]{48}$/);
		await expectEvent(after);
		expect(JSON.stringify((await api("/api/v1/triggers")).body)).not.toContain(hook.body.secret);
		expect(JSON.stringify(clients.map((client) => client.received))).not.toContain(hook.body.secret);

		// Force both an edit and a delete to fail before persistence.
		mkdirSync(tmp);
		expect((await api("/api/v1/triggers/year-end", { method: "PUT", json: { ...cron, title: "Not committed" } })).status).toBe(500);
		expect((await api("/api/v1/triggers/year-end", { method: "DELETE" })).status).toBe(500);
		rmSync(tmp, { recursive: true, force: true });
		// Round trips on each socket are a deterministic barrier for earlier invalidations.
		for (const client of clients) {
			const afterList = client.send({ type: "list_triggers" });
			expect((await client.next("triggers", afterList)).triggers.find((trigger) => trigger.name === "year-end"))
				.toMatchObject({ title: "Year-end review", nextRunAt });
		}
		expect(changes()).toEqual([2, 2]);

		after = from();
		expect((await api("/api/v1/triggers/year-end/fire", { method: "POST" })).body).toEqual({ outcome: "started" });
		await expectEvent(after);
		expect((await api("/api/v1/triggers")).body.triggers.find((trigger: any) => trigger.name === "year-end")).toMatchObject({ fired: 1 });

		after = from();
		expect((await api("/api/v1/triggers/year-end", { method: "DELETE" })).body).toEqual({ removed: true });
		await expectEvent(after);
		expect((await api("/api/v1/triggers")).body.triggers.map((trigger: any) => trigger.name)).toEqual(["local-hook"]);
		expect(changes()).toEqual([4, 4]);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
		deviceA.close();
		deviceB.close();
	}
});

// ---------- memory ----------

test("earlier conversations can be listed, searched and read back word for word", async () => {
	// The front session echoes. The handoff writer summarises with pointers to the raw messages.
	llm.setResponder((request) => {
		if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) {
			return { text: "TITLE: Passport and dentist\n\n## Facts and preferences\n- The passport expires in March 2027, renewal planned for February [m1-m2]\n- Dentist appointment on January 9 at 3 pm [m3-m4]" };
		}
		return { text: `Reply to: ${lastMessageOf(request).text}` };
	});
	const running = await start();
	const client = await connect(running.port, token());
	await client.say("My passport expires in March 2027, I want to renew it in February.");
	await client.say("I booked the dentist for January 9 at 3 pm.");
	const session = running.frontSessionId;
	expect((await api("/api/v1/memory/conversations")).body).toEqual({ conversations: [] });
	await running.rotate("test");

	const list = await api("/api/v1/memory/conversations");
	expect(list.body.conversations).toHaveLength(1);
	expect(list.body.conversations[0]).toMatchObject({
		session,
		title: "Passport and dentist",
		messages: 4,
		points: [
			{ text: "The passport expires in March 2027, renewal planned for February", from: 1, to: 2 },
			{ text: "Dentist appointment on January 9 at 3 pm", from: 3, to: 4 },
		],
	});
	expect(Number.isNaN(Date.parse(list.body.conversations[0].endedAt))).toBe(false);

	// A pointer leads to what was actually said.
	const raw = await api(`/api/v1/memory/messages?session=${session}&from=1&to=2`);
	expect(raw.body).toEqual({
		session,
		messages: [
			{ n: 1, role: "user", text: "My passport expires in March 2027, I want to renew it in February.", at: expect.any(String) },
			{ n: 2, role: "assistant", text: "Reply to: My passport expires in March 2027, I want to renew it in February.", at: expect.any(String) },
		],
	});
	expect((await api(`/api/v1/memory/messages?session=${session}&from=3`)).body.messages.map((m: any) => m.n)).toEqual([3]);
	expect((await api("/api/v1/memory/messages?session=nobody&from=1")).status).toBe(404);
	expect((await api(`/api/v1/memory/messages?session=${session}`)).status).toBe(400);
	expect((await api(`/api/v1/memory/messages?session=${session}&from=3&to=1`)).status).toBe(400);

	// The search finds the summary point and the words behind it.
	const found = await api("/api/v1/memory/search?q=passport%20renewal");
	expect(found.status).toBe(200);
	const summaries = found.body.results.filter((hit: any) => hit.kind === "summary");
	const messages = found.body.results.filter((hit: any) => hit.kind === "message");
	expect(summaries[0]).toMatchObject({ text: "The passport expires in March 2027, renewal planned for February", title: "Passport and dentist", session, from: 1, to: 2 });
	expect(messages.some((hit: any) => hit.session === session && hit.n === 1 && hit.role === "user" && hit.text.includes("passport"))).toBe(true);
	expect((await api("/api/v1/memory/search?q=%20")).status).toBe(400);
	expect((await api("/api/v1/memory/search?q=passport&limit=99")).status).toBe(400);
	client.close();
}, 120_000);

test("a memory search returns the conversation the person had, not the background sessions' working notes", async () => {
	// The task brief, the background session's own transcript and the result envelope
	// all mention the passport. Only the user's words and the replies are the person's.
	llm.setResponder((request) => {
		if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) return { text: "TITLE: Passport\n\n## Facts and preferences\n- The passport renewal is being looked into [m1-m2]" };
		const last = lastMessageOf(request);
		if (!isFront(request)) return last.role === "user" ? call("report", { summary: "Passport renewal checklist: photo, old passport, form B." }) : { text: "Reported." };
		if (last.role === "tool") return { text: "I asked someone to look into the passport renewal." };
		if (last.text.includes("<peer_message")) return { text: "The passport renewal steps are ready." };
		return call("delegate", { brief: `Look up the passport renewal steps for: ${last.text}` });
	});
	const running = await start();
	const client = await connect(running.port, token());
	await client.say("How do I do my passport renewal?");
	await waitFor(() => running.ledger.get("t1")?.status === "done", "the task to finish");
	await waitFor(() => client.said().includes("The passport renewal steps are ready."), "the relayed result");
	const front = running.frontSessionId;
	const worker = running.ledger.get("t1")?.assignee;
	expect(worker).toBeString();
	await running.rotate("test");
	const current = running.frontSessionId;
	await client.say("One more thing about the passport renewal.");

	const found = await api("/api/v1/memory/search?q=passport%20renewal%20checklist&limit=30");
	expect(found.status).toBe(200);
	const messages = found.body.results.filter((hit: any) => hit.kind === "message");
	expect(messages.length).toBeGreaterThan(0);
	// Nothing from the background session, and nothing the person never saw.
	expect(messages.filter((hit: any) => hit.session === worker)).toEqual([]);
	expect(messages.every((hit: any) => hit.session === front || hit.session === current)).toBe(true);
	expect(messages.every((hit: any) => hit.role === "user" || hit.role === "assistant")).toBe(true);
	expect(messages.filter((hit: any) => hit.text.startsWith("[tool call") || hit.text.includes("<peer_message"))).toEqual([]);
	// The earlier conversation and the current one are both searched.
	expect(messages.some((hit: any) => hit.session === front && hit.role === "user")).toBe(true);
	expect(messages.some((hit: any) => hit.session === current && hit.role === "user")).toBe(true);
	client.close();
}, 120_000);

test("a refused new conversation says why with a stable code", async () => {
	const running = await start();

	// Nothing has been said yet.
	const empty = await api("/api/v1/session/new", { method: "POST" });
	expect(empty.status).toBe(409);
	expect(empty.body).toMatchObject({ started: false, code: "nothing_to_hand_off" });
	expect(typeof empty.body.reason).toBe("string");

	// The assistant is still answering.
	llm.setResponder(() => ({ text: "Slow answer.", delayMs: 1500 }));
	const client = await connect(running.port, token());
	const answer = client.say("Take your time.");
	await waitFor(() => llm.requests.length >= 1, "the front turn to start");
	const turning = await api("/api/v1/session/new", { method: "POST" });
	expect(turning.status).toBe(409);
	expect(turning.body).toMatchObject({ started: false, code: "turn_in_progress" });
	await answer;

	// A task that reports to this conversation and has not finished does not stop it: it is handed over.
	delegating(() => ({ hang: true }));
	await client.say("Do something endless.");
	await waitFor(() => running.ledger.get("t1")?.status === "running", "the task");
	await waitFor(() => client.said().includes("Started."), "the front turn to end");
	const handed = await api("/api/v1/session/new", { method: "POST" });
	expect(handed.status).toBe(200);
	expect(handed.body).toMatchObject({ started: true });
	expect(running.ledger.get("t1")?.requester).toBe(running.frontSessionId);
	client.close();
});

test("a recurring timezone and its live next run travel through PUT, GET and the channel", async () => {
	echo();
	const running = await start();
	const path = "/api/v1/triggers/zoned";
	const cron = { kind: "cron", schedule: "0 9 * * *", brief: "Check." };
	const made = await api(path, { method: "PUT", json: { ...cron, timezone: "Pacific/Auckland" } });
	expect(made.status).toBe(200);
	expect(made.body.trigger.timezone).toBe("Pacific/Auckland");
	expect(made.body.trigger.nextRunAt).toBe(running.triggers.nextRunAt("zoned"));
	expect(typeof made.body.trigger.nextRunAt).toBe("string");
	expect(made.body.trigger.nextRunAt).toMatch(/T(20|21):00:00\.000Z$/);
	expect((await api("/api/v1/triggers")).body.triggers).toEqual([made.body.trigger]);

	const client = await connect(running.port, token());
	const from = client.send({ type: "list_triggers" });
	expect((await client.next("triggers", from)).triggers).toEqual([made.body.trigger]);
	client.close();

	for (const timezone of [null, 42, "Mars/Olympus", "+13:00"]) {
		const invalid = await api(path, { method: "PUT", json: { ...cron, timezone } });
		expect(invalid.status).toBe(400);
		expect(invalid.body.error).toContain("IANA");
	}
	expect((await api(path, { method: "PUT", json: { kind: "webhook", brief: "Check.", timezone: "UTC" } })).status).toBe(400);
	expect((await api("/api/v1/triggers")).body.triggers[0].timezone).toBe("Pacific/Auckland");
	const replaced = await api(path, { method: "PUT", json: cron });
	expect(replaced.body.trigger).not.toHaveProperty("timezone");
	expect(replaced.body.trigger.nextRunAt).toBe(running.triggers.nextRunAt("zoned"));
});

test("a trigger's title goes in with PUT, comes back from GET and the channel, and a PUT without one clears it", async () => {
	echo();
	const running = await start();
	const brief = "每天早上查一次上海到大阪 12 月 20 日的机票价格，比现在低才告诉用户。";
	const made = await api("/api/v1/triggers/osaka-flights", { method: "PUT", json: { kind: "cron", schedule: "0 8 * * *", brief, title: " 大阪机票降价 " } });
	expect(made.status).toBe(200);
	expect(made.body.trigger).toEqual({ name: "osaka-flights", title: "大阪机票降价", kind: "cron", schedule: "0 8 * * *", brief, fired: 0, dropped: 0, nextRunAt: running.triggers.nextRunAt("osaka-flights") });
	expect((await api("/api/v1/triggers")).body.triggers).toEqual([made.body.trigger]);

	const client = await connect(running.port, token());
	const from = client.send({ type: "list_triggers" });
	expect((await client.next("triggers", from)).triggers).toEqual([made.body.trigger]);
	client.close();

	// Refused in words a person can act on, and nothing changes.
	const long = await api("/api/v1/triggers/osaka-flights", { method: "PUT", json: { kind: "cron", schedule: "0 8 * * *", brief, title: "x".repeat(41) } });
	expect(long.status).toBe(400);
	expect(long.body.error).toContain("at most 40");
	expect((await api("/api/v1/triggers/osaka-flights", { method: "PUT", json: { kind: "cron", schedule: "0 8 * * *", brief, title: 7 } })).status).toBe(400);
	expect((await api("/api/v1/triggers/osaka-flights", { method: "PUT", json: { kind: "cron", schedule: "0 8 * * *", brief, title: "a\nb" } })).status).toBe(400);
	expect((await api("/api/v1/triggers")).body.triggers[0].title).toBe("大阪机票降价");

	// PUT replaces the trigger: without a title it has none.
	const replaced = await api("/api/v1/triggers/osaka-flights", { method: "PUT", json: { kind: "cron", schedule: "0 8 * * *", brief } });
	expect(replaced.body.trigger).not.toHaveProperty("title");
	expect((await api("/api/v1/triggers")).body.triggers[0]).not.toHaveProperty("title");
});

// ---------- the rest ----------

test("notes, the browser and a new conversation are reachable too", async () => {
	echo();
	const running = await start();
	running.notes.edit(0, { action: "append", text: "- Prefers short answers." });
	expect((await api("/api/v1/notes")).body).toEqual({ version: 1, text: "- Prefers short answers.\n" });

	// No browser here: nobody controls one, and it cannot be taken over.
	expect((await api("/api/v1/browser")).body).toEqual({ enabled: false, control: "nobody" });
	expect((await api("/api/v1/browser/takeover", { method: "POST" })).status).toBe(409);
	expect((await api("/api/v1/browser/handback", { method: "POST" })).status).toBe(409);
	expect((await api("/api/v1/status")).body.browser).toEqual({ enabled: false, liveView: false, control: "nobody" });

	// Nothing has been said yet, so there is nothing to hand off.
	const early = await api("/api/v1/session/new", { method: "POST" });
	expect(early.status).toBe(409);
	expect(early.body.started).toBe(false);

	const client = await connect(running.port, token());
	await client.say("Hello");
	const before = running.frontSessionId;
	const fresh = await api("/api/v1/session/new", { method: "POST" });
	expect(fresh.status).toBe(200);
	expect(fresh.body).toEqual({ started: true, previous: "Small talk" });
	expect(running.frontSessionId).not.toBe(before);
	// The history is the user's view. A new conversation does not empty it.
	expect((await api("/api/v1/messages")).body.messages).toHaveLength(2);
	client.close();
});
