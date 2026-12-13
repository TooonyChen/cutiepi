// Which search answers a web_search call. The rule is the runtime's, not the model's:
// with the endpoint's own search switched on for the session's model, the endpoint
// searches; when it is not available, the search API (Brave, when its key is set)
// answers instead. "Not available" is concrete: the switch is off; the call is refused
// (4xx), fails or times out; the answer has no text, or the endpoint's own count says it
// did not search; or the caller has used its endpoint searches. A refusal, a failure or a
// timeout also keeps the endpoint aside for a short cool-down while there is a search API
// to use, so a broken endpoint is not asked again on every call. No Pi imports here.

import { createHash } from "node:crypto";
import type { EndpointSearchResult, EndpointSearchTarget, SearchUnavailable, SearchUsage } from "./endpoint-search.ts";

/** Which search answered. The tool result says it, so the person sees it in a task's steps and a check's record. */
export type SearchVia = "endpoint" | "search API";

/** How long the endpoint is left aside after a refusal, a failure or a timeout, while a search API can answer. */
export const ENDPOINT_COOLDOWN_MS = 5 * 60_000;

/**
 * Endpoint searches allowed: per turn of the front session (it does one or two lookups), per
 * opening of a task, per follow-up check (at most 8 items each). Each one costs thousands of
 * prompt tokens on the endpoint's side.
 */
export const ENDPOINT_SEARCH_CAPS = { turn: 3, task: 10, check: 8 } as const;

export type SearchRouting =
	| {
			ok: true;
			via: SearchVia;
			/** What was found, not wrapped yet. */
			body: string;
			/** Why the endpoint was not used, when its search was switched on and the search API answered instead. */
			fellBack?: string;
			/** What the endpoint's call cost, also when its answer was not used. */
			usage?: SearchUsage;
			/** The endpoint's own count of searches, when it gave one. */
			searches?: number;
			/** Whether the endpoint was called. */
			asked: boolean;
	  }
	| { ok: false; error: string; usage?: SearchUsage; searches?: number; asked: boolean };

export interface SearchRouterDeps {
	/** The search API's key, read at every call. Undefined: there is no search API. */
	searchApiKey: () => string | undefined;
	/** One search call to the endpoint (endpoint-search.ts). */
	endpoint: (target: EndpointSearchTarget, query: string, signal?: AbortSignal) => Promise<EndpointSearchResult>;
	/** The search API's top results as text, not wrapped. Throws with a short reason. */
	searchApi: (query: string, count: number, apiKey: string, signal?: AbortSignal) => Promise<string>;
	cooldownMs?: number;
	now?: () => number;
	log?: (line: string) => void;
}

const WHY: Record<SearchUnavailable, string> = {
	refused: "the endpoint refused the search",
	failed: "the endpoint's search failed",
	timed_out: "the endpoint's search did not answer in time",
	empty: "the endpoint's search gave no text",
	no_search: "the endpoint did not search",
};

/** These say something about the endpoint, not about one query, so the endpoint is left aside for a while. */
const COOLS_DOWN: readonly SearchUnavailable[] = ["refused", "failed", "timed_out"];

/** A cool-down belongs to one endpoint, model and key: a change in the settings starts afresh. */
const fingerprint = (target: EndpointSearchTarget) => createHash("sha256").update(`${target.baseUrl}\n${target.id}\n${target.apiKey}`).digest("hex");

export class SearchRouter {
	private readonly cooling = new Map<string, { until: number; why: string }>();

	constructor(private readonly deps: SearchRouterDeps) {}

	private now(): number {
		return this.deps.now?.() ?? Date.now();
	}

	/** Whether a session whose model has this target (undefined: the switch is off) has any search. */
	available(target: EndpointSearchTarget | undefined): boolean {
		return target !== undefined || Boolean(this.deps.searchApiKey());
	}

	/** Why the endpoint is left aside right now, or undefined. */
	coolingDown(target: EndpointSearchTarget): string | undefined {
		const entry = this.cooling.get(fingerprint(target));
		if (!entry) return undefined;
		if (entry.until <= this.now()) {
			this.cooling.delete(fingerprint(target));
			return undefined;
		}
		return entry.why;
	}

	/**
	 * One search. `target` is the session's model endpoint when its search is switched on.
	 * `skipEndpoint` says why the endpoint may not be used for this call (its searches are used up).
	 */
	async search(request: { target: EndpointSearchTarget | undefined; query: string; count: number; signal?: AbortSignal; skipEndpoint?: string }): Promise<SearchRouting> {
		const { target, query, count, signal } = request;
		const apiKey = this.deps.searchApiKey();
		let fellBack: string | undefined;
		let usage: SearchUsage | undefined;
		let searches: number | undefined;
		let asked = false;
		if (target) {
			const cooling = this.coolingDown(target);
			if (request.skipEndpoint) fellBack = request.skipEndpoint;
			// Without a search API the endpoint is asked anyway: it is the only search there is.
			else if (cooling && apiKey) fellBack = `${cooling} (the endpoint is left aside for a few minutes)`;
			else {
				asked = true;
				const result = await this.deps.endpoint(target, query, signal);
				usage = result.usage;
				searches = result.searches;
				if (result.ok) {
					this.cooling.delete(fingerprint(target));
					return { ok: true, via: "endpoint", body: result.text, asked, ...(usage ? { usage } : {}), ...(searches !== undefined ? { searches } : {}) };
				}
				fellBack = `${WHY[result.why]}: ${result.detail}`;
				if (COOLS_DOWN.includes(result.why)) {
					this.cooling.set(fingerprint(target), { until: this.now() + (this.deps.cooldownMs ?? ENDPOINT_COOLDOWN_MS), why: fellBack });
				}
				this.deps.log?.(`web search: ${fellBack}${apiKey ? "; the search API answers instead" : ""}`);
			}
		}
		const cost = { asked, ...(usage ? { usage } : {}), ...(searches !== undefined ? { searches } : {}) };
		if (!apiKey) {
			if (!target) return { ok: false, error: "No web search is available: the endpoint's search is off and no search API key is set.", ...cost };
			return { ok: false, error: `The search did not work: ${fellBack ?? "the endpoint's search is not available"}. There is no search API to use instead.`, ...cost };
		}
		try {
			const body = await this.deps.searchApi(query, count, apiKey, signal);
			return { ok: true, via: "search API", body, ...(fellBack ? { fellBack } : {}), ...cost };
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			return { ok: false, error: fellBack ? `The endpoint's search was not available (${fellBack}), and the search API failed too: ${reason}` : reason, ...cost };
		}
	}
}
