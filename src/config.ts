// Daemon configuration, read from the environment. No Pi imports here.

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserConfig } from "./browser.ts";
import type { Effort } from "./effort.ts";
import type { SearchShape } from "./endpoint-search.ts";
import { DEFAULT_FOLLOWUP_LIMITS, type FollowupLimits } from "./followup-runner.ts";
import { DEFAULT_REVIEW_LIMITS, type ReviewLimits } from "./review-runner.ts";
import { parseQuietHours } from "./outbox.ts";
import type { VoiceStyle } from "./voice-formats.ts";
import type { VoiceDraft } from "./voice-settings.ts";

export interface ModelConfig {
	/** Base URL of an OpenAI-compatible endpoint, including the /v1 suffix if it has one. */
	baseUrl: string;
	apiKey: string;
	id: string;
	contextWindow: number;
	maxTokens: number;
	/** The thinking effort asked of the model. Absent: nothing is sent, the endpoint's default. */
	effort?: Effort;
}

/**
 * A model as the environment describes it. Any of the first three may be missing: the
 * daemon starts without a model, and the settings saved from the app can fill it in.
 */
export interface ModelDraft {
	baseUrl?: string;
	apiKey?: string;
	id?: string;
	contextWindow: number;
	maxTokens: number;
}

/** The background or checker model from the environment. A missing endpoint or key is the model's it follows. */
export interface FollowerDraft {
	id: string;
	baseUrl?: string;
	apiKey?: string;
	/** Absent: the followed model's. The background model always has them (the environment's defaults). */
	contextWindow?: number;
	maxTokens?: number;
}

export interface Config {
	/** Everything the daemon persists lives under this directory. */
	dataDir: string;
	host: string;
	/** 0 lets the OS pick a free port. */
	port: number;
	/** The settings saved from the app (see settings.ts) win over this. */
	model: ModelDraft;
	/** The model background sessions run on. The front session's model when absent. */
	backgroundModel?: FollowerDraft;
	/** The model follow-up checks run on. The background model's (or the main model's) when absent. */
	checkerModel?: FollowerDraft;
	/** Append every outgoing model request to <dataDir>/logs/requests.jsonl. */
	logRequests: boolean;
	/** Directory background sessions work in. */
	workspaceDir: string;
	/** The embedding model zg uses for history search. One of its local models. */
	searchModel: string;
	/** Local hours in which messages nobody asked for are held back, as "23:00-08:00", or "off". */
	quietHours: string;
	/** Telegram as a user channel. Without a token (here or in the saved settings) there is no bot. */
	telegram?: {
		token?: string;
		/** The one chat that is served. Without it the bot serves nobody and logs who wrote. */
		chatId?: number;
		apiRoot?: string;
	};
	/** Speech to text from the environment (CUTIEPI_VOICE_*). The settings saved from the app win over this. */
	voice?: VoiceDraft;
	/** Web origins whose pages may use the channel and the API, for a client that runs in a browser. */
	allowedOrigins: string[];
	/** Present when background sessions get a browser. */
	browser?: BrowserConfig;
	/** The front session's web tools. Absent: the defaults, and no search. */
	web?: {
		/** The text of one fetched page is cut at this many characters. */
		fetchMaxChars: number;
		/** A Brave Search API key: the search API, and the fallback of the endpoint's own search. */
		braveApiKey?: string;
		/** How a request asks for the endpoint's own web search. Absent: `options` (`web_search_options: {}`). */
		endpointSearchShape?: SearchShape;
	};
	/** The web build of the app, served at the daemon's address. Absent when no app is served. */
	appDir?: string;
	/**
	 * The redirect URI connectors' OAuth sign-ins use, served by the daemon at `/oauth/callback`
	 * (CUTIEPI_OAUTH_REDIRECT_URL). Absent: a loopback callback on the daemon's machine per sign-in.
	 */
	oauthRedirectUrl?: string;
	/** The GitHub CLI program (CUTIEPI_GH). Absent: `gh` on the PATH. */
	gh?: string;
	/** When follow-ups are checked and what a check may spend. Absent: DEFAULT_FOLLOWUP_LIMITS. */
	followups?: FollowupLimits;
	/**
	 * The reviews of finished tasks (M22): how many a day (0 turns them off) and what one may spend.
	 * Only the daily count comes from the environment (CUTIEPI_REVIEW_DAILY_RUNS). Absent: DEFAULT_REVIEW_LIMITS.
	 */
	reviews?: ReviewLimits;
	limits: {
		/** Background sessions that may run at the same time. */
		maxLiveSessions: number;
		taskTimeoutMs: number;
		/** How long a background session waits for an answer to a question. */
		askTimeoutMs: number;
		/** Input plus output tokens one task may spend. */
		taskTokenBudget: number;
		/** A model call that shows no sign of life for this long is given up on. 0 turns the check off. */
		modelSilenceMs: number;
		/** The front session may not stay in one turn longer than this. 0 turns the check off. */
		frontTurnTimeoutMs: number;
	};
	rotation: {
		/** Rotate the front session once its context holds this many tokens, at a quiet moment. */
		atTokens: number;
		/** The hard ceiling: from this many tokens on, rotate as soon as the front session's turn has ended. */
		hardAtTokens: number;
		/** Nothing is rotated until the conversation has been quiet for this long (the hard ceiling excepted). */
		quietMs: number;
		/** Rotate after this much time without any activity. */
		idleMs: number;
		/** Local hour (0 to 23) of the nightly fallback. -1 turns it off. */
		nightlyHour: number;
		/** How often the daemon checks whether to rotate. 0 turns automatic rotation off. */
		checkIntervalMs: number;
		/** How many raw messages of the previous session the new one starts with. */
		recentTurns: number;
	};
}

export class ConfigError extends Error {}

/** An optional text setting: undefined when unset or blank. */
function text(env: Record<string, string | undefined>, name: string): string | undefined {
	return env[name]?.trim() || undefined;
}

/**
 * An optional endpoint address: http or https, without a user name or password, as the settings
 * take one from the app. The message never repeats the value: a key may have been pasted there.
 */
function address(env: Record<string, string | undefined>, name: string): string | undefined {
	const raw = text(env, name);
	if (!raw) return undefined;
	let url: URL | undefined;
	try {
		url = new URL(raw);
	} catch {
		// Reported below.
	}
	if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
		throw new ConfigError(`${name} must be an http or https address without a user name or password in it, such as https://api.example.com/v1.`);
	}
	return raw;
}

function integer(env: Record<string, string | undefined>, name: string, fallback: number, min = 0): number {
	const raw = env[name]?.trim();
	if (!raw) return fallback;
	const value = Number(raw);
	if (!Number.isInteger(value) || value < min) throw new ConfigError(`${name} must be an integer of at least ${min}, got "${raw}".`);
	return value;
}

/**
 * Only models that run on this machine. A remote embedding model would send every
 * handoff and transcript to a third party, which nobody should switch on by a typo.
 * The settings saved from the app are held to the same rule.
 */
export const isLocalSearchModel = (value: string): boolean => /^local\/[\w.-]+$/.test(value);

function searchModel(env: Record<string, string | undefined>): string {
	const value = env.CUTIEPI_SEARCH_MODEL?.trim() || "local/multilingual-e5-small";
	if (!isLocalSearchModel(value)) {
		throw new ConfigError(`CUTIEPI_SEARCH_MODEL must be one of zg's local models, such as local/multilingual-e5-small, got "${value}".`);
	}
	return value;
}

/** Set CUTIEPI_BACKGROUND_MODEL to run background sessions on another model, by default at the same endpoint. */
function backgroundModel(env: Record<string, string | undefined>, contextWindow: number): Pick<Config, "backgroundModel"> {
	const model = followerDraft(env, "CUTIEPI_BACKGROUND", { contextWindow, maxTokens: integer(env, "CUTIEPI_MAX_TOKENS", 8192) });
	return model ? { backgroundModel: model } : {};
}

/**
 * Set CUTIEPI_CHECKER_MODEL to run follow-up checks on another model, by default at the background
 * model's endpoint. A context window or output limit it is not given follows the background model's.
 */
function checkerModel(env: Record<string, string | undefined>): Pick<Config, "checkerModel"> {
	const model = followerDraft(env, "CUTIEPI_CHECKER");
	return model ? { checkerModel: model } : {};
}

/**
 * `<prefix>_MODEL`, `_BASE_URL`, `_API_KEY`, `_CONTEXT_WINDOW` and `_MAX_TOKENS`. Undefined without a
 * model name. Without `defaults` a missing context window or output limit stays missing (followed).
 */
function followerDraft(env: Record<string, string | undefined>, prefix: string, defaults?: { contextWindow: number; maxTokens: number }): FollowerDraft | undefined {
	const id = text(env, `${prefix}_MODEL`);
	if (!id) return undefined;
	const baseUrl = address(env, `${prefix}_BASE_URL`);
	const apiKey = text(env, `${prefix}_API_KEY`);
	const contextWindow = defaults ? integer(env, `${prefix}_CONTEXT_WINDOW`, defaults.contextWindow) : env[`${prefix}_CONTEXT_WINDOW`]?.trim() ? integer(env, `${prefix}_CONTEXT_WINDOW`, 0, 1024) : undefined;
	const maxTokens = defaults ? integer(env, `${prefix}_MAX_TOKENS`, defaults.maxTokens) : env[`${prefix}_MAX_TOKENS`]?.trim() ? integer(env, `${prefix}_MAX_TOKENS`, 0, 16) : undefined;
	return {
		id,
		...(baseUrl ? { baseUrl } : {}),
		...(apiKey ? { apiKey } : {}),
		...(contextWindow !== undefined ? { contextWindow } : {}),
		...(maxTokens !== undefined ? { maxTokens } : {}),
	};
}

function quietHours(env: Record<string, string | undefined>): string {
	const value = env.CUTIEPI_QUIET_HOURS?.trim() || "23:00-08:00";
	try {
		parseQuietHours(value);
	} catch (error) {
		throw new ConfigError(`CUTIEPI_QUIET_HOURS: ${error instanceof Error ? error.message : String(error)}`);
	}
	return value;
}

/** A comma-separated list such as "http://localhost:5173,https://box.tailnet.ts.net". */
function allowedOrigins(env: Record<string, string | undefined>): string[] {
	const origins = (env.CUTIEPI_ALLOWED_ORIGINS ?? "")
		.split(",")
		.map((origin) => origin.trim().replace(/\/$/, ""))
		.filter(Boolean);
	for (const origin of origins) {
		if (!/^https?:\/\/[\w.-]+(:\d+)?$/.test(origin)) {
			throw new ConfigError(`CUTIEPI_ALLOWED_ORIGINS must list origins such as http://localhost:5173, got "${origin}".`);
		}
	}
	return origins;
}

/** CUTIEPI_BROWSER=1 gives background sessions a browser. */
function browser(env: Record<string, string | undefined>): Pick<Config, "browser"> {
	if (env.CUTIEPI_BROWSER?.trim() !== "1") return {};
	const os = env.CUTIEPI_BROWSER_OS?.trim();
	if (os && os !== "windows" && os !== "macos" && os !== "linux") {
		throw new ConfigError(`CUTIEPI_BROWSER_OS must be windows, macos or linux, got "${os}".`);
	}
	const executable = env.CUTIEPI_BROWSER_EXECUTABLE?.trim();
	const voxl = env.CUTIEPI_VOXL?.trim();
	const viewHost = env.CUTIEPI_BROWSER_VIEW_HOST?.trim();
	if (viewHost && !/^[\w.-]+$/.test(viewHost)) throw new ConfigError(`CUTIEPI_BROWSER_VIEW_HOST must be a host name, got "${viewHost}".`);
	return {
		browser: {
			...(executable ? { executable: resolve(executable) } : {}),
			// The browser runs on a Linux display. Claiming another system makes Camoufox add canvas
			// noise to hide the real one, which is itself a tell, so Linux is the default.
			os: (os as BrowserConfig["os"]) ?? "linux",
			display: integer(env, "CUTIEPI_BROWSER_DISPLAY", 87, 1),
			...(voxl ? { voxl: resolve(voxl) } : {}),
			// Whoever reaches the live view controls a browser that is logged in as the user.
			viewAddr: env.CUTIEPI_BROWSER_VIEW_ADDR?.trim() || "127.0.0.1",
			viewPort: integer(env, "CUTIEPI_BROWSER_VIEW_PORT", 6901, 1),
			...(viewHost ? { viewHost } : {}),
			waitMs: integer(env, "CUTIEPI_BROWSER_WAIT_S", 120, 1) * 1000,
			takeoverMaxMs: integer(env, "CUTIEPI_BROWSER_TAKEOVER_MAX_S", 900, 1) * 1000,
		},
	};
}

function telegram(env: Record<string, string | undefined>): Pick<Config, "telegram"> {
	const token = text(env, "TELEGRAM_BOT_TOKEN");
	const rawChat = text(env, "CUTIEPI_TELEGRAM_CHAT_ID");
	const chatId = rawChat ? Number(rawChat) : undefined;
	if (chatId !== undefined && !Number.isSafeInteger(chatId)) {
		throw new ConfigError(`CUTIEPI_TELEGRAM_CHAT_ID must be a number, got "${rawChat}".`);
	}
	const apiRoot = text(env, "CUTIEPI_TELEGRAM_API_ROOT");
	if (!token && chatId === undefined && !apiRoot) return {};
	return { telegram: { ...(token ? { token } : {}), ...(chatId !== undefined ? { chatId } : {}), ...(apiRoot ? { apiRoot } : {}) } };
}

/** Speech to text: CUTIEPI_VOICE_STYLE, _BASE_URL, _API_KEY, _MODEL and _LANGUAGE. */
function voice(env: Record<string, string | undefined>): Pick<Config, "voice"> {
	const style = text(env, "CUTIEPI_VOICE_STYLE");
	if (style && style !== "qwen" && style !== "openai") throw new ConfigError(`CUTIEPI_VOICE_STYLE must be qwen or openai, got "${style}".`);
	const language = text(env, "CUTIEPI_VOICE_LANGUAGE");
	if (language && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(language)) throw new ConfigError(`CUTIEPI_VOICE_LANGUAGE must be a language code such as zh or en, got "${language}".`);
	const draft: VoiceDraft = {
		...(style ? { style: style as VoiceStyle } : {}),
		...optional("baseUrl", address(env, "CUTIEPI_VOICE_BASE_URL")?.replace(/\/+$/, "")),
		...optional("apiKey", text(env, "CUTIEPI_VOICE_API_KEY")),
		...optional("id", text(env, "CUTIEPI_VOICE_MODEL")),
		...optional("language", language),
	};
	return Object.keys(draft).length > 0 ? { voice: draft } : {};
}

/** When follow-ups are checked, and the limits of one check. Like the task limits, from the environment only. */
function followupLimits(env: Record<string, string | undefined>): FollowupLimits {
	const d = DEFAULT_FOLLOWUP_LIMITS;
	return {
		idleMs: integer(env, "CUTIEPI_FOLLOWUP_IDLE_S", d.idleMs / 1000, 60) * 1000,
		recentMs: integer(env, "CUTIEPI_FOLLOWUP_RECENT_S", d.recentMs / 1000) * 1000,
		dailyRuns: integer(env, "CUTIEPI_FOLLOWUP_DAILY_RUNS", d.dailyRuns),
		unknownLimit: integer(env, "CUTIEPI_FOLLOWUP_UNKNOWN_LIMIT", d.unknownLimit, 1),
		timeoutMs: integer(env, "CUTIEPI_FOLLOWUP_TIMEOUT_S", d.timeoutMs / 1000, 10) * 1000,
		tokenBudget: integer(env, "CUTIEPI_FOLLOWUP_TOKEN_BUDGET", d.tokenBudget, 1000),
		checkIntervalMs: integer(env, "CUTIEPI_FOLLOWUP_CHECK_S", d.checkIntervalMs / 1000) * 1000,
	};
}

/** CUTIEPI_ENDPOINT_SEARCH_SHAPE=tool asks with a `web_search` entry in `tools` instead of `web_search_options`. */
function endpointSearchShape(env: Record<string, string | undefined>): { endpointSearchShape?: SearchShape } {
	const shape = text(env, "CUTIEPI_ENDPOINT_SEARCH_SHAPE");
	if (!shape) return {};
	if (shape !== "options" && shape !== "tool") throw new ConfigError(`CUTIEPI_ENDPOINT_SEARCH_SHAPE must be options or tool, got "${shape}".`);
	return { endpointSearchShape: shape };
}

const optional = <K extends string>(key: K, value: string | undefined) => (value ? ({ [key]: value } as Record<K, string>) : {});

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
	const dataDir = resolve(env.CUTIEPI_DATA_DIR?.trim() || join(homedir(), ".cutiepi"));
	const appDir = env.CUTIEPI_APP_DIR?.trim();
	const contextWindow = integer(env, "CUTIEPI_CONTEXT_WINDOW", 128_000);
	return {
		dataDir,
		host: env.CUTIEPI_HOST?.trim() || "127.0.0.1",
		port: integer(env, "CUTIEPI_PORT", 4717),
		// No model is required here: a fresh install starts without one and gets it from the app.
		model: {
			...optional("baseUrl", address(env, "OPENAI_BASE_URL")),
			...optional("apiKey", text(env, "OPENAI_API_KEY")),
			...optional("id", text(env, "CUTIEPI_MODEL")),
			contextWindow,
			maxTokens: integer(env, "CUTIEPI_MAX_TOKENS", 8192),
		},
		logRequests: env.CUTIEPI_LOG_REQUESTS === "1",
		workspaceDir: resolve(env.CUTIEPI_WORKSPACE_DIR?.trim() || join(dataDir, "workspace")),
		limits: {
			maxLiveSessions: integer(env, "CUTIEPI_MAX_LIVE_SESSIONS", 4),
			taskTimeoutMs: integer(env, "CUTIEPI_TASK_TIMEOUT_S", 1800) * 1000,
			askTimeoutMs: integer(env, "CUTIEPI_ASK_TIMEOUT_S", 900) * 1000,
			taskTokenBudget: integer(env, "CUTIEPI_TASK_TOKEN_BUDGET", 2_000_000),
			modelSilenceMs: integer(env, "CUTIEPI_MODEL_SILENCE_S", 90, 0) * 1000,
			frontTurnTimeoutMs: integer(env, "CUTIEPI_FRONT_TURN_TIMEOUT_S", 600, 0) * 1000,
		},
		...backgroundModel(env, contextWindow),
		...checkerModel(env),
		searchModel: searchModel(env),
		quietHours: quietHours(env),
		allowedOrigins: allowedOrigins(env),
		...telegram(env),
		...voice(env),
		...browser(env),
		web: {
			fetchMaxChars: integer(env, "CUTIEPI_WEB_FETCH_MAX_CHARS", 20_000, 1000),
			...optional("braveApiKey", text(env, "BRAVE_SEARCH_API_KEY")),
			...endpointSearchShape(env),
		},
		...(appDir ? { appDir: resolve(appDir) } : {}),
		...optional("oauthRedirectUrl", text(env, "CUTIEPI_OAUTH_REDIRECT_URL")),
		...optional("gh", text(env, "CUTIEPI_GH")),
		followups: followupLimits(env),
		reviews: { ...DEFAULT_REVIEW_LIMITS, dailyRuns: integer(env, "CUTIEPI_REVIEW_DAILY_RUNS", DEFAULT_REVIEW_LIMITS.dailyRuns) },
		rotation: {
			atTokens: integer(env, "CUTIEPI_ROTATE_AT_TOKENS", Math.round(contextWindow * 0.6)),
			hardAtTokens: integer(env, "CUTIEPI_ROTATE_HARD_AT_TOKENS", Math.round(contextWindow * 0.85)),
			quietMs: integer(env, "CUTIEPI_ROTATE_QUIET_S", 120) * 1000,
			idleMs: integer(env, "CUTIEPI_ROTATE_IDLE_S", 7200) * 1000,
			nightlyHour: integer(env, "CUTIEPI_ROTATE_NIGHTLY_HOUR", 4, -1),
			checkIntervalMs: integer(env, "CUTIEPI_ROTATE_CHECK_S", 30) * 1000,
			recentTurns: integer(env, "CUTIEPI_RECENT_TURNS", 12),
		},
	};
}

/** Fixed locations inside the data directory. */
export function dataPaths(dataDir: string) {
	return {
		/** Pi's agent dir. Kept inside our data dir so nothing from ~/.pi leaks into the daemon. */
		piAgentDir: join(dataDir, "pi-agent"),
		/** Raw transcripts: one Pi session JSONL file per session. */
		sessionsDir: join(dataDir, "sessions"),
		/** Working directory of the front session. Empty on purpose. */
		frontCwd: join(dataDir, "front"),
		logsDir: join(dataDir, "logs"),
		stateFile: join(dataDir, "state.json"),
		ledgerFile: join(dataDir, "ledger.json"),
		/** Durable notes, with every earlier version. */
		notesDir: join(dataDir, "notes"),
		/** One handoff document per finished front session. */
		handoffsDir: join(dataDir, "handoffs"),
		/** Triggers and their webhook secrets. */
		triggersFile: join(dataDir, "triggers.json"),
		/** Messages to the user that are waiting, and a day of what was sent, for duplicate checks. */
		outboxFile: join(dataDir, "outbox.json"),
		/** Search index over handoffs and transcripts. Derived, can be deleted and is rebuilt. */
		searchDir: join(dataDir, "search"),
		/** Full results of delegated tasks, one file per task. */
		resultsDir: join(dataDir, "results"),
		channelTokenFile: join(dataDir, "channel-token"),
		browserDir: join(dataDir, "browser"),
		timelineFile: join(dataDir, "timeline.jsonl"),
		/** Settings saved from the app. Holds secrets: an API key and a bot token. */
		settingsFile: join(dataDir, "settings.json"),
		/** The skills cutiepi manages: Pi's user skills directory for the daemon's own Pi agent directory. */
		skillsDir: join(dataDir, "pi-agent", "skills"),
	};
}
