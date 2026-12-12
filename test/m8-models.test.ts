// Settings > Models, the second part: listing the models an endpoint offers, and the
// thinking effort of each model (stored, checked, sent by the front session from its
// next turn and by background sessions started afterwards, and by the model test).

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dataPaths } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { MAX_LISTED_MODELS, parseModelList } from "../src/model-list.ts";
import { type FakeLlm, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

// Made-up secrets. Each is searched for in everything the daemon shows and writes.
const MAIN_KEY = "test-main-key-0f9e8d7c6b5a";
const OTHER_KEY = "test-other-key-1a2b3c4d5e6f";

let llm: FakeLlm;
let dataDir: string;
let daemon: Daemon | undefined;
let logLines: string[];

beforeEach(() => {
	llm = startFakeLlm();
	dataDir = mkdtempSync(join(tmpdir(), "cutiepi-test-"));
	daemon = undefined;
	logLines = [];
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dataDir, { recursive: true, force: true });
});

async function start() {
	daemon = await startDaemon(testConfig(dataDir, llm), (line) => logLines.push(line));
	return daemon;
}
const base = () => `http://127.0.0.1:${(daemon as Daemon).port}`;

async function api(path: string, method = "GET", json?: unknown) {
	const response = await fetch(`${base()}/api/v1${path}`, {
		method,
		headers: { authorization: `Bearer ${channelToken(dataDir)}`, ...(json === undefined ? {} : { "content-type": "application/json" }) },
		...(json === undefined ? {} : { body: JSON.stringify(json) }),
	});
	const text = await response.text();
	return { status: response.status, text, body: JSON.parse(text) as Record<string, any> };
}
const patch = (json: unknown) => api("/settings", "PATCH", json);
const list = (json: unknown) => api("/settings/models/list", "POST", json);

const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
const frontRequests = () => llm.requests.filter(isFront);
const echo = () => llm.setResponder((request) => ({ text: `Reply to: ${lastMessageOf(request).text}` }));

/** Every file under the data directory except the settings file itself, as one text. */
function everythingWritten(): string {
	const parts: string[] = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const path = join(dir, name);
			if (statSync(path).isDirectory()) walk(path);
			else if (path !== dataPaths(dataDir).settingsFile) parts.push(readFileSync(path, "utf8"));
		}
	};
	walk(dataDir);
	return parts.join("\n");
}

async function deadAddress(): Promise<string> {
	const closed = Bun.serve({ port: 0, fetch: () => new Response("") });
	const port = closed.port;
	await closed.stop(true);
	return `http://127.0.0.1:${port}/v1`;
}

// ---------- the model list ----------

test("the model list is the endpoint's, sorted by id, with the unsaved key and the background model's fallback", async () => {
	await start();
	llm.setRequiredKey(MAIN_KEY);
	llm.setModelList({
		object: "list",
		data: [
			{ id: "zeta-model", object: "model" },
			{ id: "alpha-model", object: "model", display_name: "Alpha" },
			{ id: "mid-model", object: "model" },
			{ id: "alpha-model", object: "model" },
			{ id: "has space" },
			{ object: "model" },
			7,
		],
	});

	// The key typed in the form, not yet saved, is used for this call.
	const listed = await list({ which: "main", apiKey: MAIN_KEY });
	expect(listed.status).toBe(200);
	expect(listed.body).toEqual({ ok: true, models: [{ id: "alpha-model", name: "Alpha" }, { id: "mid-model" }, { id: "zeta-model" }] });
	expect(llm.modelListCalls.at(-1)).toBe(`Bearer ${MAIN_KEY}`);

	// The saved key: the environment's, which this endpoint refuses.
	const saved = await list({ which: "main" });
	expect(saved.body.ok).toBe(false);
	expect(saved.body.error).toContain("refused the API key (HTTP 401)");
	expect(llm.modelListCalls.at(-1)).toBe("Bearer fake-key");

	// A background model of its own with a key of its own uses that key...
	await patch({ models: { main: { apiKey: MAIN_KEY }, background: { id: "fake-small", apiKey: OTHER_KEY } } });
	expect((await list({ which: "background" })).body.ok).toBe(false);
	expect(llm.modelListCalls.at(-1)).toBe(`Bearer ${OTHER_KEY}`);
	// ...and without one, the main model's.
	await patch({ models: { background: { apiKey: null } } });
	expect((await list({ which: "background" })).body.ok).toBe(true);
	expect(llm.modelListCalls.at(-1)).toBe(`Bearer ${MAIN_KEY}`);
	// Running on the main model, it is the main model.
	await patch({ models: { background: null } });
	expect((await list({ which: "background" })).body.ok).toBe(true);
	expect(llm.modelListCalls.at(-1)).toBe(`Bearer ${MAIN_KEY}`);
});

test("a wrong key, an unreachable endpoint and odd answers fail plainly, and the key is never in an error or a log", async () => {
	await start();
	llm.setRequiredKey(MAIN_KEY);

	// The endpoint quotes part of the wrong key; the error does not.
	const wrong = await list({ which: "main", apiKey: OTHER_KEY });
	expect(wrong.status).toBe(200);
	expect(wrong.body.ok).toBe(false);
	expect(wrong.body.error).toContain("HTTP 401");
	expect(wrong.text).not.toContain(OTHER_KEY.slice(0, 8));
	expect(wrong.text).not.toContain(OTHER_KEY.slice(-4));

	const unreachable = await list({ which: "main", baseUrl: await deadAddress(), apiKey: MAIN_KEY });
	expect(unreachable.body.ok).toBe(false);
	expect(unreachable.body.error).toContain("could not reach the endpoint");

	const odd: Array<[unknown, number, string]> = [
		["<html>not here</html>", 200, "not JSON"],
		[{ result: [] }, 200, "did not answer with a model list"],
		[{ data: [] }, 200, "lists no models"],
		[{ error: { message: "no such route" } }, 404, "HTTP 404"],
	];
	for (const [body, status, expected] of odd) {
		llm.setModelList(body, status);
		const answer = await list({ which: "main", apiKey: MAIN_KEY });
		expect({ body, ok: answer.body.ok }).toEqual({ body, ok: false });
		expect(answer.body.error).toContain(expected);
	}

	// Other shapes endpoints use: a bare array of objects or of names, and `models` with names.
	llm.setModelList([{ id: "b-model" }, { id: "a-model" }]);
	expect((await list({ which: "main", apiKey: MAIN_KEY })).body.models).toEqual([{ id: "a-model" }, { id: "b-model" }]);
	llm.setModelList(["two", "one"]);
	expect((await list({ which: "main", apiKey: MAIN_KEY })).body.models).toEqual([{ id: "one" }, { id: "two" }]);
	llm.setModelList({ models: [{ name: "local:7b", model: "local:7b" }] });
	expect((await list({ which: "main", apiKey: MAIN_KEY })).body.models).toEqual([{ id: "local:7b" }]);
	// A list longer than the cap is cut.
	llm.setModelList({ data: Array.from({ length: MAX_LISTED_MODELS + 50 }, (_, i) => ({ id: `m-${String(i).padStart(5, "0")}` })) });
	const long = await list({ which: "main", apiKey: MAIN_KEY });
	expect(long.body.models).toHaveLength(MAX_LISTED_MODELS);
	expect(long.body.models[0]).toEqual({ id: "m-00000" });

	// A body that is not valid is refused by its field, as the model test does.
	const cases: Array<[unknown, string]> = [
		[{ which: "side" }, "which"],
		[{ which: "main", id: "fake-chat" }, "id"],
		[{ which: "main", baseUrl: "ftp://x.test" }, "baseUrl"],
		[{ which: "main", apiKey: 12 }, "apiKey"],
		[[], ""],
	];
	for (const [body, field] of cases) {
		const answer = await list(body);
		expect({ field, status: answer.status }).toEqual({ field, status: 400 });
		expect(answer.body.field).toBe(field);
	}
	const notJson = await fetch(`${base()}/api/v1/settings/models/list`, { method: "POST", headers: { authorization: `Bearer ${channelToken(dataDir)}` }, body: "{" });
	expect(notJson.status).toBe(400);
	expect((await fetch(`${base()}/api/v1/settings/models/list`, { method: "POST" })).status).toBe(401);

	for (const text of [logLines.join("\n"), everythingWritten()]) {
		expect(text).not.toContain(MAIN_KEY);
		expect(text).not.toContain(OTHER_KEY);
	}
});

test("the list parser keeps one entry per id and drops what cannot be a model name", () => {
	expect(parseModelList({ data: [{ id: "x", name: "x" }, { id: "x", name: "Other" }, { id: "" }, { id: "y".repeat(201) }] })).toEqual([{ id: "x" }]);
	expect(parseModelList({ data: "nope" })).toBeUndefined();
	expect(parseModelList(null)).toBeUndefined();
});

// ---------- the effort ----------

test("the effort is stored, shown, checked against Pi's levels, cleared by null, and inherited by the background model", async () => {
	await start();
	const first = await api("/settings");
	expect(first.body.models.efforts).toEqual(["minimal", "low", "medium", "high", "xhigh", "max"]);
	expect(first.body.models.main.effort).toBeNull();

	const set = await patch({ models: { main: { effort: "high" } } });
	expect(set.status).toBe(200);
	expect(set.body.models.main.effort).toBe("high");
	expect(JSON.parse(readFileSync(dataPaths(dataDir).settingsFile, "utf8")).models.main.effort).toBe("high");

	for (const effort of ["off", "huge", "HIGH", 3, ""]) {
		const refused = await patch({ models: { main: { effort } } });
		expect({ effort, status: refused.status, field: refused.body.field }).toEqual({ effort, status: 400, field: "models.main.effort" });
	}
	expect((await api("/settings")).body.models.main.effort).toBe("high");

	// A background model of its own takes the main model's effort until it has its own.
	const inherited = await patch({ models: { background: { id: "fake-small" } } });
	expect(inherited.body.models.background.effort).toBe("high");
	const own = await patch({ models: { background: { effort: "low" } } });
	expect(own.body.models.background.effort).toBe("low");
	expect((await patch({ models: { background: { effort: "max" } } })).body.models.background.effort).toBe("max");
	expect((await patch({ models: { background: { effort: null } } })).body.models.background.effort).toBe("high");

	const cleared = await patch({ models: { main: { effort: null } } });
	expect(cleared.body.models.main.effort).toBeNull();
	expect(cleared.body.models.background.effort).toBeNull();
	expect(logLines).toContain("settings: the model is now fake-chat (effort high), background tasks use fake-small (effort low)");
});

test("the front session sends the effort from its next turn, a restart keeps it, and null stops it", async () => {
	echo();
	const running = await start();
	let client = await connect(running.port, channelToken(dataDir));
	await client.say("one");
	expect(frontRequests().at(-1)?.body).not.toHaveProperty("reasoning_effort");

	const moves = () => logLines.filter((line) => line === "front session now runs on fake-chat").length;
	let before = moves();
	await patch({ models: { main: { effort: "high" } } });
	await waitFor(() => moves() > before, "the front session to take the effort");
	await client.say("two");
	expect(frontRequests().at(-1)?.body).toMatchObject({ model: "fake-chat", reasoning_effort: "high" });

	// xhigh and max are sent as they are, not lowered to high.
	before = moves();
	await patch({ models: { main: { effort: "xhigh" } } });
	await waitFor(() => moves() > before, "the front session to take xhigh");
	await client.say("three");
	expect(frontRequests().at(-1)?.body.reasoning_effort).toBe("xhigh");
	client.close();

	// After a restart the front session is created with the saved effort.
	await running.stop();
	daemon = undefined;
	const again = await start();
	client = await connect(again.port, channelToken(dataDir));
	await client.say("four");
	expect(frontRequests().at(-1)?.body.reasoning_effort).toBe("xhigh");

	before = moves();
	await patch({ models: { main: { effort: null } } });
	await waitFor(() => moves() > before, "the front session to drop the effort");
	await client.say("five");
	expect(frontRequests().at(-1)?.body).not.toHaveProperty("reasoning_effort");
	client.close();
});

test("a background session started after a change sends the effort, the main model's when it has none of its own", async () => {
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (!isFront(request)) return last.role === "user" ? { toolCalls: [{ name: "report", args: { summary: "done" } }] } : { text: "ok" };
		if (last.role === "tool") return { text: "Started." };
		if (last.text.includes("<peer_message")) return { text: "Finished." };
		return { toolCalls: [{ name: "delegate", args: { brief: "Do it." } }] };
	});
	const running = await start();
	const client = await connect(running.port, channelToken(dataDir));
	const workers = () => llm.requests.filter((request) => !isFront(request));
	const delegateOnce = async (text: string) => {
		const count = workers().length;
		await client.say(text);
		await waitFor(() => workers().length > count, "the background session's request");
		await waitFor(() => running.ledger.list().every((task) => task.status !== "running"), "the task to end");
		return workers()[count] as RecordedRequest;
	};

	await patch({ models: { main: { effort: "medium" }, background: { id: "fake-small" } } });
	const inherited = await delegateOnce("first job");
	expect(inherited.body).toMatchObject({ model: "fake-small", reasoning_effort: "medium" });

	await patch({ models: { background: { effort: "low" } } });
	const own = await delegateOnce("second job");
	expect(own.body).toMatchObject({ model: "fake-small", reasoning_effort: "low" });

	await patch({ models: { main: { effort: null }, background: { effort: null } } });
	const none = await delegateOnce("third job");
	expect(none.body).not.toHaveProperty("reasoning_effort");
	client.close();
});

test("the model test sends the effort, so an endpoint that refuses it says so there", async () => {
	await start();
	llm.setResponder((request) =>
		request.body.reasoning_effort === "max" ? { refuse: { status: 400, message: "Unsupported value: 'reasoning_effort' does not support 'max' with this model." } } : undefined,
	);
	await patch({ models: { main: { effort: "high" } } });

	const saved = await api("/settings/models/test", "POST", { which: "main" });
	expect(saved.body.ok).toBe(true);
	expect(llm.requests.at(-1)?.body).toMatchObject({ model: "fake-chat", reasoning_effort: "high", max_completion_tokens: 1 });
	expect(llm.requests.at(-1)?.body).not.toHaveProperty("max_tokens");

	// An effort typed in the form, not yet saved, replaces the saved one for the test.
	const refused = await api("/settings/models/test", "POST", { which: "main", effort: "max" });
	expect(refused.body.ok).toBe(false);
	expect(refused.body.error).toContain("HTTP 400");
	expect(refused.body.error).toContain("does not support 'max'");

	// null tests without one: the request is what it was before efforts existed.
	expect((await api("/settings/models/test", "POST", { which: "main", effort: null })).body.ok).toBe(true);
	expect(llm.requests.at(-1)?.body).toMatchObject({ max_tokens: 1 });
	expect(llm.requests.at(-1)?.body).not.toHaveProperty("reasoning_effort");

	// The background model's test takes the main model's effort.
	await api("/settings/models/test", "POST", { which: "background" });
	expect(llm.requests.at(-1)?.body.reasoning_effort).toBe("high");

	const invalid = await api("/settings/models/test", "POST", { which: "main", effort: "loud" });
	expect(invalid.status).toBe(400);
	expect(invalid.body.field).toBe("effort");
});
