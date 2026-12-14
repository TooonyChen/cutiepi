// Follow-up checks run on a model of their own (models.checker), which follows the background
// model where it has nothing of its own, and the background model follows the main model.
// A check started after a change uses the new model; a running check keeps its own.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Config, loadConfig } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { CHECKER_SYSTEM_PROMPT, checkerTools } from "../src/followup-checker.ts";
import { DEFAULT_FOLLOWUP_LIMITS } from "../src/followup-runner.ts";
import { applySettingsPatch, modelConfigIn, resolveSettings, searchTarget, settingsView } from "../src/settings.ts";
import { cleanSettings } from "../src/settings-store.ts";
import { conversationOf, type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf, toolNamesOf } from "./support/fake-llm.ts";
import { channelToken, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

const CHECKER_KEY = "tk-Chk7Zr2Lx9Vw4Pn6Q";
let llm: FakeLlm;
let dir: string;
let daemon: Daemon | undefined;

beforeEach(() => {
	llm = startFakeLlm();
	dir = mkdtempSync(join(tmpdir(), "cutiepi-checker-model-"));
	daemon = undefined;
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

const running = () => daemon as Daemon;
const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
const isChecker = (request: RecordedRequest) => systemPromptOf(request).startsWith(CHECKER_SYSTEM_PROMPT);
const checkerRequests = () => llm.requests.filter(isChecker);

async function start(overrides: Partial<Config> = {}) {
	daemon = await startDaemon({ ...testConfig(dir, llm), followups: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 }, ...overrides });
	return daemon;
}

async function api(path: string, method = "GET", json?: unknown) {
	const response = await fetch(`http://127.0.0.1:${running().port}/api/v1${path}`, {
		method,
		headers: { authorization: `Bearer ${channelToken(dir)}`, ...(json === undefined ? {} : { "content-type": "application/json" }) },
		...(json === undefined ? {} : { body: JSON.stringify(json) }),
	});
	const text = await response.text();
	return { status: response.status, text, body: JSON.parse(text) as Record<string, any> };
}
const patch = (json: unknown) => api("/settings", "PATCH", json);

/** The checker hands in an unchanged verdict, after `delayMs`. */
function script(delayMs = 0) {
	llm.setResponder((request) => {
		if (!isChecker(request)) return { text: "FRONT: ok" };
		const last = lastMessageOf(request);
		if (last.role !== "user") return { text: "done" };
		return { ...call("followup_verdict", { id: "f1", verdict: "unchanged", observation: "Same." }), delayMs };
	});
}

function add() {
	return running().followups.store.add(
		{ title: "Osaka fare", goal: "The fare.", check: "https://example.com/fares", endWhen: "Booked.", everyMinutes: 120, firstCheckAt: new Date(Date.now() - 1000), createdBy: "test" },
		new Date(),
	);
}

async function check(): Promise<string | undefined> {
	const before = checkerRequests().length;
	expect(running().followups.runner.runNow("f1")).toEqual({ started: true });
	await running().followups.runner.idle();
	return checkerRequests()[before]?.body.model as string | undefined;
}

test("a check runs on the checker model when it is set, on the background model when not, and on the main model when neither is", async () => {
	script();
	await start();
	add();
	expect(await check()).toBe("fake-chat");
	await patch({ models: { background: { id: "fake-chat-2" } } });
	expect(await check()).toBe("fake-chat-2");
	await patch({ models: { checker: { id: "fake-small", apiKey: CHECKER_KEY } } });
	expect(await check()).toBe("fake-small");
	expect(checkerRequests().at(-1)?.authorization).toBe(`Bearer ${CHECKER_KEY}`);
	// Background tasks stay on the background model.
	expect((await api("/settings")).body.models.background.id).toBe("fake-chat-2");
	await patch({ models: { checker: null } });
	expect(await check()).toBe("fake-chat-2");
});

test("a running check keeps its model; the next check uses the new one", async () => {
	script(400);
	await start();
	add();
	await patch({ models: { checker: { id: "fake-small" } } });
	running().followups.runner.runNow("f1");
	await waitFor(() => checkerRequests().length === 1, "the check's first request");
	await patch({ models: { checker: { id: "fake-chat-2" } } });
	await running().followups.runner.idle();
	expect(checkerRequests().map((request) => request.body.model)).toEqual(["fake-small"]);
	expect(await check()).toBe("fake-chat-2");
});

test("on the checker model a check is still read-only: its tools are the checker's, and a shell or a write is refused", async () => {
	llm.setResponder((request) => {
		if (!isChecker(request)) return { text: "FRONT: ok" };
		const conversation = conversationOf(request);
		if (conversation.length === 1) return { toolCalls: [{ name: "bash", args: { command: "touch ran.txt" } }, { name: "write", args: { path: "w.txt", content: "x" } }] };
		return call("followup_verdict", { id: "f1", verdict: "unknown", observation: "Nothing." });
	});
	await start();
	add();
	await patch({ models: { checker: { id: "fake-small" } } });
	running().followups.runner.runNow("f1");
	await running().followups.runner.idle();
	const first = checkerRequests()[0] as RecordedRequest;
	expect(first.body.model).toBe("fake-small");
	expect(toolNamesOf(first).sort()).toEqual(checkerTools({ search: false }).sort());
	const results = conversationOf(checkerRequests()[1] as RecordedRequest).filter(([role]) => role === "tool");
	expect(results).toHaveLength(2);
	for (const [, text] of results) expect(text).toMatch(/not found|not available/);
	expect(running().followups.store.get("f1")?.history.at(-1)?.verdict).toBe("unknown");
});

test("the model test, the model list and the search test take which: checker", async () => {
	await start();
	await patch({ models: { checker: { id: "fake-small", apiKey: CHECKER_KEY } } });
	llm.setResponder(() => ({ text: "OK" }));
	expect((await api("/settings/models/test", "POST", { which: "checker" })).body.ok).toBe(true);
	expect(llm.requests.at(-1)?.body.model).toBe("fake-small");
	expect(llm.requests.at(-1)?.authorization).toBe(`Bearer ${CHECKER_KEY}`);
	expect((await api("/settings/models/list", "POST", { which: "checker" })).body.ok).toBe(true);
	expect(llm.modelListCalls.at(-1)).toBe(`Bearer ${CHECKER_KEY}`);
	llm.setWebSearch("searches");
	llm.setResponder(undefined);
	const searched = await api("/settings/models/search-test", "POST", { which: "checker" });
	expect(searched.body).toMatchObject({ ok: true, searched: true });
	expect(llm.requests.at(-1)?.body.model).toBe("fake-small");
	expect(searched.text).not.toContain(CHECKER_KEY);
	expect((await api("/settings/models/test", "POST", { which: "elsewhere" })).body.error).toContain('"checker"');
});

test("a check searches with its own model's endpoint search, inherited from the background model when it has no choice of its own", async () => {
	llm.setWebSearch("searches");
	llm.setResponder((request) => {
		if (request.asksSearch) return undefined;
		if (!isChecker(request)) return { text: "FRONT: ok" };
		const last = lastMessageOf(request);
		if (last.role === "user") return call("web_search", { query: "osaka fare" });
		if (last.role === "tool" && last.text.includes("web_content")) return call("followup_verdict", { id: "f1", verdict: "unchanged", observation: "Same." });
		return { text: "done" };
	});
	await start();
	add();
	await patch({ models: { background: { id: "fake-chat-2", webSearch: "endpoint" }, checker: { id: "fake-small" } } });
	running().followups.runner.runNow("f1");
	await running().followups.runner.idle();
	const searches = llm.requests.filter((request) => request.asksSearch);
	expect(searches).toHaveLength(1);
	expect(searches[0]?.body.model).toBe("fake-small");
	// Its own choice wins: off, and no search API key, so no web_search at all.
	await patch({ models: { checker: { webSearch: "off" } } });
	const before = checkerRequests().length;
	running().followups.runner.runNow("f1");
	await running().followups.runner.idle();
	expect(toolNamesOf(checkerRequests()[before] as RecordedRequest)).not.toContain("web_search");
});

// ---------- settings ----------

const config = loadConfig({ OPENAI_BASE_URL: "https://e.example/v1", OPENAI_API_KEY: "main-key-1234", CUTIEPI_MODEL: "big" });
const context = { config, searchModels: [] };
const view = (stored: Parameters<typeof resolveSettings>[1], from = config) => settingsView(resolveSettings(from, stored), { state: "off", waiting: [] }, []).models;
const patched = (stored: Parameters<typeof resolveSettings>[1], body: unknown) => {
	const result = applySettingsPatch(stored, body, context);
	if (!result.ok) throw new Error(`${result.field}: ${result.error}`);
	return result.next;
};

test("the checker model takes each field it leaves out from the background model in effect, which takes it from the main model", () => {
	expect(view({}).checker).toBeNull();
	const background = patched({}, {
		models: {
			main: { effort: "high", webSearch: "endpoint" },
			background: { id: "mid", baseUrl: "https://b.example/v1", apiKey: "bg-key-5678", contextWindow: 64_000, maxTokens: 4096, effort: "low", webSearch: "off" },
			checker: { id: "small" },
		},
	});
	const settings = resolveSettings(config, background);
	expect(view(background).checker).toEqual({
		baseUrl: "https://b.example/v1",
		id: "small",
		apiKeySet: true,
		contextWindow: 64_000,
		maxTokens: 4096,
		effort: "low",
		efforts: null,
		webSearch: "off",
		inherited: ["baseUrl", "apiKey", "contextWindow", "maxTokens", "effort", "webSearch"],
	});
	expect(modelConfigIn(settings, "checker")).toMatchObject({ baseUrl: "https://b.example/v1", id: "small", apiKey: "bg-key-5678", contextWindow: 64_000, maxTokens: 4096, effort: "low" });
	expect(searchTarget(settings, "checker")).toBeUndefined();

	// Without a background model it follows the main model.
	const mainOnly = patched(background, { models: { background: null } });
	expect(view(mainOnly).checker).toMatchObject({ baseUrl: "https://e.example/v1", apiKeySet: true, contextWindow: 128_000, effort: "high", webSearch: "endpoint" });
	expect(searchTarget(resolveSettings(config, mainOnly), "checker")).toEqual({ baseUrl: "https://e.example/v1", id: "small", apiKey: "main-key-1234" });

	// Its own values win and leave the list.
	const own = patched(background, { models: { checker: { baseUrl: "https://c.example/v1", apiKey: "chk-key-9012", contextWindow: 32_000, maxTokens: 2048, effort: "minimal", webSearch: "endpoint" } } });
	expect(view(own).checker).toMatchObject({ baseUrl: "https://c.example/v1", effort: "minimal", webSearch: "endpoint", inherited: [] });
	expect(modelConfigIn(resolveSettings(config, own), "checker")).toMatchObject({ apiKey: "chk-key-9012", contextWindow: 32_000 });
	// The view never carries a key.
	expect(JSON.stringify(view(own))).not.toMatch(/chk-key|bg-key|main-key/);
	// And null puts a field back to following.
	expect(view(patched(own, { models: { checker: { effort: null, webSearch: null } } })).checker?.inherited).toEqual(["effort", "webSearch"]);
});

test("a checker model needs a name, takes the background model's rules, and null makes checks follow the background model", () => {
	expect(applySettingsPatch({}, { models: { checker: { apiKey: "k-123456" } } }, context)).toMatchObject({ ok: false, field: "models.checker.id" });
	expect(applySettingsPatch({}, { models: { checker: { id: "small", webSearch: "yes" } } }, context)).toMatchObject({ ok: false, field: "models.checker.webSearch" });
	expect(applySettingsPatch({}, { models: { checker: { id: "small", contextWindow: 10 } } }, context)).toMatchObject({ ok: false, field: "models.checker.contextWindow" });
	expect(applySettingsPatch({}, { models: { checker: { id: "small", extra: 1 } } }, context)).toMatchObject({ ok: false, field: "models.checker.extra" });
	const set = patched({}, { models: { checker: { id: "small" } } });
	expect(patched(set, { models: { checker: null } }).models?.checker).toBeNull();
	expect(view(patched(set, { models: { checker: null } })).checker).toBeNull();
	expect(cleanSettings({ models: { checker: { id: "small", webSearch: "endpoint" } } })).toEqual({ models: { checker: { id: "small", webSearch: "endpoint" } } });
	expect(cleanSettings({ models: { checker: null } })).toEqual({ models: { checker: null } });
});

test("the environment names a checker model with CUTIEPI_CHECKER_*; what it leaves out follows the background model", () => {
	const env = loadConfig({
		OPENAI_BASE_URL: "https://e.example/v1",
		OPENAI_API_KEY: "main-key-1234",
		CUTIEPI_MODEL: "big",
		CUTIEPI_BACKGROUND_MODEL: "mid",
		CUTIEPI_BACKGROUND_CONTEXT_WINDOW: "64000",
		CUTIEPI_CHECKER_MODEL: "small",
		CUTIEPI_CHECKER_API_KEY: "chk-key-9012",
	});
	expect(env.checkerModel).toEqual({ id: "small", apiKey: "chk-key-9012" });
	expect(view({}, env).checker).toMatchObject({ id: "small", contextWindow: 64_000, baseUrl: "https://e.example/v1", inherited: ["baseUrl", "contextWindow", "maxTokens", "effort", "webSearch"] });
	expect(loadConfig({ CUTIEPI_CHECKER_MODEL: "small", CUTIEPI_CHECKER_MAX_TOKENS: "2048" }).checkerModel).toEqual({ id: "small", maxTokens: 2048 });
	expect(() => loadConfig({ CUTIEPI_CHECKER_MODEL: "small", CUTIEPI_CHECKER_CONTEXT_WINDOW: "10" })).toThrow(/CUTIEPI_CHECKER_CONTEXT_WINDOW/);
	// Saved null wins over the environment.
	expect(view({ models: { checker: null } }, env).checker).toBeNull();
});
