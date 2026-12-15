// The follow-up routes of the HTTP API, under the same origin check and token as the rest:
// list the items with their state and recent checks, end, delete, snooze or check one now.
// There is no route that writes an observation: only the runtime records what a check
// found. No Pi imports here.

import type { Env, Hono } from "hono";
import type { RunNowRefusal, SnoozeRefusal } from "./followup-runner.ts";
import type { FollowupCheck, FollowupView } from "./followups.ts";

export interface FollowupApiDeps {
	list(): FollowupView[];
	get(id: string): FollowupView | undefined;
	/** Ends an active item as cancelled. Undefined when there is no such item or it has ended already. */
	end(id: string, reason: string): FollowupView | undefined;
	remove(id: string): boolean;
	/** One check of an item, with what the check session did. Undefined when the item or the check is not kept. */
	check(id: string, n: number): FollowupCheck | undefined;
	runNow(id: string): { started: true } | { refused: RunNowRefusal };
	snooze(id: string): { followup: FollowupView } | { refused: SnoozeRefusal };
}

export const RUN_NOW_REASONS: Record<RunNowRefusal, string> = {
	unknown_followup: "There is no such follow-up.",
	not_active: "The follow-up has ended, so it is not checked any more.",
	checking: "A check is running right now. Try again when it has finished.",
	no_model: "No model is configured, so nothing can be checked.",
};

export function mountFollowupRoutes<E extends Env>(api: Hono<E>, deps: FollowupApiDeps): void {
	api.get("/followups", (c) => c.json({ followups: deps.list() }));

	api.get("/followups/:id", (c) => {
		const followup = deps.get(c.req.param("id"));
		return followup ? c.json({ followup }) : c.json({ error: "there is no such follow-up" }, 404);
	});

	// Read only. The record holds text from pages: data for the person, never fed to a model.
	api.get("/followups/:id/checks/:n", (c) => {
		const raw = c.req.param("n");
		const n = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
		if (!Number.isSafeInteger(n) || n < 1) return c.json({ error: "n must be a whole number of at least 1" }, 400);
		if (!deps.get(c.req.param("id"))) return c.json({ error: "there is no such follow-up" }, 404);
		const check = deps.check(c.req.param("id"), n);
		return check ? c.json({ check }) : c.json({ error: "this check is not kept" }, 404);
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

	api.post("/followups/:id/snooze", (c) => {
		const outcome = deps.snooze(c.req.param("id"));
		if ("followup" in outcome) return c.json(outcome);
		const code = outcome.refused;
		return c.json({ code, reason: RUN_NOW_REASONS[code] }, code === "unknown_followup" ? 404 : 409);
	});

	api.post("/followups/:id/check", (c) => {
		const outcome = deps.runNow(c.req.param("id"));
		if ("started" in outcome) return c.json({ started: true }, 202);
		const refusal = { started: false, code: outcome.refused, reason: RUN_NOW_REASONS[outcome.refused] };
		return outcome.refused === "unknown_followup" ? c.json({ error: "there is no such follow-up", ...refusal }, 404) : c.json(refusal, 409);
	});
}
