// Runs the settings while the daemon runs: reads what was saved, takes changes from
// the API, saves them, and tells each part of the daemon what changed. The parts
// themselves (models, Telegram, search, quiet hours) are reached through hooks, so
// this module has no Pi imports.

import type { Config, ModelConfig } from "./config.ts";
import { checkModel, type ModelCheckResult } from "./model-check.ts";
import {
	applySettingsPatch,
	backgroundModel,
	type EffectiveSettings,
	mainModel,
	parseModelFields,
	resolveSettings,
	sameJson,
	type SettingsView,
	settingsView,
	type TelegramStatus,
} from "./settings.ts";
import type { SettingsStore, StoredSettings } from "./settings-store.ts";

export interface SettingsHooks {
	/** `main` undefined: no model is configured. `background` undefined: the main model. */
	applyModels(main: ModelConfig | undefined, background: ModelConfig | undefined): void;
	applySearchModel(model: string): void;
	applyQuietHours(value: string): void;
	applyTelegram(token: string | null, chatId: number | null): Promise<void>;
	telegramStatus(): TelegramStatus;
	/** What GET shows changed. Clients are told to fetch it again. */
	changed(): void;
	log(line: string): void;
}

export type SettingsUpdate = { ok: true; view: SettingsView } | { ok: false; error: string; field: string };
export type ModelTestOutcome = ModelCheckResult | { invalid: true; error: string; field: string };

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
		this.hooks.applyModels(mainModel(s), backgroundModel(s));
		if (!mainModel(s)) this.hooks.log("settings: no model is configured yet. Choose one in the app's settings; until then messages get a short answer saying so.");
		this.hooks.applySearchModel(s.searchModel);
		this.hooks.applyQuietHours(s.quietHours);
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

		if (!sameJson([before.main, before.background], [after.main, after.background])) {
			this.hooks.applyModels(mainModel(after), backgroundModel(after));
			this.hooks.log(`settings: the model is now ${mainModel(after)?.id ?? "not configured"}${after.background ? `, background tasks use ${after.background.id}` : ""}`);
		}
		if (before.searchModel !== after.searchModel) {
			this.hooks.applySearchModel(after.searchModel);
			this.hooks.log(`settings: history search now uses ${after.searchModel}; the index is rebuilt on the next search`);
		}
		if (before.quietHours !== after.quietHours) {
			this.hooks.applyQuietHours(after.quietHours);
			this.hooks.log(`settings: quiet hours are now ${after.quietHours}`);
		}
		if (!sameJson(before.telegram, after.telegram)) await this.hooks.applyTelegram(after.telegram.token, after.telegram.chatId);
		this.hooks.changed();
		return { ok: true, view: await this.view() };
	}

	/**
	 * Sends one tiny request to a model endpoint. Values in the body replace the saved ones
	 * for this check only; nothing is saved.
	 */
	async testModel(body: unknown): Promise<ModelTestOutcome> {
		if (typeof body !== "object" || body === null || Array.isArray(body)) return { invalid: true, error: "send a JSON object", field: "" };
		const raw = body as Record<string, unknown>;
		for (const key of Object.keys(raw)) {
			if (!["which", "baseUrl", "id", "apiKey"].includes(key)) return { invalid: true, error: `${key} is not part of a model test`, field: key };
		}
		if (raw.which !== "main" && raw.which !== "background") return { invalid: true, error: 'which must be "main" or "background"', field: "which" };
		const parsed = parseModelFields(raw, ["baseUrl", "id", "apiKey"]);
		if (!parsed.ok) return { invalid: true, error: parsed.error, field: parsed.field };
		// A background model that is not set up separately is the main model.
		const saved = raw.which === "background" ? (this.settings.background ?? this.settings.main) : this.settings.main;
		const pick = <T>(override: T | null | undefined, fallback: T | null) => (override !== undefined ? override : fallback);
		const baseUrl = pick(parsed.fields.baseUrl, saved.baseUrl);
		const id = pick(parsed.fields.id, saved.id);
		const apiKey = pick(parsed.fields.apiKey, saved.apiKey);
		if (!baseUrl) return { ok: false, error: "no endpoint address is set for this model" };
		if (!id) return { ok: false, error: "no model name is set" };
		if (!apiKey) return { ok: false, error: "no API key is set for this model" };
		return checkModel({ baseUrl, id, apiKey }, this.checkTimeoutMs);
	}
}
