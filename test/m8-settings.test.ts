// M8: settings the app changes while the daemon runs. The models, the search model,
// the Telegram bot and quiet hours are saved in <dataDir>/settings.json, win over the
// environment, and take effect without a restart. Secrets go in and never come out.

import { afterEach, beforeEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Config, dataPaths, loadConfig } from "../src/config.ts";
import { type Daemon, NO_MODEL_ANSWER, startDaemon } from "../src/daemon.ts";
import { parseZgModels } from "../src/embedding-models.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { HandoffStore } from "../src/handoff.ts";
import { createZgIndex } from "../src/history-index.ts";
import { scrubKey } from "../src/model-check.ts";
import { resolveSettings } from "../src/settings.ts";
import { SettingsController } from "../src/settings-controller.ts";
import { SettingsStore } from "../src/settings-store.ts";
import { voiceChangeLine } from "../src/voice-settings.ts";
import { type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { type FakeTelegram, startFakeTelegram } from "./support/fake-telegram.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

// Made-up secrets. Each is searched for in everything the daemon shows and writes.
const MAIN_KEY = "test-main-key-0f9e8d7c6b5a";
const OTHER_KEY = "test-other-key-1a2b3c4d5e6f";
const BOT_TOKEN = "555000:AAtestTOKENnotREALabcdefghijk";
const BOT_TOKEN_2 = "555111:BBtestTOKENnotREALabcdefghijk";
const BAD_TOKEN = "555222:CCtestTOKENnotREALabcdefghijk";

let llm: FakeLlm;
let telegram: FakeTelegram;
let dataDir: string;
let daemon: Daemon | undefined;
let logLines: string[];

beforeEach(() => {
	llm = startFakeLlm();
	telegram = startFakeTelegram();
	dataDir = mkdtempSync(join(tmpdir(), "cutiepi-test-"));
	daemon = undefined;
	logLines = [];
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	await telegram.stop();
	rmSync(dataDir, { recursive: true, force: true });
});

async function start(overrides: Partial<Config> = {}) {
	daemon = await startDaemon({ ...testConfig(dataDir, llm), ...overrides }, (line) => logLines.push(line));
	return daemon;
}
/** A daemon started with no model in the environment at all. */
const noModel = (): Partial<Config> => ({ model: { contextWindow: 128_000, maxTokens: 1024 } });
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

// ---------- the store ----------

test("the store writes atomically with mode 0600, reads back what it wrote, and survives a torn file", () => {
	const file = join(dataDir, "settings.json");
	const lines: string[] = [];
	const store = new SettingsStore(file, (line) => lines.push(line));
	expect(store.read()).toEqual({});

	const saved = { models: { main: { baseUrl: "http://x.test/v1", id: "m", apiKey: MAIN_KEY, contextWindow: 4096 }, background: null }, telegram: { token: null, chatId: 42 }, quietHours: "off" };
	store.write(saved);
	expect(statSync(file).mode & 0o777).toBe(0o600);
	expect(new SettingsStore(file).read()).toEqual(saved);
	// Nothing is left behind by the write.
	expect(readdirSync(dataDir)).toEqual(["settings.json"]);

	// A file that was made readable by others is made private again by the next write.
	chmodSync(file, 0o644);
	store.write(saved);
	expect(statSync(file).mode & 0o777).toBe(0o600);

	// A crash in the middle of a hand edit: the environment is used, once said, nothing thrown.
	writeFileSync(file, `{"models": {"main": {"apiKey": "${MAIN_KEY}"`);
	expect(store.read()).toEqual({});
	expect(lines).toHaveLength(1);
	expect(lines[0]).toContain("could not be read");
	expect(lines.join("\n")).not.toContain(MAIN_KEY);

	// Fields of the wrong shape are dropped, the rest is kept.
	writeFileSync(file, JSON.stringify({ models: { main: { id: 7, baseUrl: "http://y.test/v1", maxTokens: -1 } }, quietHours: 3, extra: true }));
	expect(store.read()).toEqual({ models: { main: { baseUrl: "http://y.test/v1" } } });
});

test("a saved value wins over the environment, null clears it, and absent falls back", () => {
	const env = loadConfig({ OPENAI_BASE_URL: "http://env.test/v1", OPENAI_API_KEY: "env-key-123", CUTIEPI_MODEL: "env-model", CUTIEPI_BACKGROUND_MODEL: "env-small", TELEGRAM_BOT_TOKEN: BOT_TOKEN, CUTIEPI_TELEGRAM_CHAT_ID: "42", CUTIEPI_QUIET_HOURS: "22:00-07:00" });
	const plain = resolveSettings(env, {});
	expect(plain.main).toEqual({ baseUrl: "http://env.test/v1", id: "env-model", apiKey: "env-key-123", contextWindow: 128_000, maxTokens: 8192, effort: null, efforts: null, webSearch: "off" });
	expect(plain.background).toMatchObject({ id: "env-small", baseUrl: "http://env.test/v1", apiKey: "env-key-123" });
	expect(plain.telegram).toEqual({ token: BOT_TOKEN, chatId: 42 });
	expect(plain.quietHours).toBe("22:00-07:00");

	const saved = resolveSettings(env, {
		models: { main: { id: "saved-model", apiKey: null }, background: null },
		telegram: { chatId: null },
		quietHours: "off",
		search: { model: "local/bekko-256-int8" },
	});
	expect(saved.main).toEqual({ baseUrl: "http://env.test/v1", id: "saved-model", apiKey: null, contextWindow: 128_000, maxTokens: 8192, effort: null, efforts: null, webSearch: "off" });
	expect(saved.background).toBeNull();
	expect(saved.telegram).toEqual({ token: BOT_TOKEN, chatId: null });
	expect(saved.quietHours).toBe("off");
	expect(saved.searchModel).toBe("local/bekko-256-int8");

	// A daemon with no model in the environment at all loads fine.
	expect(loadConfig({}).model).toEqual({ contextWindow: 128_000, maxTokens: 8192 });
});

test("zg's local embedding models are listed and its remote ones are not", () => {
	const output = [
		"  MODEL                               RUNTIME  INPUT       DIMS  TOKENS  BACKEND",
		"  ----------------------------------  -------  ----------  ----  ------  ---------------",
		"  local/all-minilm-l6-v2              local    text         384     256  transformers",
		"  local/multilingual-e5-small         local    text         384     512  transformers",
		"  qwen/text-embedding-v4              remote   text        1024    8192  qwen",
	].join("\n");
	expect(parseZgModels(output)).toEqual(["local/all-minilm-l6-v2", "local/multilingual-e5-small"]);
});

test("an endpoint quoting part of a wrong key does not get it into the error", () => {
	expect(scrubKey(`Incorrect API key provided: ${MAIN_KEY.slice(0, 8)}***${MAIN_KEY.slice(-4)}.`, MAIN_KEY)).toBe("Incorrect API key provided: [redacted]");
	expect(scrubKey(`key ${MAIN_KEY} refused`, MAIN_KEY)).toBe("key [redacted] refused");
});

// ---------- the API ----------

test("GET shows the settings in effect and no secret; PATCH saves, and secrets never come back or reach a log", async () => {
	echo();
	await start();
	const first = await api("/settings");
	expect(first.status).toBe(200);
	expect(first.body).toMatchObject({
		models: { main: { baseUrl: `${llm.url}/v1`, id: "fake-chat", apiKeySet: true, contextWindow: 128_000, maxTokens: 1024 }, background: null, ready: true },
		search: { model: "local/multilingual-e5-small" },
		telegram: { tokenSet: false, chatId: null, state: "off", waiting: [] },
		quietHours: "off",
	});
	expect(first.body.search.available).toContain("local/multilingual-e5-small");
	expect(first.body.search.available.every((model: string) => model.startsWith("local/"))).toBe(true);
	expect(first.text).not.toContain("fake-key");

	const saved = await patch({ models: { main: { apiKey: MAIN_KEY, maxTokens: 2048 }, background: { id: "fake-small", apiKey: OTHER_KEY } }, quietHours: "23:30-07:00" });
	expect(saved.status).toBe(200);
	expect(saved.body.models).toEqual({
		main: { baseUrl: `${llm.url}/v1`, id: "fake-chat", apiKeySet: true, contextWindow: 128_000, maxTokens: 2048, effort: null, efforts: null, webSearch: "off" },
		background: {
			baseUrl: `${llm.url}/v1`,
			id: "fake-small",
			apiKeySet: true,
			contextWindow: 128_000,
			maxTokens: 2048,
			effort: null,
			efforts: null,
			webSearch: "off",
			inherited: ["baseUrl", "contextWindow", "maxTokens", "effort", "webSearch"],
		},
		checker: null,
		ready: true,
		fallbackEfforts: ["minimal", "low", "medium", "high", "xhigh", "max"],
	});
	expect(saved.body.quietHours).toBe("23:30-07:00");
	const file = dataPaths(dataDir).settingsFile;
	expect(statSync(file).mode & 0o777).toBe(0o600);
	expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ models: { main: { apiKey: MAIN_KEY, maxTokens: 2048 }, background: { id: "fake-small", apiKey: OTHER_KEY } } });

	// The key is used: the next turn carries it, and nothing shows it.
	const client = await connect((daemon as Daemon).port, channelToken(dataDir));
	await client.say("hello");
	expect(frontRequests().at(-1)?.authorization).toBe(`Bearer ${MAIN_KEY}`);
	const again = await api("/settings");
	for (const text of [again.text, saved.text, JSON.stringify(client.received), logLines.join("\n"), everythingWritten()]) {
		expect(text).not.toContain(MAIN_KEY);
		expect(text).not.toContain(OTHER_KEY);
	}
	client.close();

	// Cleared: the key is gone, and so is "ready".
	const cleared = await patch({ models: { main: { apiKey: null } } });
	expect(cleared.body.models.main.apiKeySet).toBe(false);
	expect(cleared.body.models.ready).toBe(false);
	expect(readFileSync(file, "utf8")).not.toContain(MAIN_KEY);
});

test("a wrong value is refused with its field, and nothing is saved", async () => {
	await start();
	await patch({ quietHours: "22:00-06:00" });
	const file = dataPaths(dataDir).settingsFile;
	const before = readFileSync(file, "utf8");

	const cases: Array<[unknown, string]> = [
		[{ models: { main: { baseUrl: "ftp://x.test" } } }, "models.main.baseUrl"],
		[{ models: { main: { baseUrl: `http://user:${MAIN_KEY}@x.test/v1` } } }, "models.main.baseUrl"],
		[{ models: { main: { id: "two words" } } }, "models.main.id"],
		[{ models: { main: { apiKey: 12 } } }, "models.main.apiKey"],
		[{ models: { main: { contextWindow: 10 } } }, "models.main.contextWindow"],
		[{ models: { main: { maxTokens: 1.5 } } }, "models.main.maxTokens"],
		[{ models: { main: { temperature: 1 } } }, "models.main.temperature"],
		[{ models: { background: { apiKey: OTHER_KEY } } }, "models.background.id"],
		[{ search: { model: "qwen/text-embedding-v4" } }, "search.model"],
		[{ search: { model: "local/no-such-model" } }, "search.model"],
		[{ telegram: { token: "not a token" } }, "telegram.token"],
		[{ telegram: { chatId: "42" } }, "telegram.chatId"],
		[{ quietHours: "late" }, "quietHours"],
		[{ quietHours: "off", theme: "dark" }, "theme"],
	];
	for (const [body, field] of cases) {
		const response = await patch(body);
		expect({ field, status: response.status }).toEqual({ field, status: 400 });
		expect(response.body.field).toBe(field);
		expect(typeof response.body.error).toBe("string");
		expect(response.text).not.toContain(MAIN_KEY);
		expect(response.text).not.toContain(OTHER_KEY);
	}
	// A good part next to a bad one is not saved either.
	expect((await patch({ quietHours: "off", telegram: { chatId: "x" } })).status).toBe(400);
	expect(readFileSync(file, "utf8")).toBe(before);
	expect((await api("/settings")).body.quietHours).toBe("22:00-06:00");
	// Nor does it come back with the next change that is good.
	expect((await patch({ telegram: { chatId: 5 } })).body.quietHours).toBe("22:00-06:00");
	expect(JSON.parse(readFileSync(file, "utf8")).quietHours).toBe("22:00-06:00");
	expect((await fetch(`${base()}/api/v1/settings`, { method: "PATCH", headers: { authorization: `Bearer ${channelToken(dataDir)}` }, body: "{" })).status).toBe(400);
	// The settings need the token like everything else.
	expect((await fetch(`${base()}/api/v1/settings`)).status).toBe(401);
});

test("the model test sends one request and says whether it worked, without the key", async () => {
	await start();
	llm.setRequiredKey(MAIN_KEY);

	const good = await api("/settings/models/test", "POST", { which: "main", apiKey: MAIN_KEY });
	expect(good.status).toBe(200);
	expect(good.body.ok).toBe(true);
	expect(typeof good.body.ms).toBe("number");
	const sent = llm.requests.at(-1);
	expect(sent?.body).toMatchObject({ model: "fake-chat", max_tokens: 1 });
	expect(sent?.authorization).toBe(`Bearer ${MAIN_KEY}`);

	// The saved key is wrong for this endpoint.
	const wrong = await api("/settings/models/test", "POST", { which: "main" });
	expect(wrong.body).toMatchObject({ ok: false });
	expect(wrong.body.error).toContain("401");

	const wrongGiven = await api("/settings/models/test", "POST", { which: "background", apiKey: OTHER_KEY });
	expect(wrongGiven.body.ok).toBe(false);
	expect(wrongGiven.text).not.toContain(OTHER_KEY);

	// Nobody listens there.
	const closed = Bun.serve({ port: 0, fetch: () => new Response("") });
	const deadPort = closed.port;
	await closed.stop(true);
	const unreachable = await api("/settings/models/test", "POST", { which: "main", baseUrl: `http://127.0.0.1:${deadPort}/v1`, apiKey: MAIN_KEY });
	expect(unreachable.body.ok).toBe(false);
	expect(unreachable.body.error).toContain("could not reach");
	expect(unreachable.text).not.toContain(MAIN_KEY);

	expect((await api("/settings/models/test", "POST", { which: "side" })).body.field).toBe("which");
	// Nothing was saved by testing.
	expect(existsSync(dataPaths(dataDir).settingsFile)).toBe(false);
	expect(logLines.join("\n")).not.toContain(MAIN_KEY);
});

test("a test of an address on another server never carries the saved key, and never quotes a page of it", async () => {
	await start();
	await patch({ models: { main: { apiKey: MAIN_KEY } } });
	const seen: Array<string | null> = [];
	const other = Bun.serve({
		port: 0,
		fetch: (request) => {
			seen.push(request.headers.get("authorization"));
			return new Response("PRIVATE-PAGE-TEXT of an internal service", { status: 400 });
		},
	});
	try {
		const elsewhere = `http://127.0.0.1:${other.port}/v1`;
		for (const route of ["test", "list", "search-test"]) {
			const refused = await api(`/settings/models/${route}`, "POST", { which: "main", baseUrl: elsewhere });
			expect({ route, status: refused.status, field: refused.body.field }).toEqual({ route, status: 400, field: "apiKey" });
		}
		expect(seen).toEqual([]);
		for (const route of ["test", "list", "search-test"]) {
			const own = await api(`/settings/models/${route}`, "POST", { which: "main", baseUrl: elsewhere, apiKey: OTHER_KEY });
			expect(own.body.ok).toBe(false);
			expect(own.body.error).toContain("HTTP 400");
			expect(own.text).not.toContain("PRIVATE-PAGE-TEXT");
		}
		expect(seen).toEqual([`Bearer ${OTHER_KEY}`, `Bearer ${OTHER_KEY}`, `Bearer ${OTHER_KEY}`]);
		// Another path on the saved server is still the saved address.
		llm.setRequiredKey(MAIN_KEY);
		expect((await api("/settings/models/test", "POST", { which: "main", baseUrl: `${llm.url}/v1/` })).body.ok).toBe(true);
	} finally {
		await other.stop(true);
	}
});

test("an address in the environment is checked like one from the app, without repeating it", () => {
	const good = { OPENAI_BASE_URL: "http://env.test/v1", OPENAI_API_KEY: "env-key-123", CUTIEPI_MODEL: "env-model" };
	for (const name of ["OPENAI_BASE_URL", "CUTIEPI_BACKGROUND_BASE_URL", "CUTIEPI_CHECKER_BASE_URL", "CUTIEPI_VOICE_BASE_URL"]) {
		for (const value of ["llm.internal.test/v1", "ftp://llm.internal.test/v1", "https://user:pass-word-123@llm.internal.test/v1"]) {
			const env = { ...good, CUTIEPI_BACKGROUND_MODEL: "small", CUTIEPI_CHECKER_MODEL: "cheap", [name]: value };
			let message = "";
			try {
				loadConfig(env);
			} catch (error) {
				message = error instanceof Error ? error.message : String(error);
			}
			expect({ name, value, named: message.includes(name) }).toEqual({ name, value, named: true });
			expect(message).not.toContain(value);
		}
	}
	expect(loadConfig({ ...good, CUTIEPI_VOICE_BASE_URL: "https://asr.example.com/v1/" }).voice?.baseUrl).toBe("https://asr.example.com/v1");
});

test("a change that is saved reaches every part, also when one part fails to take it, and a log line never throws", async () => {
	const file = join(dataDir, "settings.json");
	const calls: string[] = [];
	const lines: string[] = [];
	const config = loadConfig({ OPENAI_BASE_URL: "http://env.test/v1", OPENAI_API_KEY: "env-key-123", CUTIEPI_MODEL: "env-model" });
	const controller = new SettingsController(
		// An address that got in without a check (a hand-edited file, an older version) must not stop a later change.
		{ ...config, voice: { baseUrl: "asr.example.com/v1", apiKey: "voice-key-123456" } },
		new SettingsStore(file),
		{
			applyModels: () => void calls.push("models"),
			applySearchModel: () => void calls.push("search"),
			applyQuietHours: () => {
				throw new Error("the outbox is broken");
			},
			applyTelegram: async () => void calls.push("telegram"),
			telegramStatus: () => ({ state: "off", waiting: [] }),
			changed: () => void calls.push("changed"),
			log: (line) => void lines.push(line),
		},
		Promise.resolve([]),
	);
	const result = await controller.update({ quietHours: "22:00-06:00", voice: { language: "en" }, telegram: { chatId: 7 } });
	expect(result.ok).toBe(true);
	expect(calls).toEqual(["telegram", "changed"]);
	expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ quietHours: "22:00-06:00", telegram: { chatId: 7 } });
	expect(lines.join("\n")).toContain("quiet hours could not be applied, though the change is saved: the outbox is broken");
	expect(lines.join("\n")).toContain("speech to text now uses qwen3-asr-flash at an address that is not valid");
	expect(voiceChangeLine({ style: "openai", baseUrl: "not an address", id: "m", apiKey: null, language: null })).toContain("an address that is not valid");
});

test("clients are told when the settings change", async () => {
	await start();
	const client = await connect((daemon as Daemon).port, channelToken(dataDir));
	const from = client.received.length;
	await patch({ quietHours: "21:00-06:00" });
	expect(await client.next("settings", from)).toEqual({ type: "settings" });
	client.close();
});

// ---------- applied while running ----------

test("a new model takes over the conversation at the next turn, never in the middle of one", async () => {
	// Each user message gets one tool call and then an answer: two requests per turn.
	let holdFirst = false;
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (last.role === "tool") return { text: `Done with ${request.body.model}` };
		return { toolCalls: [{ name: "tasks", args: {} }], ...(holdFirst ? { delayMs: 600 } : {}) };
	});
	await start();
	const client = await connect((daemon as Daemon).port, channelToken(dataDir));
	expect(await client.say("one")).toBe("Done with fake-chat");

	// Changed while a turn is under way: that turn ends on the model it began with.
	holdFirst = true;
	const from = client.received.length;
	client.send({ type: "user_message", text: "two" });
	await waitFor(() => frontRequests().length === 3, "the turn to start");
	const saved = await patch({ models: { main: { id: "fake-chat-2", apiKey: MAIN_KEY } } });
	expect(saved.status).toBe(200);
	expect((await client.next("assistant_message", from)).text).toBe("Done with fake-chat");
	holdFirst = false;

	expect(await client.say("three")).toBe("Done with fake-chat-2");
	const models = frontRequests().map((request) => request.body.model);
	expect(models).toEqual(["fake-chat", "fake-chat", "fake-chat", "fake-chat", "fake-chat-2", "fake-chat-2"]);
	expect(frontRequests().at(-1)?.authorization).toBe(`Bearer ${MAIN_KEY}`);
	// The model the session is told about in its prompt changed with it.
	expect(systemPromptOf(frontRequests().at(-1) as RecordedRequest)).toContain("fake-chat-2");

	// Changed while idle: the session moves at once, before anyone writes.
	await patch({ models: { main: { id: "fake-chat-3" } } });
	await waitFor(() => logLines.includes("front session now runs on fake-chat-3"), "the front session to move");
	expect(await client.say("four")).toBe("Done with fake-chat-3");
	client.close();
});

test("background sessions started after a change use the new background model", async () => {
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (!isFront(request)) return last.role === "user" ? { toolCalls: [{ name: "report", args: { summary: "done" } }] } : { text: "ok" };
		if (last.role === "tool") return { text: "Started." };
		if (last.text.includes("<peer_message")) return { text: "Finished." };
		return { toolCalls: [{ name: "delegate", args: { brief: "Do it." } }] };
	});
	await start();
	await patch({ models: { background: { id: "fake-small", apiKey: OTHER_KEY } } });
	const client = await connect((daemon as Daemon).port, channelToken(dataDir));
	await client.say("please do it");
	await waitFor(() => llm.requests.some((request) => !isFront(request)), "the background session's request");
	const worker = llm.requests.find((request) => !isFront(request));
	expect(worker?.body.model).toBe("fake-small");
	expect(worker?.authorization).toBe(`Bearer ${OTHER_KEY}`);
	// The front session stayed where it was.
	expect(frontRequests().every((request) => request.body.model === "fake-chat")).toBe(true);
	await waitFor(() => (daemon as Daemon).ledger.list().every((task) => task.status !== "running"), "the task to end");
	client.close();
});

test("the daemon starts with no model, says so plainly, and works once one is saved", async () => {
	echo();
	const running = await start(noModel());
	const settings = await api("/settings");
	expect(settings.body.models).toMatchObject({ main: { baseUrl: null, id: null, apiKeySet: false }, ready: false });
	expect(logLines.some((line) => line.includes("no model is configured yet"))).toBe(true);

	const client = await connect(running.port, channelToken(dataDir));
	const from = client.received.length;
	client.send({ type: "user_message", text: "hello?" });
	const answer = await client.next("error", from);
	expect(answer.message).toBe(NO_MODEL_ANSWER);
	await Bun.sleep(200);
	// One answer, no model call, nothing waiting.
	expect(client.received.slice(from).filter((message) => message.type === "error")).toHaveLength(1);
	expect(llm.requests).toEqual([]);
	expect(running.outbox.pending()).toEqual([]);
	expect(running.frontBusy).toBe(false);
	// The history shows what the person saw.
	expect((await api("/messages")).body.messages.map((message: { role: string }) => message.role)).toEqual(["user", "error"]);
	// A trigger cannot start a task either.
	await api("/triggers/check", "PUT", { kind: "cron", schedule: "0 9 * * *", brief: "Check." });
	expect((await api("/triggers/check/fire", "POST")).body.outcome).not.toBe("started");

	const saved = await patch({ models: { main: { baseUrl: `${llm.url}/v1`, id: "fake-chat", apiKey: MAIN_KEY } } });
	expect(saved.body.models.ready).toBe(true);
	expect(await client.say("now?")).toBe("Reply to: now?");
	expect(llm.requests).toHaveLength(1);
	expect(llm.requests[0]?.body.model).toBe("fake-chat");
	client.close();

	// After a restart the saved model is still there.
	await running.stop();
	daemon = undefined;
	await start(noModel());
	expect((await api("/settings")).body.models.ready).toBe(true);
});

test("a torn settings file falls back to the environment and the daemon starts", async () => {
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(dataPaths(dataDir).settingsFile, '{"quietHours": "22:00-0');
	echo();
	await start();
	expect(logLines.filter((line) => line.includes("could not be read"))).toHaveLength(1);
	expect((await api("/settings")).body).toMatchObject({ quietHours: "off", models: { ready: true } });
	// The next save replaces the torn file.
	await patch({ quietHours: "22:00-06:00" });
	expect(JSON.parse(readFileSync(dataPaths(dataDir).settingsFile, "utf8"))).toEqual({ quietHours: "22:00-06:00" });
});

test("new quiet hours hold the next message that nobody asked for", async () => {
	const running = await start();
	expect(running.outbox.submit({ text: "Before the change.", urgent: false, key: "a" })).toBe("queued");
	const now = new Date();
	const clock = (offsetMinutes: number) => {
		const at = new Date(now.getTime() + offsetMinutes * 60_000);
		return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
	};
	await patch({ quietHours: `${clock(-30)}-${clock(30)}` });
	expect(running.outbox.submit({ text: "After the change.", urgent: false, key: "b" })).toBe("held");
	await patch({ quietHours: "off" });
	expect(running.outbox.submit({ text: "Quiet hours are off.", urgent: false, key: "c" })).toBe("queued");
});

test("a saved quiet-hours zone controls the next outbox entry and survives restart without moving older entries", async () => {
	try {
		setSystemTime(new Date("2026-12-14T11:30:00.000Z")); // 00:30 tomorrow in Auckland, 11:30 in UTC.
		const first = await start();
		expect((await api("/settings")).body.quietHoursTimezone).toBeNull();
		const saved = await patch({ quietHours: "23:00-08:00", quietHoursTimezone: " Pacific/Auckland " });
		expect(saved.status).toBe(200);
		expect(saved.body).toMatchObject({ quietHours: "23:00-08:00", quietHoursTimezone: "Pacific/Auckland" });
		const file = dataPaths(dataDir).settingsFile;
		const bytes = readFileSync(file, "utf8");
		const bad = await patch({ quietHours: "off", quietHoursTimezone: "+13:00" });
		expect(bad.status).toBe(400);
		expect(bad.body.field).toBe("quietHoursTimezone");
		expect(readFileSync(file, "utf8")).toBe(bytes);
		expect((await patch({ quietHours: "23:00-08:00" })).body.quietHoursTimezone).toBe("Pacific/Auckland");
		expect(first.outbox.submit({ text: "Auckland overnight", urgent: false, key: "first" })).toBe("held");
		expect(first.outbox.pending()).toMatchObject([{ text: "Auckland overnight", notBefore: "2026-12-14T19:00:00.000Z" }]);
		await first.stop();
		daemon = undefined;

		const second = await start();
		expect((await api("/settings")).body.quietHoursTimezone).toBe("Pacific/Auckland");
		expect(second.outbox.submit({ text: "Auckland after restart", urgent: false, key: "second" })).toBe("held");
		expect((await patch({ quietHoursTimezone: "UTC" })).body.quietHoursTimezone).toBe("UTC");
		expect(second.outbox.submit({ text: "UTC daytime", urgent: false, key: "third" })).toBe("queued");
		await second.outbox.flush();
		expect(second.outbox.pending().filter((entry) => entry.notBefore)).toMatchObject([
			{ text: "Auckland overnight", notBefore: "2026-12-14T19:00:00.000Z" },
			{ text: "Auckland after restart", notBefore: "2026-12-14T19:00:00.000Z" },
		]);
		const cleared = await patch({ quietHoursTimezone: null });
		expect(cleared.status).toBe(200);
		expect(cleared.body).toMatchObject({ quietHours: "23:00-08:00", quietHoursTimezone: null });
		expect(JSON.parse(readFileSync(file, "utf8"))).not.toHaveProperty("quietHoursTimezone");
	} finally {
		setSystemTime();
	}
});

test("a new search model is used by the next search, and the index is rebuilt with it", async () => {
	echo();
	const running = await start();
	const client = await connect(running.port, channelToken(dataDir));
	await client.say("The plumber comes on Tuesday.");
	client.close();
	const modelFile = join(dataPaths(dataDir).searchDir, "embedding-model");
	expect((await api("/memory/search?q=plumber")).status).toBe(200);
	expect(readFileSync(modelFile, "utf8").trim()).toBe("local/multilingual-e5-small");

	expect((await patch({ search: { model: "local/bekko-256-int8" } })).body.search.model).toBe("local/bekko-256-int8");
	expect((await api("/memory/search?q=plumber")).status).toBe(200);
	expect(readFileSync(modelFile, "utf8").trim()).toBe("local/bekko-256-int8");
}, 300_000);

test("the index reads the embedding model on every update", async () => {
	// A stand-in for zg that records how it was called and makes an empty index.
	const bin = join(dataDir, "zg-stand-in");
	const calls = join(dataDir, "zg-calls");
	writeFileSync(bin, `#!/bin/sh\necho "$@" >> '${calls}'\nmkdir -p .zvec-grep\n`, { mode: 0o755 });
	const handoffs = new HandoffStore(join(dataDir, "handoffs"));
	handoffs.save({ session: "s1", transcript: "", created: "2026-12-12T00:00:00.000Z", messages: 1, title: "T", body: "- A point. [m1]" });
	let model = "local/multilingual-e5-small";
	const index = createZgIndex({ dir: join(dataDir, "search"), sessionsDir: join(dataDir, "sessions"), handoffs, bin, embedding: () => model });
	mkdirSync(join(dataDir, "sessions"), { recursive: true });
	await index.refresh();
	model = "local/bekko-256-int8";
	await index.refresh();
	expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual([
		"--index --embedding local/multilingual-e5-small",
		"--index --rebuild --embedding local/bekko-256-int8",
	]);
});

// ---------- Telegram ----------

test("a token starts the bot, a chat that writes waits to be bound, and once bound it is served", async () => {
	echo();
	const running = await start({ telegram: { apiRoot: telegram.url } });
	const client = await connect(running.port, channelToken(dataDir));
	expect((await api("/settings")).body.telegram).toMatchObject({ tokenSet: false, state: "off" });

	let from = client.received.length;
	const set = await patch({ telegram: { token: BOT_TOKEN } });
	expect(set.body.telegram).toMatchObject({ tokenSet: true, chatId: null });
	expect(set.text).not.toContain(BOT_TOKEN);
	expect((await waitForState("running")).bot).toBe("bot_555000");
	// "starting", then "running", each pushed to the clients.
	await waitFor(() => client.received.slice(from).filter((message) => message.type === "settings").length >= 2, "the state change to be pushed");

	// Strangers get no answer, and the newest of them is first in the list.
	from = client.received.length;
	telegram.push(71, "hi", "Ada");
	telegram.push(72, "hello", "Bob");
	await waitFor(() => logLines.filter((line) => line.includes("ignored a message")).length === 2, "both messages");
	await client.next("settings", from);
	const waiting = (await api("/settings")).body.telegram.waiting as Array<{ chatId: number; name: string; at: string }>;
	expect(waiting.map((entry) => [entry.chatId, entry.name])).toEqual([
		[72, "Bob"],
		[71, "Ada"],
	]);
	expect(Number.isNaN(Date.parse(waiting[0]?.at ?? ""))).toBe(false);
	expect(telegram.sent).toEqual([]);
	expect(llm.requests).toEqual([]);

	// Binding: the chosen chat leaves the list and is served from now on.
	const bound = await patch({ telegram: { chatId: 71 } });
	expect(bound.body.telegram.chatId).toBe(71);
	expect(bound.body.telegram.waiting.map((entry: { chatId: number }) => entry.chatId)).toEqual([72]);
	telegram.push(71, "are you there?", "Ada");
	await waitFor(() => telegram.sent.length === 1, "the reply on Telegram");
	expect(telegram.sent[0]).toEqual({ chatId: 71, text: "Reply to: are you there?" });
	telegram.push(72, "me too", "Bob");
	await waitFor(() => logLines.filter((line) => line.includes("ignored a message from chat 72")).length === 2, "the second stranger message");
	expect(telegram.sent.every((message) => message.chatId === 71)).toBe(true);
	// Once a chat is bound, nobody else is added to the list.
	expect((await api("/settings")).body.telegram.waiting.map((entry: { chatId: number }) => entry.chatId)).toEqual([72]);

	for (const text of [logLines.join("\n"), JSON.stringify(client.received), everythingWritten()]) expect(text).not.toContain(BOT_TOKEN);
	client.close();
});

async function waitForState(state: string, timeoutMs = 10_000): Promise<Record<string, any>> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const view = (await api("/settings")).body.telegram as Record<string, any>;
		if (view.state === state) return view;
		if (Date.now() > deadline) throw new Error(`telegram never reached ${state}: ${JSON.stringify(view)}`);
		await Bun.sleep(20);
	}
}

test("changing the token restarts the bot, a bad one ends in error, and clearing it stops the bot", async () => {
	echo();
	await start({ telegram: { token: BOT_TOKEN, chatId: 42, apiRoot: telegram.url } });
	await waitForState("running");

	// Another token: the old bot stops asking Telegram, the new one starts.
	await patch({ telegram: { token: BOT_TOKEN_2 } });
	expect((await waitForState("running")).bot).toBe("bot_555111");
	await Bun.sleep(100);
	const oldCalls = telegram.calls.filter((call) => call.token === BOT_TOKEN).length;
	await Bun.sleep(300);
	expect(telegram.calls.filter((call) => call.token === BOT_TOKEN).length).toBe(oldCalls);
	telegram.push(42, "still here?");
	await waitFor(() => telegram.sent.length === 1, "the reply through the new bot");
	expect(telegram.calls.filter((call) => call.method === "sendMessage").every((call) => call.token === BOT_TOKEN_2)).toBe(true);

	// A token Telegram does not accept: an error the person can read, no crash, no token in it.
	telegram.revoked.add(BAD_TOKEN);
	await patch({ telegram: { token: BAD_TOKEN } });
	const failed = await waitForState("error");
	expect(failed.error).toContain("did not accept the bot token");
	expect(JSON.stringify(failed)).not.toContain(BAD_TOKEN);
	// Messages go to the app while Telegram is down.
	expect((await api("/status")).status).toBe(200);

	// Cleared: off, and nothing asks Telegram any more.
	const cleared = await patch({ telegram: { token: null } });
	expect(cleared.body.telegram).toMatchObject({ tokenSet: false, state: "off" });
	await Bun.sleep(100);
	const count = telegram.calls.length;
	await Bun.sleep(300);
	expect(telegram.calls.length).toBe(count);
	for (const text of [logLines.join("\n"), everythingWritten()]) {
		expect(text).not.toContain(BOT_TOKEN);
		expect(text).not.toContain(BOT_TOKEN_2);
		expect(text).not.toContain(BAD_TOKEN);
	}
});
