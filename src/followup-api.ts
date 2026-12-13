// The follow-up routes of the HTTP API, under the same origin check and token as the rest:
// list the items with their state and recent checks, end or delete one, check one now.
// There is no route that writes an observation: only the runtime records what a check
// found. No Pi imports here.

import type { Hono } from "hono";
import type { RunNowRefusal } from "./followup-runner.ts";
import type { FollowupView } from "./followups.ts";

export interface FollowupApiDeps {
	list(): FollowupView[];
	get(id: string): FollowupView | undefined;
	/** Ends an active item as cancelled. Undefined when there is no such item or it has ended already. */
	end(id: string, reason: string): FollowupView | undefined;
	remove(id: string): boolean;
	runNow(id: string): { started: true } | { refused: RunNowRefusal };
}

export const RUN_NOW_REASONS: Record<RunNowRefusal, string> = {
	unknown_followup: "There is no such follow-up.",
	not_active: "The follow-up has ended, so it is not checked any more.",
	checking: "A check is running right now. Try again when it has finished.",
	no_model: "No model is configured, so nothing can be checked.",
};

export function mountFollowupRoutes(api: Hono, deps: FollowupApiDeps): void {
	api.get("/followups", (c) => c.json({ followups: deps.list() }));

	api.get("/followups/:id", (c) => {
		const followup = deps.get(c.req.param("id"));
		return followup ? c.json({ followup }) : c.json({ error: "there is no such follow-up" }, 404);
	});

	api.post("/followups/:id/end", async (c) => {
		const id = c.req.param("id");
		const body = (await c.req.json().catch(() => ({}))) as { reason?: unknown } | null;
		const reason = body && typeof body === "object" && typeof body.reason === "string" ? body.reason : "ended by the person";
		const existing = deps.get(id);
		if (!existing) return c.json({ error: "there is no such follow-up" }, 404);
		const ended = deps.end(id, reason);
		if (!ended) return c.json({ error: "the follow-up has already ended", code: "not_active", followup: existing }, 409);
		return c.json({ followup: ended });
	});

	api.delete("/followups/:id", (c) => (deps.remove(c.req.param("id")) ? c.json({ removed: true }) : c.json({ error: "there is no such follow-up" }, 404)));

	api.post("/followups/:id/check", (c) => {
		const outcome = deps.runNow(c.req.param("id"));
		if ("started" in outcome) return c.json({ started: true }, 202);
		const refusal = { started: false, code: outcome.refused, reason: RUN_NOW_REASONS[outcome.refused] };
		return outcome.refused === "unknown_followup" ? c.json({ error: "there is no such follow-up", ...refusal }, 404) : c.json(refusal, 409);
	});
}
