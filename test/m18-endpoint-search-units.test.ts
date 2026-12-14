// M18: the endpoint's own web search, its parts on their own. The search call (one small chat
// completion with the option on, nothing of the conversation), the fallback rule with its
// cool-down, the settings field, and the request shape from the environment.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { loadConfig } from "../src/config.ts";
import {
	ENDPOINT_SEARCH_INSTRUCTION,
	type EndpointSearchResult,
	endpointSearch,
	SEARCH_MAX_COMPLETION_TOKENS,
	searchCount,
	searchRequestBody,
	searchSources,
	testEndpointSearch,
	withSources,
} from "../src/endpoint-search.ts";
import { ENDPOINT_COOLDOWN_MS, SearchRouter } from "../src/search-router.ts";
import { applySettingsPatch, resolveSettings, searchTarget, settingsView } from "../src/settings.ts";
import { cleanSettings } from "../src/settings-store.ts";
import { createWebSearchTool } from "../src/web-tools.ts";
import { FAKE_SEARCH_ANSWER, type FakeLlm, startFakeLlm } from "./support/fake-llm.ts";

setDefaultTimeout(30_000);

const KEY = "tk-7Q2xZ9pL4mV8nR3wK5";
let llm: FakeLlm;
const target = () => ({ baseUrl: `${llm.url}/v1`, id: "fake-chat", apiKey: KEY });

beforeEach(() => {
	llm = startFakeLlm();
});
afterEach(async () => {
	await llm.stop();
});

// ---------- the search call ----------

test("the search call is one user message with the fixed instruction and the query, the option, no tools and no stream", () => {
	const body = searchRequestBody({ id: "m" }, "bun release date");
	expect(body).toEqual({
		model: "m",
		messages: [{ role: "user", content: `${ENDPOINT_SEARCH_INSTRUCTION}\n\nQuery: bun release date` }],
		stream: false,
		max_completion_tokens: SEARCH_MAX_COMPLETION_TOKENS,
		web_search_options: {},
	});
	const tool = searchRequestBody({ id: "m" }, "q", "tool");
	expect(tool.tools).toEqual([{ type: "web_search" }]);
	expect(tool.web_search_options).toBeUndefined();
});

test("an endpoint that searches answers with text, its token usage and its own count of searches", async () => {
	llm.setWebSearch("searches");
	const result = await endpointSearch(target(), "what is new in bun?");
	expect(result).toMatchObject({ ok: true, text: FAKE_SEARCH_ANSWER, usage: { input: 3010, output: 5 }, searches: 1 });
	const request = llm.requests[0];
	expect(request?.asksSearch).toBe(true);
	expect(request?.body.web_search_options).toEqual({});
	expect(request?.body.tools).toBeUndefined();
	expect(request?.authorization).toBe(`Bearer ${KEY}`);
});

test("sources the endpoint gives apart from the text are kept after it: numbered citations, and cited links the text lacks", async () => {
	const answering = (body: unknown) => ({ fetch: (async () => Response.json(body)) as unknown as typeof fetch });
	// Numbered markers in the text, the links in a top-level list.
	const numbered = await endpointSearch(target(), "q", answering({
		choices: [{ message: { content: "Bun 9.9 is out [1], with a faster installer [2]." } }],
		citations: ["https://bun.example/blog/9.9", { url: "https://news.example/bun", title: "Bun  news\ntoday" }, "javascript:alert(1)", 7],
	}));
	expect(numbered).toMatchObject({ ok: true });
	expect(numbered.ok && numbered.text).toBe("Bun 9.9 is out [1], with a faster installer [2].\n\nSources:\n[1] https://bun.example/blog/9.9\n[2] Bun news today: https://news.example/bun");

	// Links in the message's annotations, in both shapes; one the text already shows is not repeated.
	const annotated = await endpointSearch(target(), "q", answering({
		choices: [{ message: {
			content: "Bun 9.9 is out. See https://bun.example/blog/9.9 for more.",
			annotations: [
				{ type: "url_citation", url_citation: { url: "https://bun.example/blog/9.9", title: "Bun 9.9" } },
				{ type: "url_citation", url: "https://news.example/bun", title: "News" },
				{ type: "url_citation", url_citation: { url: "https://news.example/bun" } },
				{ type: "file_citation", url: "https://other.example/x" },
				{ type: "url_citation", url_citation: { url: "ftp://files.example/x" } },
			],
		} }],
	}));
	expect(annotated.ok && annotated.text).toBe("Bun 9.9 is out. See https://bun.example/blog/9.9 for more.\n\nSources:\n- News: https://news.example/bun");

	// Nothing separate: the text as it came. A long list is cut.
	expect(withSources("plain", searchSources({ choices: [{ message: { content: "plain" } }] }))).toBe("plain");
	const many = searchSources({ citations: Array.from({ length: 50 }, (_, i) => `https://s.example/${i}`) });
	expect(many.numbered).toHaveLength(20);
	expect(searchSources("not a completion")).toEqual({ numbered: [], cited: [] });
});

test("the tools shape asks with a web_search entry in tools and nothing else", async () => {
	llm.setWebSearch("searches");
	const result = await endpointSearch(target(), "q", { shape: "tool" });
	expect(result.ok).toBe(true);
	expect(llm.requests[0]?.body.tools).toEqual([{ type: "web_search" }]);
	expect(llm.requests[0]?.body.web_search_options).toBeUndefined();
});

test("an endpoint that refuses the option is 'refused', with the field named and without the key", async () => {
	llm.setWebSearch("refuses");
	const result = await endpointSearch(target(), "q");
	expect(result).toMatchObject({ ok: false, why: "refused" });
	expect(!result.ok && result.detail).toContain("web_search_options");
	expect(JSON.stringify(result)).not.toContain(KEY);
});

test("an error that quotes the key does not carry it on", async () => {
	llm.setResponder(() => ({ refuse: { status: 401, message: `Incorrect API key provided: ${KEY}` } }));
	const result = await endpointSearch(target(), "q");
	expect(result).toMatchObject({ ok: false, why: "refused" });
	expect(JSON.stringify(result)).not.toContain(KEY);
	expect(JSON.stringify(result)).not.toContain(KEY.slice(2, 12));
});

test("an endpoint that cannot be reached, answers 5xx or no completion has 'failed'", async () => {
	const dead = Bun.serve({ port: 0, fetch: () => new Response("") });
	const port = dead.port;
	await dead.stop(true);
	expect(await endpointSearch({ ...target(), baseUrl: `http://127.0.0.1:${port}/v1` }, "q")).toMatchObject({ ok: false, why: "failed" });
	llm.setResponder(() => ({ refuse: { status: 503, message: "overloaded" } }));
	expect(await endpointSearch(target(), "q")).toMatchObject({ ok: false, why: "failed" });
});

test("an endpoint that does not answer in time has 'timed_out'", async () => {
	llm.setResponder(() => ({ hang: true }));
	const result = await endpointSearch(target(), "q", { timeoutMs: 200 });
	expect(result).toMatchObject({ ok: false, why: "timed_out" });
});

test("an answer without text is 'empty', and one whose own count says 0 searches is 'no_search', both with their cost", async () => {
	llm.setResponder(() => ({ text: "  ", usage: { input: 50, output: 2 } }));
	expect(await endpointSearch(target(), "q")).toMatchObject({ ok: false, why: "empty", usage: { input: 50, output: 2 } });
	llm.setResponder(() => ({ text: "I cannot browse the web.", usage: { input: 40, output: 9, searches: 0 } }));
	expect(await endpointSearch(target(), "q")).toMatchObject({ ok: false, why: "no_search", searches: 0, usage: { input: 40, output: 9 } });
});

test("the count of searches is read from any usage field that names a search", () => {
	expect(searchCount({ prompt_tokens: 1, magpie_searches: 2 })).toBe(2);
	expect(searchCount({ server_tool_use: { web_search_requests: 1 } })).toBe(1);
	expect(searchCount({ prompt_tokens: 1, completion_tokens: 2 })).toBeUndefined();
	expect(searchCount(undefined)).toBeUndefined();
});

test("the settings test says whether a search evidently happened, its first line and its cost", async () => {
	llm.setWebSearch("searches");
	expect(await testEndpointSearch(target())).toMatchObject({
		ok: true,
		searched: true,
		searches: 1,
		answer: FAKE_SEARCH_ANSWER,
		tokens: { input: 3010, output: 5, total: 3015 },
	});
	llm.setWebSearch("ignores");
	llm.setResponder(() => ({ text: "Headlines:\nnothing here" }));
	expect(await testEndpointSearch(target())).toMatchObject({ ok: true, searched: null, searches: null, answer: "Headlines:" });
	llm.setResponder(() => ({ text: "I cannot browse.", usage: { input: 9, output: 3, searches: 0 } }));
	expect(await testEndpointSearch(target())).toMatchObject({ ok: true, searched: false, searches: 0, answer: "" });
	llm.setResponder(undefined);
	llm.setWebSearch("refuses");
	const refused = await testEndpointSearch(target());
	expect(refused.ok).toBe(false);
	expect(!refused.ok && refused.error).toContain("web_search_options");
});

// ---------- the fallback rule ----------

interface Fakes {
	router: SearchRouter;
	endpointCalls: number;
	apiCalls: number;
	clock: { now: number };
}

function routerWith(endpoint: () => EndpointSearchResult, apiKey: string | null = "brave-key"): Fakes {
	const fakes = { endpointCalls: 0, apiCalls: 0, clock: { now: 1_000_000 } } as Fakes;
	fakes.router = new SearchRouter({
		searchApiKey: () => apiKey ?? undefined,
		endpoint: async () => {
			fakes.endpointCalls++;
			return endpoint();
		},
		searchApi: async (query) => {
			fakes.apiCalls++;
			return `1. result for ${query}`;
		},
		now: () => fakes.clock.now,
	});
	return fakes;
}

const OK: EndpointSearchResult = { ok: true, text: "found it https://a.example", usage: { input: 3000, output: 40 }, searches: 1, ms: 5 };
const T = { baseUrl: "https://e.example/v1", id: "m", apiKey: "k" };

test("with the switch off the search API answers, and the endpoint is never asked", async () => {
	const f = routerWith(() => OK);
	expect(await f.router.search({ target: undefined, query: "q", count: 5 })).toEqual({ ok: true, via: "search API", body: "1. result for q", asked: false });
	expect(f.endpointCalls).toBe(0);
	expect(f.router.available(undefined)).toBe(true);
});

test("with the switch on the endpoint answers", async () => {
	const f = routerWith(() => OK);
	expect(await f.router.search({ target: T, query: "q", count: 5 })).toMatchObject({ ok: true, via: "endpoint", body: OK.ok ? OK.text : "", usage: { input: 3000, output: 40 }, asked: true });
	expect(f.apiCalls).toBe(0);
});

for (const why of ["refused", "failed", "timed_out"] as const) {
	test(`an endpoint that ${why} hands the call to the search API and is left aside for the cool-down`, async () => {
		const f = routerWith(() => ({ ok: false, why, detail: `detail of ${why}`, ms: 1 }));
		const first = await f.router.search({ target: T, query: "q", count: 5 });
		expect(first).toMatchObject({ ok: true, via: "search API", asked: true });
		expect(first.ok && first.fellBack).toContain(`detail of ${why}`);
		// Within the cool-down the endpoint is not asked.
		f.clock.now += ENDPOINT_COOLDOWN_MS - 1000;
		const second = await f.router.search({ target: T, query: "q", count: 5 });
		expect(second).toMatchObject({ ok: true, via: "search API", asked: false });
		expect(f.endpointCalls).toBe(1);
		// Another endpoint, model or key has no cool-down.
		await f.router.search({ target: { ...T, id: "other" }, query: "q", count: 5 });
		expect(f.endpointCalls).toBe(2);
		// After it, the endpoint is asked again.
		f.clock.now += 2000;
		await f.router.search({ target: T, query: "q", count: 5 });
		expect(f.endpointCalls).toBe(3);
	});
}

for (const why of ["empty", "no_search"] as const) {
	test(`an endpoint answer that is ${why} falls back for that call only`, async () => {
		const f = routerWith(() => ({ ok: false, why, detail: why, usage: { input: 100, output: 1 }, ms: 1 }));
		const first = await f.router.search({ target: T, query: "q", count: 5 });
		expect(first).toMatchObject({ ok: true, via: "search API", usage: { input: 100, output: 1 } });
		await f.router.search({ target: T, query: "q", count: 5 });
		expect(f.endpointCalls).toBe(2);
	});
}

test("without a search API a failed endpoint is an error with its cost, and the cool-down does not stop the next try", async () => {
	const f = routerWith(() => ({ ok: false, why: "refused", detail: "Unrecognized request argument supplied: web_search_options", usage: { input: 0, output: 0 }, ms: 1 }), null);
	const first = await f.router.search({ target: T, query: "q", count: 5 });
	expect(first.ok).toBe(false);
	expect(!first.ok && first.error).toContain("There is no search API to use instead");
	await f.router.search({ target: T, query: "q", count: 5 });
	expect(f.endpointCalls).toBe(2);
});

test("with neither the endpoint's search nor a search API there is no search", async () => {
	const f = routerWith(() => OK, null);
	expect(f.router.available(undefined)).toBe(false);
	expect(f.router.available(T)).toBe(true);
	const result = await f.router.search({ target: undefined, query: "q", count: 5 });
	expect(result).toMatchObject({ ok: false, asked: false });
});

test("a caller that has used its endpoint searches gets the search API", async () => {
	const f = routerWith(() => OK);
	const result = await f.router.search({ target: T, query: "q", count: 5, skipEndpoint: "this turn has used its 3 endpoint searches" });
	expect(result).toMatchObject({ ok: true, via: "search API", fellBack: "this turn has used its 3 endpoint searches", asked: false });
	expect(f.endpointCalls).toBe(0);
});

// ---------- the tool's cap ----------

/** web_search as a session gets it, with a stand-in for Pi: the tool's execute and the turn's start. */
function searchTool(per: "turn" | "task" | "check", max: number, endpoint: () => Promise<EndpointSearchResult>, searchApiKey?: string) {
	const state = { endpointCalls: 0, switchedOn: true };
	const router = new SearchRouter({
		searchApiKey: () => searchApiKey,
		endpoint: async () => {
			state.endpointCalls++;
			await Bun.sleep(10);
			return endpoint();
		},
		searchApi: async () => "API RESULTS",
	});
	let execute: ((id: string, params: { query: string }, signal?: AbortSignal) => Promise<{ details: { via?: string } }>) | undefined;
	let startTurn = () => {};
	const pi = {
		on: (_event: string, handler: () => void) => void (startTurn = handler),
		registerTool: (tool: { execute: typeof execute }) => void (execute = tool.execute),
	};
	createWebSearchTool({ ...(searchApiKey ? { braveApiKey: searchApiKey } : {}), search: { router, target: () => (state.switchedOn ? T : undefined), maxEndpointSearches: max, per, withFetch: false } })(pi as never);
	const run = (n: number) => Promise.allSettled(Array.from({ length: n }, (_, i) => execute?.(`call-${i}`, { query: "q" })));
	return { state, run, startTurn: () => startTurn() };
}

for (const [per, max] of [["turn", 3], ["task", 10], ["check", 8]] as const) {
	test(`searches sent in one message cannot pass the cap per ${per}: the rest go to the search API`, async () => {
		const f = searchTool(per, max, async () => OK, "brave-key");
		const results = await f.run(max + 5);
		expect(f.state.endpointCalls).toBe(max);
		const via = results.map((result) => (result.status === "fulfilled" ? result.value?.details.via : "failed"));
		expect(via.filter((one) => one === "endpoint")).toHaveLength(max);
		expect(via.filter((one) => one === "search API")).toHaveLength(5);
	});
}

test("a search that never asked the endpoint gives its place back, and a new turn starts the count again", async () => {
	// While the model's own search is off the search API answers, and none of those calls counts.
	const task = searchTool("task", 2, async () => OK, "brave-key");
	task.state.switchedOn = false;
	await task.run(6);
	expect(task.state.endpointCalls).toBe(0);
	task.state.switchedOn = true;
	await task.run(6);
	expect(task.state.endpointCalls).toBe(2);

	const perTurn = searchTool("turn", 2, async () => OK);
	const first = await perTurn.run(4);
	expect(first.filter((result) => result.status === "rejected")).toHaveLength(2);
	perTurn.startTurn();
	await perTurn.run(2);
	expect(perTurn.state.endpointCalls).toBe(4);
});

// ---------- settings ----------

const config = loadConfig({ OPENAI_BASE_URL: "https://e.example/v1", OPENAI_API_KEY: "main-key-1234", CUTIEPI_MODEL: "big" });
const context = { config, searchModels: [] };

test("webSearch is off by default, set per model, and the background model inherits the main model's choice", () => {
	expect(resolveSettings(config, {}).main.webSearch).toBe("off");
	expect(searchTarget(resolveSettings(config, {}), "main")).toBeUndefined();

	const on = applySettingsPatch({}, { models: { main: { webSearch: "endpoint" }, background: { id: "small" } } }, context);
	if (!on.ok) throw new Error(on.error);
	const effective = resolveSettings(config, on.next);
	expect(effective.main.webSearch).toBe("endpoint");
	expect(effective.background?.webSearch).toBe("endpoint");
	expect(searchTarget(effective, "main")).toEqual({ baseUrl: "https://e.example/v1", id: "big", apiKey: "main-key-1234" });
	expect(searchTarget(effective, "background")).toEqual({ baseUrl: "https://e.example/v1", id: "small", apiKey: "main-key-1234" });
	const view = settingsView(effective, { state: "off", waiting: [] }, []);
	expect(view.models.main.webSearch).toBe("endpoint");
	expect(view.models.background?.webSearch).toBe("endpoint");
	expect(JSON.stringify(view)).not.toContain("main-key-1234");

	const own = applySettingsPatch(on.next, { models: { background: { webSearch: "off" } } }, context);
	if (!own.ok) throw new Error(own.error);
	expect(resolveSettings(config, own.next).background?.webSearch).toBe("off");
	expect(searchTarget(resolveSettings(config, own.next), "background")).toBeUndefined();

	// null on the background model means the main model's choice again.
	const back = applySettingsPatch(own.next, { models: { background: { webSearch: null } } }, context);
	if (!back.ok) throw new Error(back.error);
	expect(resolveSettings(config, back.next).background?.webSearch).toBe("endpoint");

	// Without a background model, background sessions and checks search with the main model.
	const mainOnly = applySettingsPatch({}, { models: { main: { webSearch: "endpoint" } } }, context);
	if (!mainOnly.ok) throw new Error(mainOnly.error);
	expect(searchTarget(resolveSettings(config, mainOnly.next), "background")).toEqual({ baseUrl: "https://e.example/v1", id: "big", apiKey: "main-key-1234" });
});

test("a webSearch that is neither endpoint, off nor null is refused by its field, and a torn value is dropped from the file", () => {
	expect(applySettingsPatch({}, { models: { main: { webSearch: "on" } } }, context)).toMatchObject({ ok: false, field: "models.main.webSearch" });
	expect(applySettingsPatch({}, { models: { main: { webSearch: true } } }, context)).toMatchObject({ ok: false, field: "models.main.webSearch" });
	expect(cleanSettings({ models: { main: { webSearch: "endpoint" }, background: { id: "s", webSearch: "yes" } } })).toEqual({
		models: { main: { webSearch: "endpoint" }, background: { id: "s" } },
	});
});

test("the request shape comes from CUTIEPI_ENDPOINT_SEARCH_SHAPE and is options by default", () => {
	expect(loadConfig({}).web?.endpointSearchShape).toBeUndefined();
	expect(loadConfig({ CUTIEPI_ENDPOINT_SEARCH_SHAPE: "tool" }).web?.endpointSearchShape).toBe("tool");
	expect(() => loadConfig({ CUTIEPI_ENDPOINT_SEARCH_SHAPE: "body" })).toThrow(/options or tool/);
});

test("the background model's view says which fields follow the main model, so a value set to the same is told from one inherited", () => {
	const follows = applySettingsPatch({}, { models: { main: { webSearch: "endpoint", effort: "high" }, background: { id: "small" } } }, context);
	if (!follows.ok) throw new Error(follows.error);
	const inherited = settingsView(resolveSettings(config, follows.next), { state: "off", waiting: [] }, []).models.background;
	expect(inherited).toMatchObject({ webSearch: "endpoint", effort: "high", inherited: ["baseUrl", "apiKey", "contextWindow", "maxTokens", "effort", "webSearch"] });

	// The same values, set on the background model itself: no longer inherited.
	const own = applySettingsPatch(follows.next, { models: { background: { webSearch: "endpoint", effort: "high", baseUrl: "https://e.example/v1", apiKey: "bg-key-5678", contextWindow: 64_000, maxTokens: 4096 } } }, context);
	if (!own.ok) throw new Error(own.error);
	const set = settingsView(resolveSettings(config, own.next), { state: "off", waiting: [] }, []).models.background;
	expect(set).toMatchObject({ webSearch: "endpoint", effort: "high", inherited: [] });

	// null follows the main model again.
	const back = applySettingsPatch(own.next, { models: { background: { webSearch: null, effort: null } } }, context);
	if (!back.ok) throw new Error(back.error);
	expect(settingsView(resolveSettings(config, back.next), { state: "off", waiting: [] }, []).models.background?.inherited).toEqual(["effort", "webSearch"]);

	// A model the endpoint says has no thinking levels has its own answer for the effort: none.
	const none = applySettingsPatch(follows.next, { models: { background: { efforts: [] } } }, context);
	if (!none.ok) throw new Error(none.error);
	const noEffort = settingsView(resolveSettings(config, none.next), { state: "off", waiting: [] }, []).models.background;
	expect(noEffort?.effort).toBeNull();
	expect(noEffort?.inherited).not.toContain("effort");

	// Values from the environment's CUTIEPI_BACKGROUND_* are the background model's own.
	const env = loadConfig({ OPENAI_BASE_URL: "https://e.example/v1", OPENAI_API_KEY: "main-key-1234", CUTIEPI_MODEL: "big", CUTIEPI_BACKGROUND_MODEL: "small", CUTIEPI_BACKGROUND_BASE_URL: "https://b.example/v1" });
	expect(settingsView(resolveSettings(env, {}), { state: "off", waiting: [] }, []).models.background?.inherited).toEqual(["apiKey", "effort", "webSearch"]);
});
