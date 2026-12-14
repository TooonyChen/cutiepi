// The skill routes of the HTTP API: list, read and delete, as the owner decided. There is no
// route that creates or edits a skill: the assistant manages skills itself, and the person can ask
// it to. No Pi imports here.

import type { Env, Hono } from "hono";
import type { SkillVersion } from "./skill-tracker.ts";
import type { SkillFile, SkillProblem, SkillView } from "./skills.ts";

export interface SkillsApiDeps {
	list(): { skills: SkillView[]; problems: SkillProblem[]; directory: string };
	read(id: string): { skill: SkillView; text: string; textTruncated: boolean; files: Array<SkillFile & { text?: string; truncated?: boolean; binary?: boolean }>; history: SkillVersion[] } | undefined;
	delete(id: string): { removed: true } | { refused: "unknown_skill" | "bundled" | "outside" };
}

const fail = (error: string, code?: string) => ({ error, ...(code ? { code } : {}) });

export function mountSkillRoutes<E extends Env>(api: Hono<E>, deps: SkillsApiDeps): void {
	api.get("/skills", (c) => c.json(deps.list()));

	api.get("/skills/:id", (c) => {
		const found = deps.read(c.req.param("id"));
		return found ? c.json(found) : c.json(fail("there is no such skill"), 404);
	});

	api.delete("/skills/:id", (c) => {
		const outcome = deps.delete(c.req.param("id"));
		if ("removed" in outcome) return c.json(outcome);
		if (outcome.refused === "unknown_skill") return c.json(fail("there is no such skill", outcome.refused), 404);
		if (outcome.refused === "bundled") return c.json(fail("this skill ships with cutiepi and cannot be deleted", outcome.refused), 409);
		return c.json(fail("that is not a skill in the skills directory", outcome.refused), 400);
	});
}
