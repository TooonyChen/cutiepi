// Lists the models an endpoint offers: GET {baseUrl}/models with the key and a short
// timeout, for the settings window's "fetch models" button. It goes straight to the
// endpoint, not through a session. The key never appears in what comes back. No Pi
// imports here.

import { describeFailure, scrubKey } from "./model-check.ts";

export interface ModelListTarget {
	baseUrl: string;
	apiKey: string;
}

export interface ListedModel {
	id: string;
	name?: string;
}

export type ModelListResult = { ok: true; models: ListedModel[] } | { ok: false; error: string };

/** More than any endpoint should list. The rest is left out rather than sent to a phone. */
export const MAX_LISTED_MODELS = 1000;
/** A model list larger than this is not read. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_ID_CHARS = 200;
const MAX_NAME_CHARS = 200;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The entries of a model list, in the shapes endpoints use: `{data: [...]}`, `{models: [...]}` or a bare array. */
function entriesOf(body: unknown): unknown[] | undefined {
	if (Array.isArray(body)) return body;
	if (isObject(body)) {
		if (Array.isArray(body.data)) return body.data;
		if (Array.isArray(body.models)) return body.models;
	}
	return undefined;
}

/** One entry: an object with an `id` (or `name`, as some list it), or a bare string. */
function modelOf(entry: unknown): ListedModel | undefined {
	const clean = (value: unknown, max: number) => (typeof value === "string" && value.trim() !== "" && value.length <= max ? value.trim() : undefined);
	if (typeof entry === "string") {
		const id = clean(entry, MAX_ID_CHARS);
		return id && !/\s/.test(id) ? { id } : undefined;
	}
	if (!isObject(entry)) return undefined;
	const id = clean(entry.id, MAX_ID_CHARS) ?? clean(entry.model, MAX_ID_CHARS) ?? clean(entry.name, MAX_ID_CHARS);
	// A name with a space cannot be saved as a model name (settings.ts), so it is not offered.
	if (!id || /\s/.test(id)) return undefined;
	const name = clean(entry.display_name, MAX_NAME_CHARS) ?? clean(entry.name, MAX_NAME_CHARS);
	return name && name !== id ? { id, name } : { id };
}

/** The models in a response body, sorted by id, without duplicates, at most MAX_LISTED_MODELS. */
export function parseModelList(body: unknown): ListedModel[] | undefined {
	const entries = entriesOf(body);
	if (!entries) return undefined;
	const byId = new Map<string, ListedModel>();
	for (const entry of entries) {
		const model = modelOf(entry);
		if (model && !byId.has(model.id)) byId.set(model.id, model);
	}
	return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, MAX_LISTED_MODELS);
}

export async function listModels(target: ModelListTarget, timeoutMs = 10_000): Promise<ModelListResult> {
	const url = `${target.baseUrl.replace(/\/+$/, "")}/models`;
	const fail = (error: string): ModelListResult => ({ ok: false, error: scrubKey(error, target.apiKey) });
	try {
		const response = await fetch(url, {
			headers: { accept: "application/json", authorization: `Bearer ${target.apiKey}` },
			signal: AbortSignal.timeout(timeoutMs),
			redirect: "error",
		});
		const text = await response.text().catch(() => "");
		if (!response.ok) return fail(describeFailure(response.status, text));
		if (text.length > MAX_BODY_BYTES) return fail("the endpoint's model list is too large to read");
		let body: unknown;
		try {
			body = JSON.parse(text);
		} catch {
			return fail("the endpoint did not answer with a model list (not JSON)");
		}
		const models = parseModelList(body);
		if (!models) return fail("the endpoint did not answer with a model list");
		if (models.length === 0) return fail("the endpoint lists no models");
		return { ok: true, models };
	} catch (error) {
		const reason =
			error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")
				? `no answer within ${Math.round(timeoutMs / 1000)} seconds`
				: `could not reach the endpoint: ${error instanceof Error ? error.message : String(error)}`;
		return fail(reason);
	}
}
