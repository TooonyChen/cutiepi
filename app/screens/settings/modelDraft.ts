// What is typed for one model before it is saved, and the change it makes. The key is
// typed here and sent once; it is never read from the daemon (which never sends it) and
// is emptied after a save. An empty key field keeps the saved key. The effort is chosen,
// not typed: "" is the default (none asked for). The choices are the model's own efforts, as
// the endpoint listed them, or the daemon's fallback list for a model it said nothing about.
// Choosing a model from the endpoint's list also fills its context window and output limit,
// unless they were typed by hand since. The endpoint's own web search is a switch; on the
// background model null follows the main model's choice.

import { signal } from "nsh";
import type { ListedModel, ModelCheckFields, ModelPatch, ModelView, WebSearchMode } from "../../data/types";
import { s } from "../../strings";

export type ModelField = "baseUrl" | "id" | "apiKey" | "contextWindow" | "maxTokens";

/** The fields in the order they are shown. */
export const MODEL_FIELDS: readonly ModelField[] = ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens"];

export type ModelDraft = ReturnType<typeof createModelDraft>;

/** The two numbers an endpoint may give for a model. */
type Limit = "contextWindow" | "maxTokens";

/** `fallback`: the efforts offered while the model's own are not known. */
export function createModelDraft(fallback: () => readonly string[] = () => []) {
  const values = {
    baseUrl: signal(""),
    id: signal(""),
    apiKey: signal(""),
    contextWindow: signal(""),
    maxTokens: signal(""),
  };
  /** The chosen effort; "" is the default. */
  const effort = signal("");
  /** What the endpoint said about the model's efforts; [] when it does not reason; null when not known. */
  const efforts = signal<string[] | null>(null);
  /** Limits filled from the endpoint's list, and limits typed by hand (which a choice does not overwrite). */
  const fromEndpoint = signal<Partial<Record<Limit, boolean>>>({});
  const typedLimits = new Set<Limit>();
  /**
   * The endpoint's own web search: as the daemon showed it (on the background model, the choice in
   * effect, which may be the main model's), or as switched here; null follows the main model.
   */
  const webSearch = signal<WebSearchMode | null>(null);
  /** Something was typed since the draft was last filled from the daemon. */
  const dirty = signal(false);
  const errors = signal<Partial<Record<ModelField | "effort" | "webSearch", string>>>({});

  /** Fills the draft from what the daemon says. The key field stays empty. */
  function load(view: ModelView | null, fallback?: ModelView) {
    const source = view ?? fallback;
    values.baseUrl.set(view?.baseUrl ?? "");
    values.id.set(view?.id ?? "");
    values.apiKey.set("");
    values.contextWindow.set(source ? String(source.contextWindow) : "");
    values.maxTokens.set(source ? String(source.maxTokens) : "");
    effort.set(source?.effort ?? "");
    efforts.set(view?.efforts ?? null);
    webSearch.set(view?.webSearch ?? null);
    fromEndpoint.set({});
    typedLimits.clear();
    dirty.set(false);
  }

  /** The efforts offered for the model: its own, or the fallback when they are not known. */
  const choices = (): readonly string[] => efforts() ?? fallback();

  /** An effort the model does not have falls back to the default. */
  function fitEffort() {
    if (effort() && !choices().includes(effort())) effort.set("");
  }

  /** A model chosen from the endpoint's list: its name, its efforts, and the limits it gave. */
  function choose(model: ListedModel) {
    values.id.set(model.id);
    efforts.set(model.efforts ? [...model.efforts] : null);
    fitEffort();
    const filled = { ...fromEndpoint() };
    for (const limit of ["contextWindow", "maxTokens"] as const) {
      const value = model[limit];
      if (value === undefined || typedLimits.has(limit)) continue;
      values[limit].set(String(value));
      filled[limit] = true;
    }
    fromEndpoint.set(filled);
    dirty.set(true);
    if (errors().id) {
      const next = { ...errors() };
      delete next.id;
      errors.set(next);
    }
  }

  /** Switches the endpoint's search, or (null) makes the background model follow the main model again. */
  function setWebSearch(value: WebSearchMode | null) {
    webSearch.set(value);
    dirty.set(true);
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
    // A name typed by hand: nothing is known about its efforts.
    if (field === "id") {
      efforts.set(null);
      fitEffort();
    }
    if (field === "contextWindow" || field === "maxTokens") {
      typedLimits.add(field);
      if (fromEndpoint()[field]) fromEndpoint.set({ ...fromEndpoint(), [field]: false });
    }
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
  function patch(saved: ModelView | null, withEffort = false, withEfforts = false, withWebSearch = false): { ok: true; patch: ModelPatch } | { ok: false } {
    const out: ModelPatch = withEffort ? effortChange(saved) : {};
    if (withWebSearch && webSearch() !== (saved?.webSearch ?? null)) out.webSearch = webSearch();
    if (withEfforts && JSON.stringify(efforts()) !== JSON.stringify(saved?.efforts ?? null)) out.efforts = efforts();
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
    const last = field.split(".").pop() as ModelField | "effort" | "webSearch";
    if (last !== "effort" && last !== "webSearch" && !MODEL_FIELDS.includes(last)) return false;
    errors.set({ [last]: message });
    return true;
  }

  return {
    values,
    effort,
    efforts,
    webSearch,
    setWebSearch,
    fromEndpoint,
    dirty,
    errors,
    load,
    set,
    choose,
    choices,
    setEffort,
    patch,
    testFields,
    listFields,
    refuse,
    clearErrors: () => errors.set({}),
  };
}
