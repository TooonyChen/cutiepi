// The model endpoint's own web search. Some OpenAI-compatible gateways search the web on
// their side when a chat completion carries `web_search_options` (or a `web_search` entry
// in `tools`), and answer from the results. This module makes one separate, small call of
// that kind: a fixed instruction and the query, nothing of the conversation, no function
// tools, so the server-side search cannot reach anything of ours. What comes back is text
// with links, untrusted, which the caller wraps as web content. The key never appears in
// what this module returns. No Pi imports here.

import { describeFailure, scrubKey } from "./model-check.ts";

/** How the request asks for the search. `options` is the default; `tool` is the alternative some gateways take. */
export type SearchShape = "options" | "tool";

export interface EndpointSearchTarget {
	baseUrl: string;
	id: string;
	apiKey: string;
}

/** The one instruction the search call carries before the query. */
export const ENDPOINT_SEARCH_INSTRUCTION =
	"Search the web for the query below and report what you find: the facts that answer it, each with the link of the page it comes from. Be short and factual. If the search finds nothing useful, say so.";

/** The answer of a search call is capped. Pi sends `max_completion_tokens` to such an endpoint, so it is accepted wherever a session works. */
export const SEARCH_MAX_COMPLETION_TOKENS = 4000;
/** A search on the endpoint's side takes longer than a plain answer. */
export const ENDPOINT_SEARCH_TIMEOUT_MS = 45_000;
/** The answer is cut at this many characters before it is handed on. */
const MAX_ANSWER_CHARS = 20_000;

/** What the call cost, as the endpoint reported it. `input` includes what was read from a prompt cache. */
export interface SearchUsage {
	input: number;
	output: number;
}

/**
 * Why the endpoint's search was not available for a call:
 * - `refused`: the endpoint answered 4xx (an error naming the field, a wrong key, an unknown model),
 * - `failed`: it could not be reached, or answered 5xx or something that is not a completion,
 * - `timed_out`: no answer in time,
 * - `empty`: it answered, but with no text,
 * - `no_search`: it answered, and its own count says that it did not search.
 */
export type SearchUnavailable = "refused" | "failed" | "timed_out" | "empty" | "no_search";

export type EndpointSearchResult =
	| { ok: true; text: string; usage?: SearchUsage; searches?: number; ms: number }
	| { ok: false; why: SearchUnavailable; detail: string; usage?: SearchUsage; searches?: number; ms: number };

/** The request body of a search call. */
export function searchRequestBody(target: Pick<EndpointSearchTarget, "id">, query: string, shape: SearchShape = "options"): Record<string, unknown> {
	return {
		model: target.id,
		messages: [{ role: "user", content: `${ENDPOINT_SEARCH_INSTRUCTION}\n\nQuery: ${query}` }],
		stream: false,
		max_completion_tokens: SEARCH_MAX_COMPLETION_TOKENS,
		...(shape === "tool" ? { tools: [{ type: "web_search" }] } : { web_search_options: {} }),
	};
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * How many searches the endpoint says it made, from `usage`: every number whose key names a
 * search (one gateway sends `magpie_searches`, others `web_search_requests` under
 * `server_tool_use`). Undefined when the endpoint does not say.
 */
export function searchCount(usage: unknown): number | undefined {
	if (!isObject(usage)) return undefined;
	let found: number | undefined;
	const visit = (value: Record<string, unknown>, depth: number) => {
		for (const [key, field] of Object.entries(value)) {
			if (typeof field === "number" && Number.isFinite(field) && /search/i.test(key)) found = (found ?? 0) + field;
			else if (isObject(field) && depth < 2) visit(field, depth + 1);
		}
	};
	visit(usage, 0);
	return found;
}

function usageOf(usage: unknown): SearchUsage | undefined {
	if (!isObject(usage)) return undefined;
	const prompt = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined;
	const completion = typeof usage.completion_tokens === "number" ? usage.completion_tokens : undefined;
	return prompt === undefined && completion === undefined ? undefined : { input: prompt ?? 0, output: completion ?? 0 };
}

function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) return content.map((part) => (isObject(part) && typeof part.text === "string" ? part.text : "")).join("");
	return "";
}

export interface EndpointSearchOptions {
	shape?: SearchShape;
	timeoutMs?: number;
	signal?: AbortSignal;
	fetch?: typeof fetch;
	/** Gets the request body as it is sent, for the development request log. Never the key. */
	onRequest?: (payload: Record<string, unknown>) => void;
}

/** At most this many sources are listed after an answer. */
const MAX_SOURCES = 20;
const MAX_SOURCE_URL_CHARS = 2000;
const MAX_SOURCE_TITLE_CHARS = 200;

export interface SearchSource {
	url: string;
	title?: string;
}

function sourceOf(value: unknown): SearchSource | undefined {
	const entry = typeof value === "string" ? { url: value } : isObject(value) ? value : undefined;
	const url = typeof entry?.url === "string" ? entry.url.trim() : "";
	if (!/^https?:\/\/\S+$/i.test(url) || url.length > MAX_SOURCE_URL_CHARS) return undefined;
	const title = typeof entry?.title === "string" ? entry.title.replace(/\s+/g, " ").trim().slice(0, MAX_SOURCE_TITLE_CHARS) : "";
	return { url, ...(title ? { title } : {}) };
}

/**
 * The sources an endpoint gives apart from the answer's text, in its order, each link once:
 * a top-level `citations` list (links, or objects with `url` and `title`), which the answer
 * refers to as [1], [2], and `url_citation` entries in the message's `annotations` (the link
 * in the entry itself or under `url_citation`).
 */
export function searchSources(body: unknown): { numbered: SearchSource[]; cited: SearchSource[] } {
	const data = isObject(body) ? body : {};
	const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
	const message = isObject(choice) && isObject(choice.message) ? choice.message : {};
	const numbered = (Array.isArray(data.citations) ? data.citations : []).slice(0, MAX_SOURCES).flatMap((entry) => sourceOf(entry) ?? []);
	const seen = new Set(numbered.map((source) => source.url));
	const cited: SearchSource[] = [];
	for (const note of Array.isArray(message.annotations) ? message.annotations : []) {
		if (!isObject(note) || note.type !== "url_citation") continue;
		const source = sourceOf(isObject(note.url_citation) ? note.url_citation : note);
		if (!source || seen.has(source.url) || numbered.length + cited.length >= MAX_SOURCES) continue;
		seen.add(source.url);
		cited.push(source);
	}
	return { numbered, cited };
}

/**
 * The answer with its separate sources after it, so a session has the links to fetch. Numbered
 * sources are all listed, since the text points at them by number; of the others only links
 * the text does not already show. Like the answer, this is untrusted text the caller wraps.
 */
export function withSources(text: string, sources: { numbered: SearchSource[]; cited: SearchSource[] }): string {
	const line = (source: SearchSource) => (source.title ? `${source.title}: ${source.url}` : source.url);
	const lines = [
		...sources.numbered.map((source, index) => `[${index + 1}] ${line(source)}`),
		...sources.cited.filter((source) => !text.includes(source.url)).map((source) => `- ${line(source)}`),
	];
	return lines.length > 0 ? `${text}\n\nSources:\n${lines.join("\n")}` : text;
}

/** One search call to the endpoint. It never throws; a call that did not give a usable answer says why. */
export async function endpointSearch(
	target: EndpointSearchTarget,
	query: string,
	options: EndpointSearchOptions = {},
): Promise<EndpointSearchResult> {
	const started = performance.now();
	const ms = () => Math.round(performance.now() - started);
	const timeoutMs = options.timeoutMs ?? ENDPOINT_SEARCH_TIMEOUT_MS;
	const url = `${target.baseUrl.replace(/\/+$/, "")}/chat/completions`;
	const timeout = AbortSignal.timeout(timeoutMs);
	let response: Response;
	let raw: string;
	const payload = searchRequestBody(target, query, options.shape);
	try {
		// This is a model request like a session's, so development logs it like one.
		options.onRequest?.(payload);
		response = await (options.fetch ?? fetch)(url, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${target.apiKey}` },
			body: JSON.stringify(payload),
			signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
			redirect: "error",
		});
		raw = await response.text();
	} catch (error) {
		if (options.signal?.aborted) throw error;
		const name = error instanceof Error ? error.name : "";
		if (name === "TimeoutError" || name === "AbortError" || timeout.aborted) {
			return { ok: false, why: "timed_out", detail: `no answer within ${Math.round(timeoutMs / 1000)} seconds`, ms: ms() };
		}
		const reason = `could not reach the endpoint: ${error instanceof Error ? error.message : String(error)}`;
		return { ok: false, why: "failed", detail: scrubKey(reason, target.apiKey), ms: ms() };
	}
	if (!response.ok) {
		const detail = scrubKey(describeFailure(response.status, raw), target.apiKey);
		return { ok: false, why: response.status >= 400 && response.status < 500 ? "refused" : "failed", detail, ms: ms() };
	}
	let body: unknown;
	try {
		body = JSON.parse(raw);
	} catch {
		return { ok: false, why: "failed", detail: "the endpoint did not answer with a chat completion", ms: ms() };
	}
	const data = isObject(body) ? body : {};
	const usage = usageOf(data.usage);
	const searches = searchCount(data.usage);
	const extra = { ...(usage ? { usage } : {}), ...(searches !== undefined ? { searches } : {}) };
	const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
	const text = contentText(isObject(choice) && isObject(choice.message) ? choice.message.content : undefined).trim();
	if (searches === 0) return { ok: false, why: "no_search", detail: "the endpoint answered without searching (it counted 0 searches)", ...extra, ms: ms() };
	if (!text) return { ok: false, why: "empty", detail: "the endpoint's answer had no text", ...extra, ms: ms() };
	const cut = text.length > MAX_ANSWER_CHARS;
	const answer = cut ? `${text.slice(0, MAX_ANSWER_CHARS)}\n[cut here; the answer was longer]` : text;
	return { ok: true, text: withSources(answer, searchSources(body)), ...extra, ms: ms() };
}

/** What the settings test asks: something only a search can answer. */
export const SEARCH_TEST_QUERY = "What are today's top news headlines? Answer in at most three lines, each with its source link, and start with today's date.";

export type SearchTestResult =
	| {
			ok: true;
			/** true: the endpoint's own count says it searched; false: it says it did not; null: it gives no count, so it could not be confirmed. */
			searched: boolean | null;
			/** The endpoint's count of searches, when it gives one. */
			searches: number | null;
			/** The answer's first line, cut at 300 characters. */
			answer: string;
			tokens: { input: number; output: number; total: number } | null;
			ms: number;
	  }
	| { ok: false; error: string; ms: number };

/** One search call with a question that needs a search, and what it shows. */
export async function testEndpointSearch(target: EndpointSearchTarget, options: Pick<EndpointSearchOptions, "shape" | "timeoutMs" | "onRequest"> = {}): Promise<SearchTestResult> {
	const result = await endpointSearch(target, SEARCH_TEST_QUERY, options);
	const tokens = result.usage ? { ...result.usage, total: result.usage.input + result.usage.output } : null;
	if (!result.ok && result.why !== "no_search" && result.why !== "empty") return { ok: false, error: result.detail, ms: result.ms };
	const text = result.ok ? result.text : "";
	const answer = (text.split("\n").find((line) => line.trim()) ?? "").trim().slice(0, 300);
	const searches = result.searches ?? null;
	return { ok: true, searched: searches === null ? null : searches > 0, searches, answer, tokens, ms: result.ms };
}
