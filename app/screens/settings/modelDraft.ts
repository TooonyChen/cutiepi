// What is typed for one model before it is saved, and the change it makes. The key is
// typed here and sent once; it is never read from the daemon (which never sends it) and
// is emptied after a save. An empty key field keeps the saved key. The effort is chosen,
// not typed: "" is the default (none asked for).

import { signal } from "nsh";
import type { ModelCheckFields, ModelPatch, ModelView } from "../../data/types";
import { s } from "../../strings";

export type ModelField = "baseUrl" | "id" | "apiKey" | "contextWindow" | "maxTokens";

/** The fields in the order they are shown. */
export const MODEL_FIELDS: readonly ModelField[] = ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens"];

export type ModelDraft = ReturnType<typeof createModelDraft>;

export function createModelDraft() {
  const values = {
    baseUrl: signal(""),
    id: signal(""),
    apiKey: signal(""),
    contextWindow: signal(""),
    maxTokens: signal(""),
  };
  /** The chosen effort; "" is the default. */
  const effort = signal("");
  /** Something was typed since the draft was last filled from the daemon. */
  const dirty = signal(false);
  const errors = signal<Partial<Record<ModelField | "effort", string>>>({});

  /** Fills the draft from what the daemon says. The key field stays empty. */
  function load(view: ModelView | null, fallback?: ModelView) {
    const source = view ?? fallback;
    values.baseUrl.set(view?.baseUrl ?? "");
    values.id.set(view?.id ?? "");
    values.apiKey.set("");
    values.contextWindow.set(source ? String(source.contextWindow) : "");
    values.maxTokens.set(source ? String(source.maxTokens) : "");
    effort.set(source?.effort ?? "");
    dirty.set(false);
  }

  function setEffort(value: string) {
    effort.set(value);
    dirty.set(true);
    if (errors().effort) errors.set({});
  }

  /** The chosen effort when it is not the saved one: a string, or null for the default. */
  const effortChange = (saved: ModelView | null): { effort?: string | null } =>
    effort() !== (saved?.effort ?? "") ? { effort: effort() || null } : {};

  function set(field: ModelField, value: string) {
    values[field].set(value);
    dirty.set(true);
    if (errors()[field]) {
      const next = { ...errors() };
      delete next[field];
      errors.set(next);
    }
  }

  /**
   * The change against what is saved: only fields that differ, an empty endpoint or name
   * clears it (no fallback to the environment), an empty key keeps the saved one. A number
   * that is not a whole number is refused here, by field, before anything is sent.
   */
  function patch(saved: ModelView | null, withEffort = false): { ok: true; patch: ModelPatch } | { ok: false } {
    const out: ModelPatch = withEffort ? effortChange(saved) : {};
    const local: Partial<Record<ModelField, string>> = {};
    for (const field of ["baseUrl", "id"] as const) {
      const typed = values[field]().trim();
      if (typed !== (saved?.[field] ?? "")) out[field] = typed === "" ? null : typed;
    }
    const key = values.apiKey().trim();
    if (key) out.apiKey = key;
    for (const field of ["contextWindow", "maxTokens"] as const) {
      const typed = values[field]().trim();
      if (saved && typed === String(saved[field])) continue;
      if (!/^\d+$/.test(typed)) {
        local[field] = field === "contextWindow" ? s.errContextWindow : s.errMaxTokens;
        continue;
      }
      out[field] = Number(typed);
    }
    if (Object.keys(local).length > 0) {
      errors.set(local);
      return { ok: false };
    }
    return { ok: true, patch: out };
  }

  /**
   * The values typed for a test of the connection: those not typed are the saved ones. The
   * effort goes too when it differs from the saved one and the daemon knows efforts.
   */
  function testFields(saved: ModelView | null = null, withEffort = false): ModelCheckFields {
    const out: ModelCheckFields = {};
    const baseUrl = values.baseUrl().trim();
    const id = values.id().trim();
    const apiKey = values.apiKey().trim();
    if (baseUrl) out.baseUrl = baseUrl;
    if (id) out.id = id;
    if (apiKey) out.apiKey = apiKey;
    return withEffort ? { ...out, ...effortChange(saved) } : out;
  }

  /** The endpoint and key typed, for the list of the endpoint's models: those not typed are the saved ones. */
  function listFields(): { baseUrl?: string; apiKey?: string } {
    const out: { baseUrl?: string; apiKey?: string } = {};
    const baseUrl = values.baseUrl().trim();
    const apiKey = values.apiKey().trim();
    if (baseUrl) out.baseUrl = baseUrl;
    if (apiKey) out.apiKey = apiKey;
    return out;
  }

  /** Shows the daemon's refusal next to the field it named; false when the field is not one of these. */
  function refuse(field: string, message: string): boolean {
    const last = field.split(".").pop() as ModelField | "effort";
    if (last !== "effort" && !MODEL_FIELDS.includes(last)) return false;
    errors.set({ [last]: message });
    return true;
  }

  return { values, effort, dirty, errors, load, set, setEffort, patch, testFields, listFields, refuse, clearErrors: () => errors.set({}) };
}
