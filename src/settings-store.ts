// The settings the app saves: <dataDir>/settings.json. It holds secrets (an API key,
// a bot token), so only the owner may read it, and it is replaced in one step so a
// crash never leaves half a file. What it does not hold comes from the environment.
// No Pi imports here.

import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { type Effort, effortList, isEffort } from "./effort.ts";
import { namedTimezone } from "./timezone.ts";
import { cleanVoice, type StoredVoice } from "./voice-settings.ts";

/**
 * One model as saved. A field that is absent comes from the environment. `null` was
 * cleared on purpose and also hides what the environment says.
 */
export interface StoredModel {
	baseUrl?: string | null;
	id?: string | null;
	apiKey?: string | null;
	contextWindow?: number;
	maxTokens?: number;
	/** The thinking effort. `null` or absent: none is asked for (the background model takes the main model's). */
	effort?: Effort | null;
	/** The efforts the endpoint said this model has, in its order; `[]`: no thinking. `null` or absent: not known. */
	efforts?: Effort[] | null;
	/** The endpoint's own web search. `null` or absent: off (the background model takes the main model's). */
	webSearch?: WebSearchMode | null;
}

/** Whether a model's web searches use the endpoint's own search: "off" (the default) or "endpoint". */
export type WebSearchMode = "off" | "endpoint";
export const isWebSearchMode = (value: unknown): value is WebSearchMode => value === "off" || value === "endpoint";

export interface StoredSettings {
	models?: {
		main?: StoredModel;
		/** `null`: background sessions use the main model, whatever the environment says. */
		background?: StoredModel | null;
		/** `null`: follow-up checks use the background model (or the main model), whatever the environment says. */
		checker?: StoredModel | null;
	};
	search?: { model?: string };
	telegram?: { token?: string | null; chatId?: number | null };
	quietHours?: string;
	quietHoursTimezone?: string;
	/** Speech to text (voice-settings.ts). */
	voice?: StoredVoice;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string | null => value === null || typeof value === "string";
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0;

/** Keeps only the fields that have the right shape, so a hand-edited file cannot crash the daemon. */
function cleanModel(raw: unknown): StoredModel | undefined {
	if (!isObject(raw)) return undefined;
	const model: StoredModel = {};
	if (isText(raw.baseUrl)) model.baseUrl = raw.baseUrl;
	if (isText(raw.id)) model.id = raw.id;
	if (isText(raw.apiKey)) model.apiKey = raw.apiKey;
	if (isCount(raw.contextWindow)) model.contextWindow = raw.contextWindow;
	if (isCount(raw.maxTokens)) model.maxTokens = raw.maxTokens;
	if (raw.effort === null || isEffort(raw.effort)) model.effort = raw.effort;
	const efforts = raw.efforts === null ? null : effortList(raw.efforts);
	if (efforts !== undefined) model.efforts = efforts;
	if (raw.webSearch === null || isWebSearchMode(raw.webSearch)) model.webSearch = raw.webSearch;
	return model;
}

export function cleanSettings(raw: unknown): StoredSettings {
	if (!isObject(raw)) return {};
	const settings: StoredSettings = {};
	if (isObject(raw.models)) {
		const main = cleanModel(raw.models.main);
		const background = raw.models.background === null ? null : cleanModel(raw.models.background);
		const checker = raw.models.checker === null ? null : cleanModel(raw.models.checker);
		settings.models = { ...(main ? { main } : {}), ...(background !== undefined ? { background } : {}), ...(checker !== undefined ? { checker } : {}) };
	}
	if (isObject(raw.search) && typeof raw.search.model === "string") settings.search = { model: raw.search.model };
	if (isObject(raw.telegram)) {
		const { token, chatId } = raw.telegram;
		settings.telegram = {
			...(isText(token) ? { token } : {}),
			...(chatId === null || (typeof chatId === "number" && Number.isSafeInteger(chatId)) ? { chatId } : {}),
		};
	}
	if (typeof raw.quietHours === "string") settings.quietHours = raw.quietHours;
	const timezone = namedTimezone(raw.quietHoursTimezone);
	if (timezone !== undefined) settings.quietHoursTimezone = timezone;
	const voice = cleanVoice(raw.voice);
	if (voice) settings.voice = voice;
	return settings;
}

export class SettingsStore {
	constructor(
		private readonly file: string,
		private readonly log: (line: string) => void = () => {},
	) {}

	/**
	 * What was saved. A missing file is no settings. A file that cannot be read (torn,
	 * edited by hand) is reported once and treated as no settings: the environment still
	 * works, and the next save replaces the file.
	 */
	read(): StoredSettings {
		if (!existsSync(this.file)) return {};
		try {
			return cleanSettings(JSON.parse(readFileSync(this.file, "utf8")));
		} catch (error) {
			// The message says where the JSON broke. It never quotes the file's content.
			this.log(`settings: ${this.file} could not be read (${error instanceof SyntaxError ? "not valid JSON" : "unreadable"}), so the environment is used until the settings are saved again`);
			return {};
		}
	}

	/** Replaces the file in one step: a crash leaves the old file or the new one, never half of one. */
	write(settings: StoredSettings): void {
		const temp = `${this.file}.${process.pid}.tmp`;
		writeFileSync(temp, `${JSON.stringify(settings, null, "\t")}\n`, { mode: 0o600 });
		// The mode given above is masked by the umask, so it is set again.
		chmodSync(temp, 0o600);
		renameSync(temp, this.file);
	}
}
