// Settings the app can change while the daemon runs: the models, the search model,
// the Telegram bot and quiet hours. A value saved from the app wins over the
// environment; the environment supplies the rest. This module works out the values
// in effect, checks a change before anything is saved, and builds what GET shows.
// Secrets (API keys, the bot token) go in and never come out. No Pi imports here.

import { type Config, type FollowerDraft, isLocalSearchModel, type ModelConfig } from "./config.ts";
import { type Effort, effortList, FALLBACK_EFFORTS, isEffort, MAX_EFFORTS } from "./effort.ts";
import { parseQuietHours } from "./outbox.ts";
import { IANA_TIMEZONE_HINT, namedTimezone } from "./timezone.ts";
import type { EndpointSearchTarget } from "./endpoint-search.ts";
import { isWebSearchMode, type StoredModel, type StoredSettings, type WebSearchMode } from "./settings-store.ts";
import { type EffectiveVoice, parseVoicePatch, resolveVoice, type VoiceView, voiceView } from "./voice-settings.ts";

/** The settings in effect, wherever each value comes from. Holds the secrets: never send it anywhere. */
export interface EffectiveSettings {
	main: {
		baseUrl: string | null;
		id: string | null;
		apiKey: string | null;
		contextWindow: number;
		maxTokens: number;
		effort: Effort | null;
		efforts: Effort[] | null;
		webSearch: WebSearchMode;
	};
	/** null: background sessions run on the main model. */
	background: FollowerModel | null;
	/** null: follow-up checks run on the background model (or the main model when there is none). */
	checker: FollowerModel | null;
	searchModel: string;
	telegram: { token: string | null; chatId: number | null };
	quietHours: string;
	quietHoursTimezone: string | null;
	/** Speech to text (voice-settings.ts). */
	voice: EffectiveVoice;
}

/**
 * A model that follows another where it has no value of its own: the background model follows the
 * main model, the checker model the background model in effect (which may be the main model).
 */
export interface FollowerModel {
	baseUrl: string | null;
	id: string;
	apiKey: string | null;
	contextWindow: number;
	maxTokens: number;
	effort: Effort | null;
	efforts: Effort[] | null;
	webSearch: WebSearchMode;
	/** The fields whose value in effect is the followed model's, because this model has none of its own. */
	inherited: InheritedField[];
}

/** What a follower takes from the model it follows. */
type FollowedModel = Pick<FollowerModel, "baseUrl" | "apiKey" | "contextWindow" | "maxTokens" | "effort" | "webSearch">;

export type TelegramState = "off" | "starting" | "running" | "error";

export interface TelegramStatus {
	state: TelegramState;
	error?: string;
	/** The bot's username, once Telegram has said it. */
	bot?: string;
	/** Chats that wrote while no chat was bound, newest first. */
	waiting: Array<{ chatId: number; name: string; at: string }>;
}

export interface ModelView {
	baseUrl: string | null;
	id: string | null;
	apiKeySet: boolean;
	contextWindow: number;
	maxTokens: number;
	/** The thinking effort asked of the model; null asks for none (the endpoint's default). */
	effort: Effort | null;
	/** The efforts the endpoint said this model has, in its order; [] when it has none; null when not known. */
	efforts: Effort[] | null;
	/** "endpoint": web searches use the endpoint's own search, with the search API as the fallback. "off": the search API only. */
	webSearch: WebSearchMode;
}

/**
 * Fields the background model takes from the main model when it has no value of its own (saved, or
 * from the environment's CUTIEPI_BACKGROUND_*). `apiKey` stands for `apiKeySet` in the view.
 */
export type InheritedField = "baseUrl" | "apiKey" | "contextWindow" | "maxTokens" | "effort" | "webSearch";

/** A follower model as GET shows it. */
export type FollowerView = Omit<ModelView, "baseUrl" | "id"> & { baseUrl: string; id: string; inherited: InheritedField[] };

/** What GET /api/v1/settings answers. No secret is in it, only whether one is set. */
export interface SettingsView {
	models: {
		main: ModelView;
		/** `inherited` lists the fields whose value shown is the main model's: it follows the main model there. */
		background: FollowerView | null;
		/** Follow-up checks. `inherited` lists the fields taken from the background model in effect (which may be the main model). */
		checker: FollowerView | null;
		ready: boolean;
		/** The efforts to offer for a model whose own efforts are not known. */
		fallbackEfforts: Effort[];
	};
	search: { model: string; available: string[] };
	telegram: { tokenSet: boolean; chatId: number | null } & TelegramStatus;
	quietHours: string;
	quietHoursTimezone: string | null;
	voice: VoiceView;
}

/** A saved value wins; `null` was cleared on purpose; absent falls back to the environment. */
const pick = <T>(saved: T | null | undefined, fallback: T | undefined): T | null => (saved !== undefined ? saved : (fallback ?? null));

export function resolveSettings(config: Config, stored: StoredSettings): EffectiveSettings {
	const savedMain: StoredModel = stored.models?.main ?? {};
	const main = {
		baseUrl: pick(savedMain.baseUrl, config.model.baseUrl),
		id: pick(savedMain.id, config.model.id),
		apiKey: pick(savedMain.apiKey, config.model.apiKey),
		contextWindow: savedMain.contextWindow ?? config.model.contextWindow,
		maxTokens: savedMain.maxTokens ?? config.model.maxTokens,
		// A model the endpoint said has no thinking levels is never sent an effort.
		effort: savedMain.efforts?.length === 0 ? null : (savedMain.effort ?? null),
		efforts: savedMain.efforts ?? null,
		webSearch: savedMain.webSearch ?? "off",
	};

	// The background model takes the main model's endpoint and key unless it has its own; the checker model takes the background model's.
	const background = resolveFollower(stored.models?.background, config.backgroundModel, main);
	const checker = resolveFollower(stored.models?.checker, config.checkerModel, background ?? main);

	return {
		main,
		background,
		checker,
		searchModel: stored.search?.model ?? config.searchModel,
		telegram: { token: pick(stored.telegram?.token, config.telegram?.token), chatId: pick(stored.telegram?.chatId, config.telegram?.chatId) },
		quietHours: stored.quietHours ?? config.quietHours,
		quietHoursTimezone: stored.quietHoursTimezone ?? null,
		voice: resolveVoice(config.voice, stored.voice),
	};
}

/**
 * A model that follows `followed` where it has nothing of its own, saved or from the environment.
 * null when it is not set up (saved as null, or neither saved nor in the environment) or has no name.
 */
function resolveFollower(saved: StoredModel | null | undefined, env: FollowerDraft | undefined, followed: FollowedModel): FollowerModel | null {
	if (saved === null || (saved === undefined && !env)) return null;
	const own: StoredModel = saved ?? {};
	const id = pick(own.id, env?.id);
	if (!id) return null;
	const ownBaseUrl = pick(own.baseUrl, env?.baseUrl);
	const ownApiKey = pick(own.apiKey, env?.apiKey);
	const ownContextWindow = own.contextWindow ?? env?.contextWindow;
	const ownMaxTokens = own.maxTokens ?? env?.maxTokens;
	// A model the endpoint said has no thinking levels has its own answer: none.
	const ownEffort = own.efforts?.length === 0 || (own.effort !== undefined && own.effort !== null);
	const ownWebSearch = own.webSearch !== undefined && own.webSearch !== null;
	const inherited: InheritedField[] = [];
	if (ownBaseUrl === null) inherited.push("baseUrl");
	if (ownApiKey === null) inherited.push("apiKey");
	if (ownContextWindow === undefined) inherited.push("contextWindow");
	if (ownMaxTokens === undefined) inherited.push("maxTokens");
	if (!ownEffort) inherited.push("effort");
	if (!ownWebSearch) inherited.push("webSearch");
	return {
		baseUrl: ownBaseUrl ?? followed.baseUrl,
		id,
		apiKey: ownApiKey ?? followed.apiKey,
		contextWindow: ownContextWindow ?? followed.contextWindow,
		maxTokens: ownMaxTokens ?? followed.maxTokens,
		// The followed model's effort only where this model may have it: not known, or one of its own.
		effort:
			own.efforts?.length === 0
				? null
				: (own.effort ?? (followed.effort && (!own.efforts || own.efforts.includes(followed.effort)) ? followed.effort : null)),
		efforts: own.efforts ?? null,
		// Like its other fields, the followed model's choice unless it has one of its own.
		webSearch: own.webSearch ?? followed.webSearch,
		inherited,
	};
}

function complete(model: Omit<EffectiveSettings["main"], "efforts" | "webSearch">): ModelConfig | undefined {
	const { baseUrl, id, apiKey, effort } = model;
	return baseUrl && id && apiKey
		? { baseUrl, id, apiKey, contextWindow: model.contextWindow, maxTokens: model.maxTokens, ...(effort ? { effort } : {}) }
		: undefined;
}

/** The model the front session runs on. Undefined while none is configured. */
export const mainModel = (settings: EffectiveSettings): ModelConfig | undefined => complete(settings.main);

/** The model background sessions run on. Undefined means the main model. */
export const backgroundModel = (settings: EffectiveSettings): ModelConfig | undefined => (settings.background ? complete(settings.background) : undefined);

/** The model follow-up checks run on. Undefined means the background model (or the main model). */
export const checkerModel = (settings: EffectiveSettings): ModelConfig | undefined => (settings.checker ? complete(settings.checker) : undefined);

/** Which model a kind of session runs on. */
export type ModelSlot = "main" | "background" | "checker";

/** The settings of the model a kind of session runs on, after falling back: checker to background to main. */
export function modelIn(settings: EffectiveSettings, which: ModelSlot): EffectiveSettings["main"] | FollowerModel {
	if (which === "checker" && settings.checker) return settings.checker;
	if (which !== "main" && settings.background) return settings.background;
	return settings.main;
}

/** The complete model a kind of session runs on, after falling back. Undefined while no main model is configured. */
export function modelConfigIn(settings: EffectiveSettings, which: ModelSlot): ModelConfig | undefined {
	return (which === "checker" ? checkerModel(settings) : undefined) ?? (which !== "main" ? backgroundModel(settings) : undefined) ?? mainModel(settings);
}

/**
 * Where a session's web searches go first: its model's endpoint while that model's own search is
 * switched on, else undefined. `background` is the model background sessions run on, `checker` the
 * one follow-up checks run on, each after falling back (checker to background to main).
 */
export function searchTarget(settings: EffectiveSettings, which: ModelSlot): EndpointSearchTarget | undefined {
	const config = modelConfigIn(settings, which);
	if (!config || modelIn(settings, which).webSearch !== "endpoint") return undefined;
	return { baseUrl: config.baseUrl, id: config.id, apiKey: config.apiKey };
}

export function settingsView(settings: EffectiveSettings, telegram: TelegramStatus, searchModels: readonly string[]): SettingsView {
	const { main, background, checker } = settings;
	const follower = (model: FollowerModel) => ({
		baseUrl: model.baseUrl ?? "",
		id: model.id,
		apiKeySet: model.apiKey !== null,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		effort: model.effort,
		efforts: model.efforts && [...model.efforts],
		webSearch: model.webSearch,
		inherited: [...model.inherited],
	});
	return {
		models: {
			main: { baseUrl: main.baseUrl, id: main.id, apiKeySet: main.apiKey !== null, contextWindow: main.contextWindow, maxTokens: main.maxTokens, effort: main.effort, efforts: main.efforts && [...main.efforts], webSearch: main.webSearch },
			background: background ? follower(background) : null,
			checker: checker ? follower(checker) : null,
			ready: mainModel(settings) !== undefined,
			fallbackEfforts: [...FALLBACK_EFFORTS],
		},
		search: { model: settings.searchModel, available: [...searchModels] },
		telegram: {
			tokenSet: settings.telegram.token !== null,
			chatId: settings.telegram.chatId,
			state: telegram.state,
			...(telegram.error !== undefined ? { error: telegram.error } : {}),
			...(telegram.bot !== undefined ? { bot: telegram.bot } : {}),
			waiting: telegram.waiting.map((entry) => ({ ...entry })),
		},
		quietHours: settings.quietHours,
		quietHoursTimezone: settings.quietHoursTimezone,
		voice: voiceView(settings.voice),
	};
}

/** Replaces every secret in a text, for error messages and log lines that may quote a request or a URL. */
export function redactSecrets(text: string, secrets: ReadonlyArray<string | null | undefined>): string {
	let out = text;
	for (const secret of secrets) {
		if (secret && secret.length >= 4) out = out.split(secret).join("[redacted]");
	}
	return out;
}

/** Whether two endpoint addresses are the same server: scheme, host and port. False when either is absent or not an address. */
export function sameOrigin(a: string | null | undefined, b: string | null | undefined): boolean {
	if (!a || !b) return false;
	try {
		return new URL(a).origin === new URL(b).origin;
	} catch {
		return false;
	}
}

/** What a test of another address says when the request gave no key for it. */
export const SAVED_KEY_STAYS = "the saved API key is only sent to the saved address. Give the key of the address to test";

// ---------- changes ----------

export type PatchResult = { ok: true; next: StoredSettings } | { ok: false; error: string; field: string };

class PatchError extends Error {
	constructor(
		readonly field: string,
		message: string,
	) {
		super(message);
	}
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
	for (const key of Object.keys(value)) {
		if (!allowed.includes(key)) throw new PatchError(path ? `${path}.${key}` : key, `${path ? `${path}.${key}` : key} is not a setting`);
	}
}

/** An http(s) address. The message never repeats the value: someone may paste a key into the wrong box. */
function baseUrl(value: unknown, field: string): string | null {
	if (value === null) return null;
	if (typeof value !== "string") throw new PatchError(field, `${field} must be text or null`);
	const trimmed = value.trim().replace(/\/+$/, "");
	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		throw new PatchError(field, `${field} must be an http or https address, such as https://api.example.com/v1`);
	}
	if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
		throw new PatchError(field, `${field} must be an http or https address without a user name or password in it`);
	}
	return trimmed;
}

function modelId(value: unknown, field: string): string | null {
	if (value === null) return null;
	if (typeof value !== "string" || value.trim() === "" || value.length > 200 || /\s/.test(value.trim())) {
		throw new PatchError(field, `${field} must be a model name without spaces, or null`);
	}
	return value.trim();
}

function secret(value: unknown, field: string): string | null {
	if (value === null) return null;
	if (typeof value !== "string" || value.trim() === "" || value.length > 4096 || /\s/.test(value.trim())) {
		throw new PatchError(field, `${field} must be a non-empty text without spaces, or null to clear it`);
	}
	return value.trim();
}

function count(value: unknown, field: string, min: number): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > 100_000_000) {
		throw new PatchError(field, `${field} must be a whole number of at least ${min}`);
	}
	return value;
}

function effort(value: unknown, field: string): Effort | null {
	if (value === null || isEffort(value)) return value;
	throw new PatchError(field, `${field} must be one word of letters, digits, hyphens or underscores (at most 32), or null for the endpoint's default`);
}

function efforts(value: unknown, field: string): Effort[] | null {
	if (value === null) return null;
	const list = effortList(value);
	if (!list || (value as unknown[]).length > MAX_EFFORTS) throw new PatchError(field, `${field} must be a list of at most ${MAX_EFFORTS} efforts (as the endpoint names them), or null when not known`);
	return list;
}

function webSearch(value: unknown, field: string): WebSearchMode | null {
	if (value === null || isWebSearchMode(value)) return value;
	throw new PatchError(field, `${field} must be "endpoint" (the endpoint's own web search), "off", or null`);
}

function modelPatch(raw: unknown, path: string, base: StoredModel): StoredModel {
	if (!isObject(raw)) throw new PatchError(path, `${path} must be an object`);
	onlyKeys(raw, ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens", "effort", "efforts", "webSearch"], path);
	const next: StoredModel = { ...base };
	if ("baseUrl" in raw) next.baseUrl = baseUrl(raw.baseUrl, `${path}.baseUrl`);
	if ("id" in raw) next.id = modelId(raw.id, `${path}.id`);
	if ("apiKey" in raw) next.apiKey = secret(raw.apiKey, `${path}.apiKey`);
	if ("contextWindow" in raw) next.contextWindow = count(raw.contextWindow, `${path}.contextWindow`, 1024);
	if ("maxTokens" in raw) next.maxTokens = count(raw.maxTokens, `${path}.maxTokens`, 16);
	if ("effort" in raw) next.effort = effort(raw.effort, `${path}.effort`);
	if ("webSearch" in raw) next.webSearch = webSearch(raw.webSearch, `${path}.webSearch`);
	if ("efforts" in raw) next.efforts = efforts(raw.efforts, `${path}.efforts`);
	// What the endpoint said about one model says nothing about another.
	else if ("id" in raw && next.id !== base.id) delete next.efforts;
	return next;
}

/** Checks the model fields of a request on their own, as the model test takes them. */
export function parseModelFields(raw: Record<string, unknown>, keys: readonly ("baseUrl" | "id" | "apiKey" | "effort")[]): { ok: true; fields: StoredModel } | { ok: false; error: string; field: string } {
	try {
		const picked = Object.fromEntries(keys.filter((key) => key in raw).map((key) => [key, raw[key]]));
		return { ok: true, fields: modelPatch(picked, "", {}) };
	} catch (error) {
		if (error instanceof PatchError) return { ok: false, error: error.message.replace(/^\./, ""), field: error.field.replace(/^\./, "") };
		throw error;
	}
}

export interface PatchContext {
	config: Config;
	/** zg's local embedding models. Empty when zg could not be asked: then only the name is checked. */
	searchModels: readonly string[];
}

/**
 * Applies a PATCH body to the saved settings. Either every part is valid and the new
 * settings come back, or nothing changes and the first problem is named by its field.
 */
export function applySettingsPatch(stored: StoredSettings, body: unknown, context: PatchContext): PatchResult {
	try {
		if (!isObject(body)) throw new PatchError("", "send a JSON object with the settings to change");
		onlyKeys(body, ["models", "search", "telegram", "quietHours", "quietHoursTimezone", "voice"], "");
		const next: StoredSettings = structuredClone(stored);

		if ("models" in body) {
			const models = body.models;
			if (!isObject(models)) throw new PatchError("models", "models must be an object");
			onlyKeys(models, ["main", "background", "checker"], "models");
			next.models = { ...next.models };
			if ("main" in models) next.models.main = modelPatch(models.main, "models.main", next.models.main ?? {});
			if ("background" in models) {
				next.models.background = models.background === null ? null : modelPatch(models.background, "models.background", next.models.background ?? {});
			}
			if ("checker" in models) {
				next.models.checker = models.checker === null ? null : modelPatch(models.checker, "models.checker", next.models.checker ?? {});
			}
		}

		if ("search" in body) {
			const search = body.search;
			if (!isObject(search)) throw new PatchError("search", "search must be an object");
			onlyKeys(search, ["model"], "search");
			const model = search.model;
			// A remote model would send every transcript to a third party. Only local ones.
			if (typeof model !== "string" || !isLocalSearchModel(model) || (context.searchModels.length > 0 && !context.searchModels.includes(model))) {
				throw new PatchError("search.model", "search.model must be one of zg's local embedding models, as listed in search.available");
			}
			next.search = { model };
		}

		if ("telegram" in body) {
			const telegram = body.telegram;
			if (!isObject(telegram)) throw new PatchError("telegram", "telegram must be an object");
			onlyKeys(telegram, ["token", "chatId"], "telegram");
			next.telegram = { ...next.telegram };
			if ("token" in telegram) {
				const token = telegram.token;
				if (token !== null && (typeof token !== "string" || !/^\d+:[\w-]{20,}$/.test(token.trim()))) {
					throw new PatchError("telegram.token", "telegram.token must be a bot token as BotFather gives it (digits, a colon, then letters), or null");
				}
				next.telegram.token = token === null ? null : token.trim();
			}
			if ("chatId" in telegram) {
				const chatId = telegram.chatId;
				if (chatId !== null && (typeof chatId !== "number" || !Number.isSafeInteger(chatId) || chatId === 0)) {
					throw new PatchError("telegram.chatId", "telegram.chatId must be a chat id (a whole number) or null");
				}
				next.telegram.chatId = chatId;
			}
		}

		if ("quietHours" in body) {
			const quiet = body.quietHours;
			if (typeof quiet !== "string") throw new PatchError("quietHours", 'quietHours must be text such as "23:00-08:00" or "off"');
			try {
				parseQuietHours(quiet);
			} catch (error) {
				throw new PatchError("quietHours", error instanceof Error ? error.message : String(error));
			}
			next.quietHours = quiet.trim().toLowerCase() === "off" ? "off" : quiet.trim();
		}

		if ("quietHoursTimezone" in body) {
			const raw = body.quietHoursTimezone;
			if (raw === null) delete next.quietHoursTimezone;
			else {
				const zone = namedTimezone(raw);
				if (!zone) throw new PatchError("quietHoursTimezone", IANA_TIMEZONE_HINT);
				next.quietHoursTimezone = zone;
			}
		}

		if ("voice" in body) {
			const voice = parseVoicePatch(body.voice, next.voice ?? {});
			if (!voice.ok) throw new PatchError(voice.field, voice.error);
			next.voice = voice.next;
		}

		// A background model needs a name, from the change or from what is already there.
		if (next.models?.background) {
			const effective = resolveSettings(context.config, next);
			if (!effective.background) throw new PatchError("models.background.id", "models.background.id must name the model background sessions run on");
		}
		// So does a checker model.
		if (next.models?.checker) {
			const effective = resolveSettings(context.config, next);
			if (!effective.checker) throw new PatchError("models.checker.id", "models.checker.id must name the model follow-up checks run on");
		}
		return { ok: true, next };
	} catch (error) {
		if (error instanceof PatchError) return { ok: false, error: error.message, field: error.field };
		throw error;
	}
}

/** Two settings differ in what a part of the daemon has to act on. */
export const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
