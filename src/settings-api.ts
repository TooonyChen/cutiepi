// The settings routes of the HTTP API, under the same origin check and token as the
// rest. Secrets go in through PATCH and the model test and never come back out.
// No Pi imports here.

import type { Env, Hono } from "hono";
import type { ModelListOutcome, ModelTestOutcome, SearchTestOutcome, SettingsUpdate } from "./settings-controller.ts";
import type { SettingsView } from "./settings.ts";

export interface SettingsApiDeps {
	view(): Promise<SettingsView>;
	update(body: unknown): Promise<SettingsUpdate>;
	testModel(body: unknown): Promise<ModelTestOutcome>;
	listModels(body: unknown): Promise<ModelListOutcome>;
	testSearch(body: unknown): Promise<SearchTestOutcome>;
}

const NOT_JSON = Symbol("not json");

export function mountSettingsRoutes<E extends Env>(api: Hono<E>, deps: SettingsApiDeps): void {
	api.get("/settings", async (c) => c.json(await deps.view()));

	api.patch("/settings", async (c) => {
		const body: unknown = await c.req.json().catch(() => NOT_JSON);
		if (body === NOT_JSON) return c.json({ error: "send a JSON object with the settings to change", field: "" }, 400);
		const result = await deps.update(body);
		return result.ok ? c.json(result.view) : c.json({ error: result.error, field: result.field }, 400);
	});

	api.post("/settings/models/test", async (c) => {
		const body: unknown = await c.req.json().catch(() => NOT_JSON);
		if (body === NOT_JSON) return c.json({ error: "send a JSON object", field: "" }, 400);
		const outcome = await deps.testModel(body);
		if ("invalid" in outcome) return c.json({ error: outcome.error, field: outcome.field }, 400);
		return c.json(outcome);
	});

	api.post("/settings/models/search-test", async (c) => {
		const body: unknown = await c.req.json().catch(() => NOT_JSON);
		if (body === NOT_JSON) return c.json({ error: "send a JSON object", field: "" }, 400);
		const outcome = await deps.testSearch(body);
		if ("invalid" in outcome) return c.json({ error: outcome.error, field: outcome.field }, 400);
		return c.json(outcome);
	});

	api.post("/settings/models/list", async (c) => {
		const body: unknown = await c.req.json().catch(() => NOT_JSON);
		if (body === NOT_JSON) return c.json({ error: "send a JSON object", field: "" }, 400);
		const outcome = await deps.listModels(body);
		if ("invalid" in outcome) return c.json({ error: outcome.error, field: outcome.field }, 400);
		return c.json(outcome);
	});
}
