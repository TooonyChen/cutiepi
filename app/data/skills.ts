// The skills on the daemon (docs/api.md "Skills") as signals: the list, fetched when the socket is
// ready and again on every `skills` event; reading one in full; deleting an added one. The app
// only views and deletes: the assistant writes and changes skills itself. A daemon from
// before skills answers 404, and the settings show no section. No UI here.

import { signal } from "nsh";
import { type Api, ApiError } from "./api";
import type { SkillDetail, SkillList, SkillView } from "./types";

/** Who a skill came from, as the app says it: shipped with cutiepi, added by the person, written by the assistant, or added (a daemon that does not say by whom). */
export type SkillOrigin = "bundled" | "person" | "assistant" | "added";

/**
 * Where a skill came from: the daemon's `author` (since the skills index), else `bundled` from its
 * `source`; an added skill from a daemon that does not say who wrote it is just added.
 */
export function skillOrigin(skill: SkillView): SkillOrigin {
  const author = skill.author;
  if (author === "assistant" || author === "person" || author === "bundled") return author as SkillOrigin;
  return skill.source === "bundled" ? "bundled" : "added";
}

export type SkillReadResult = { ok: true; detail: SkillDetail } | { ok: false; gone: boolean; reason: string };
export type SkillDeleteResult = { ok: true } | { ok: false; code?: string; reason: string };

export type Skills = ReturnType<typeof createSkills>;

export function createSkills(api: Api, fail: (error: unknown) => void) {
  const list = signal<SkillList | null>(null);
  /** null until the daemon answered; false when it has no skills routes (404). */
  const available = signal<boolean | null>(null);
  let seq = 0;

  async function refresh() {
    const mine = ++seq;
    try {
      const next = await api.skills();
      if (mine !== seq) return;
      available.set(true);
      list.set({ directory: next.directory ?? "", skills: next.skills ?? [], problems: next.problems ?? [] });
    } catch (error) {
      if (mine !== seq) return;
      if (error instanceof ApiError && error.status === 404) {
        available.set(false);
        list.set(null);
        return;
      }
      fail(error);
    }
  }

  return {
    list,
    available,
    refresh,
    /** One skill in full. A skill deleted meanwhile is `gone`. */
    async read(id: string): Promise<SkillReadResult> {
      try {
        return { ok: true, detail: await api.skill(id) };
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return { ok: false, gone: true, reason: error.message };
        fail(error);
        return { ok: false, gone: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
    /** Deletes an added skill; the list follows (the daemon's `skills` event comes too). */
    async remove(id: string): Promise<SkillDeleteResult> {
      try {
        await api.deleteSkill(id);
        const current = list();
        if (current) list.set({ ...current, skills: current.skills.filter((skill) => skill.id !== id) });
        return { ok: true };
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 401) {
          return { ok: false, reason: error.message, ...(error.code ? { code: error.code } : {}) };
        }
        fail(error);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}
