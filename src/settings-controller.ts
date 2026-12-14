// Runs the settings while the daemon runs: reads what was saved, takes changes from
// the API, saves them, and tells each part of the daemon what changed. The parts
// themselves (models, Telegram, search, quiet hours) are reached through hooks, so
// this module has no Pi imports.

import type { Config, ModelConfig } from "./config.ts";
import type { Effort } from "./effort.ts";
import { type SearchShape, type SearchTestResult, testEndpointSearch } from "./endpoint-search.ts";
import { checkModel, type ModelCheckResult } from "./model-check.ts";
import { listModels, type ModelListResult } from "./model-list.ts";
import {
	applySettingsPatch,
	backgroundModel,
	checkerModel,
	modelIn,
	type EffectiveSettings,
	mainModel,
	parseModelFields,
	resolveSettings,
	sameJson,
	sameOrigin,
	SAVED_KEY_STAYS,
	type SettingsView,
	settingsView,
	type TelegramStatus,
} from "./settings.ts";
import type { SettingsStore, StoredSettings } from "./settings-store.ts";
import { voiceChangeLine } from "./voice-settings.ts";

export interface SettingsHooks {
	/** `main` undefined: no model is configured. `background` undefined: the main model. `checker` undefined: the background model. */
	applyModels(main: ModelConfig | undefined, background: ModelConfig | undefined, checker: ModelConfig | undefined): void;
	applySearchModel(model: string): void;
	applyQuietHours(value: string, timezone: string | null): void;
	applyTelegram(token: string | null, chatId: number | null): Promise<void>;
	telegramStatus(): TelegramStatus;
	/** What GET shows changed. Clients are told to fetch it again. */
	changed(): void;
	log(line: string): void;
}

export type SettingsUpdate = { ok: true; view: SettingsView } | { ok: false; error: string; field: string };
type Invalid = { invalid: true; error: string; field: string };
export type ModelTestOutcome = ModelCheckResult | Invalid;
export type ModelListOutcome = ModelListResult | Invalid;
export type SearchTestOutcome = SearchTestResult | { ok: false; error: string } | Invalid;

/** A model as a check or a list sees it: the saved values with the ones in the request over them. */
interface CheckedModel {
	baseUrl: string | null;
	id: string | null;
	apiKey: string | null;
	effort: Effort | null;
}

export class SettingsController {
	private stored: StoredSettings;
	private settings: EffectiveSettings;
	private queue: Promise<unknown> = Promise.resolve();

	constructor(
		private readonly config: Config,
		private readonly store: SettingsStore,
		private readonly hooks: SettingsHooks,
		/** zg's local embedding models, asked for once at start. */
		private readonly searchModels: Promise<string[]>,
		private readonly checkTimeoutMs = 15_000,
		private readonly listTimeoutMs = 10_000,
		/** How the search test asks for the endpoint's search, and how long it waits. */
		private readonly searchTest: { shape?: SearchShape; timeoutMs?: number; onRequest?: (payload: Record<string, unknown>) => void } = {},
	) {
		this.stored = store.read();
		this.settings = resolveSettings(config, this.stored);
	}

	/** The settings in effect. Holds secrets: for the daemon's own use only. */
	get effective(): EffectiveSettings {
		return this.settings;
	}

	/** Hands every part its starting value. */
	async start(): Promise<void> {
		const s = this.settings;
		this.hooks.applyModels(mainModel(s), backgroundModel(s), checkerModel(s));
		if (!mainModel(s)) this.hooks.log("settings: no model is configured yet. Choose one in the app's settings; until then messages get a short answer saying so.");
		this.hooks.applySearchModel(s.searchModel);
		this.hooks.applyQuietHours(s.quietHours, s.quietHoursTimezone);
		await this.hooks.applyTelegram(s.telegram.token, s.telegram.chatId);
	}

	async view(): Promise<SettingsView> {
		return settingsView(this.settings, this.hooks.telegramStatus(), await this.searchModels);
	}

	/** Checks a change, saves it, and applies what it changed. Nothing is saved when any part is wrong. */
	update(body: unknown): Promise<SettingsUpdate> {
		const job = this.queue.then(() => this.updateNow(body));
		this.queue = job.catch(() => undefined);
		return job;
	}

	private async updateNow(body: unknown): Promise<SettingsUpdate> {
		const result = applySettingsPatch(this.stored, body, { config: this.config, searchModels: await this.searchModels });
		if (!result.ok) return result;
		const before = this.settings;
		const after = resolveSettings(this.config, result.next);
		this.store.write(result.next);
		this.stored = result.next;
		this.settings = after;

		// The change is saved. Every part hears of it, also when another part failed to take it.
		const apply = async (what: string, run: () => void | Promise<void>) => {
			try {
				await run();
			} catch (error) {
				this.hooks.log(`settings: ${what} could not be applied, though the change is saved: ${error instanceof Error ? error.message : String(error)}`);
			}
		};
		if (!sameJson([before.main, before.background, before.checker], [after.main, after.background, after.checker])) {
			await apply("the models", () => {
				this.hooks.applyModels(mainModel(after), backgroundModel(after), checkerModel(after));
				const effort = (model: { effort: Effort | null; webSearch: string }) =>
					[model.effort ? `effort ${model.effort}` : "", model.webSearch === "endpoint" ? "the endpoint's own web search" : ""].filter(Boolean).map((part) => ` (${part})`).join("");
				this.hooks.log(
					`settings: the model is now ${mainModel(after) ? `${after.main.id}${effort(after.main)}` : "not configured"}${after.background ? `, background tasks use ${after.background.id}${effort(after.background)}` : ""}${after.checker ? `, follow-up checks use ${after.checker.id}${effort(after.checker)}` : ""}`,
				);
			});
		}
		if (before.searchModel !== after.searchModel) {
			await apply("the search model", () => {
				this.hooks.applySearchModel(after.searchModel);
				this.hooks.log(`settings: history search now uses ${after.searchModel}; the index is rebuilt on the next search`);
			});
		}
		if (before.quietHours !== after.quietHours || before.quietHoursTimezone !== after.quietHoursTimezone) {
			await apply("quiet hours", () => {
				this.hooks.applyQuietHours(after.quietHours, after.quietHoursTimezone);
				this.hooks.log(`settings: quiet hours are now ${after.quietHours} (${after.quietHoursTimezone ?? "daemon local time"})`);
			});
		}
		// Speech to text reads the settings for every recording; there is nothing to restart.
		if (!sameJson(before.voice, after.voice)) await apply("speech to text", () => this.hooks.log(voiceChangeLine(after.voice)));
		if (!sameJson(before.telegram, after.telegram)) await apply("Telegram", () => this.hooks.applyTelegram(after.telegram.token, after.telegram.chatId));
		await apply("the notice to clients", () => this.hooks.changed());
		return { ok: true, view: await this.view() };
	}

	/**
	 * Reads a model check's or list's body: `which` and the fields it may hold, each replacing
	 * the saved value for this call only. A background model that is not set up separately is
	 * the main model, and one that is takes the main model's endpoint, key and effort where it
	 * has none of its own (as resolveSettings does); a checker model the same, after the
	 * background model. The saved key goes to the saved address only: a request that names an
	 * address on another server has to bring that server's key.
	 */
	private requested(body: unknown, keys: readonly ("baseUrl" | "id" | "apiKey" | "effort")[], what: string): CheckedModel | Invalid {
		if (typeof body !== "object" || body === null || Array.isArray(body)) return { invalid: true, error: "send a JSON object", field: "" };
		const raw = body as Record<string, unknown>;
		for (const key of Object.keys(raw)) {
			if (key !== "which" && !(keys as readonly string[]).includes(key)) return { invalid: true, error: `${key} is not part of ${what}`, field: key };
		}
		if (raw.which !== "main" && raw.which !== "background" && raw.which !== "checker") return { invalid: true, error: 'which must be "main", "background" or "checker"', field: "which" };
		const parsed = parseModelFields(raw, keys);
		if (!parsed.ok) return { invalid: true, error: parsed.error, field: parsed.field };
		const saved = modelIn(this.settings, raw.which);
		const pick = <T>(override: T | null | undefined, fallback: T | null) => (override !== undefined ? override : fallback);
		const elsewhere = typeof parsed.fields.baseUrl === "string" && !sameOrigin(parsed.fields.baseUrl, saved.baseUrl);
		if (elsewhere && parsed.fields.apiKey === undefined && saved.apiKey) return { invalid: true, error: `apiKey: ${SAVED_KEY_STAYS}`, field: "apiKey" };
		return {
			baseUrl: pick(parsed.fields.baseUrl, saved.baseUrl),
			id: pick(parsed.fields.id, saved.id),
			apiKey: pick(parsed.fields.apiKey, saved.apiKey),
			effort: pick(parsed.fields.effort, saved.effort),
		};
	}

	/**
	 * Sends one tiny request to a model endpoint, with the model's effort when it has one.
	 * Values in the body replace the saved ones for this check only; nothing is saved.
	 */
	async testModel(body: unknown): Promise<ModelTestOutcome> {
		const model = this.requested(body, ["baseUrl", "id", "apiKey", "effort"], "a model test");
		if ("invalid" in model) return model;
		const { baseUrl, id, apiKey, effort } = model;
		if (!baseUrl) return { ok: false, error: "no endpoint address is set for this model" };
		if (!id) return { ok: false, error: "no model name is set" };
		if (!apiKey) return { ok: false, error: "no API key is set for this model" };
		return checkModel({ baseUrl, id, apiKey, ...(effort ? { effort } : {}) }, this.checkTimeoutMs);
	}

	/**
	 * Asks the endpoint's own web search one question that needs a search, and says whether it
	 * evidently searched and what it cost. Values in the body replace the saved ones for this test
	 * only; nothing is saved. The switch itself does not matter: this is how to find out whether to
	 * turn it on.
	 */
	async testSearch(body: unknown): Promise<SearchTestOutcome> {
		const model = this.requested(body, ["baseUrl", "id", "apiKey"], "a search test");
		if ("invalid" in model) return model;
		const { baseUrl, id, apiKey } = model;
		if (!baseUrl) return { ok: false, error: "no endpoint address is set for this model" };
		if (!id) return { ok: false, error: "no model name is set" };
		if (!apiKey) return { ok: false, error: "no API key is set for this model" };
		return testEndpointSearch({ baseUrl, id, apiKey }, this.searchTest);
	}

	/** Lists the models an endpoint offers. Values in the body replace the saved ones for this call only. */
	async listModels(body: unknown): Promise<ModelListOutcome> {
		const model = this.requested(body, ["baseUrl", "apiKey"], "a model list");
		if ("invalid" in model) return model;
		const { baseUrl, apiKey } = model;
		if (!baseUrl) return { ok: false, error: "no endpoint address is set for this model" };
		if (!apiKey) return { ok: false, error: "no API key is set for this model" };
		return listModels({ baseUrl, apiKey }, this.listTimeoutMs);
	}
}
