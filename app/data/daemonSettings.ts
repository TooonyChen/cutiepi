// The daemon's own settings (models, history search, the Telegram bot, quiet hours) as
// signals: GET /api/v1/settings when the socket is ready and again on every `settings`
// event, PATCH to change them, the model test and the list of an endpoint's models. Secrets are only ever sent, never kept:
// the view the daemon returns says whether one is set and nothing more. No UI here.

import { computed, signal } from "nsh";
import { type Api, ApiError } from "./api";
import type { ModelCheckFields, ModelListResult, ModelTestResult, SearchTestResult, SettingsPatch, SettingsView, VoicePatch, VoiceTestResult } from "./types";

/** A refused change: the field the daemon named (a dotted path, "" for the whole body) and its English text. */
export type SettingsRefusal = { ok: false; field: string; message: string };
export type SaveResult = { ok: true; view: SettingsView } | SettingsRefusal;
export type TestResult = ModelTestResult | SettingsRefusal;
/** `unsupported`: the daemon has no search test (404). */
export type SearchTestOutcome = SearchTestResult | SettingsRefusal | { ok: false; unsupported: true };
/** `unsupported`: the daemon is too old to list models (404). */
export type ListResult = ModelListResult | SettingsRefusal | { ok: false; unsupported: true };

export type DaemonSettings = ReturnType<typeof createDaemonSettings>;

export function createDaemonSettings(api: Api, fail: (error: unknown) => void) {
  const view = signal<SettingsView | null>(null);
  /** null until the daemon answered once; false when it is too old to have settings (404). */
  const supported = signal<boolean | null>(null);
  /** Names of Telegram chats seen in the waiting list, so a bound chat keeps its name in the app. */
  const chatNames = signal<Record<number, string>>({});
  let seq = 0;

  function show(next: SettingsView) {
    const waiting = next.telegram.waiting;
    if (waiting.length > 0) {
      const names = { ...chatNames() };
      for (const chat of waiting) names[chat.chatId] = chat.name;
      chatNames.set(names);
    }
    view.set(next);
  }

  async function refresh() {
    const mine = ++seq;
    try {
      const next = await api.settings();
      if (mine !== seq) return;
      supported.set(true);
      show(next);
    } catch (error) {
      if (mine !== seq) return;
      if (error instanceof ApiError && error.status === 404) {
        supported.set(false);
        view.set(null);
        return;
      }
      fail(error);
    }
  }

  function refusal(error: unknown): SettingsRefusal {
    if (error instanceof ApiError && error.status === 400) return { ok: false, field: error.field ?? "", message: error.message };
    fail(error);
    return { ok: false, field: "", message: error instanceof Error ? error.message : String(error) };
  }

  return {
    view,
    supported,
    /** The main model is known to be missing. Unknown (an old daemon, not loaded yet) is not missing. */
    notReady: computed(() => view()?.models.ready === false),
    /** The name a chat had in the waiting list, while the app has seen it. */
    chatName: (chatId: number): string | undefined => chatNames()[chatId],
    refresh,
    async save(patch: SettingsPatch): Promise<SaveResult> {
      try {
        const next = await api.patchSettings(patch);
        // A newer answer replaces anything still in flight.
        seq++;
        show(next);
        return { ok: true, view: next };
      } catch (error) {
        return refusal(error);
      }
    },
    async testModel(body: { which: "main" | "background" } & ModelCheckFields): Promise<TestResult> {
      try {
        return await api.testModel(body);
      } catch (error) {
        return refusal(error);
      }
    },
    /** Asks the endpoint's own web search one question, with what is typed (the saved values for the rest). Nothing is saved. */
    async searchTest(body: { which: "main" | "background" } & ModelCheckFields): Promise<SearchTestOutcome> {
      try {
        return await api.searchTest(body);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return { ok: false, unsupported: true };
        return refusal(error);
      }
    },
    /** Sends the daemon's test tone to the voice provider with what is typed (the saved values for the rest). */
    async testVoice(body: VoicePatch): Promise<VoiceTestResult | SettingsRefusal> {
      try {
        return await api.testVoice(body);
      } catch (error) {
        return refusal(error);
      }
    },
    /** The models an endpoint offers, with the endpoint and key given here or the saved ones. */
    async listModels(body: { which: "main" | "background"; baseUrl?: string; apiKey?: string }): Promise<ListResult> {
      try {
        return await api.listModels(body);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return { ok: false, unsupported: true };
        return refusal(error);
      }
    },
  };
}
