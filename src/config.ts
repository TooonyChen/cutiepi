// Daemon configuration, read from the environment. No Pi imports here.

import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface ModelConfig {
	/** Base URL of an OpenAI-compatible endpoint, including the /v1 suffix if it has one. */
	baseUrl: string;
	apiKey: string;
	id: string;
	contextWindow: number;
	maxTokens: number;
}

export interface Config {
	/** Everything the daemon persists lives under this directory. */
	dataDir: string;
	host: string;
	/** 0 lets the OS pick a free port. */
	port: number;
	model: ModelConfig;
	/** Append every outgoing model request to <dataDir>/logs/requests.jsonl. */
	logRequests: boolean;
	/** Directory background sessions work in. */
	workspaceDir: string;
	limits: {
		/** Background sessions that may run at the same time. */
		maxLiveSessions: number;
		taskTimeoutMs: number;
		/** How long a background session waits for an answer to a question. */
		askTimeoutMs: number;
		/** Input plus output tokens one task may spend. */
		taskTokenBudget: number;
	};
}

export class ConfigError extends Error {}

function required(env: Record<string, string | undefined>, name: string): string {
	const value = env[name]?.trim();
	if (!value) throw new ConfigError(`${name} is not set. See .env.example.`);
	return value;
}

function integer(env: Record<string, string | undefined>, name: string, fallback: number): number {
	const raw = env[name]?.trim();
	if (!raw) return fallback;
	const value = Number(raw);
	if (!Number.isInteger(value) || value < 0) throw new ConfigError(`${name} must be a non-negative integer, got "${raw}".`);
	return value;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
	const dataDir = resolve(env.CUTIEPI_DATA_DIR?.trim() || join(homedir(), ".cutiepi"));
	return {
		dataDir,
		host: env.CUTIEPI_HOST?.trim() || "127.0.0.1",
		port: integer(env, "CUTIEPI_PORT", 4717),
		model: {
			baseUrl: required(env, "OPENAI_BASE_URL"),
			apiKey: required(env, "OPENAI_API_KEY"),
			id: required(env, "CUTIEPI_MODEL"),
			contextWindow: integer(env, "CUTIEPI_CONTEXT_WINDOW", 128_000),
			maxTokens: integer(env, "CUTIEPI_MAX_TOKENS", 8192),
		},
		logRequests: env.CUTIEPI_LOG_REQUESTS === "1",
		workspaceDir: resolve(env.CUTIEPI_WORKSPACE_DIR?.trim() || join(dataDir, "workspace")),
		limits: {
			maxLiveSessions: integer(env, "CUTIEPI_MAX_LIVE_SESSIONS", 4),
			taskTimeoutMs: integer(env, "CUTIEPI_TASK_TIMEOUT_S", 1800) * 1000,
			askTimeoutMs: integer(env, "CUTIEPI_ASK_TIMEOUT_S", 900) * 1000,
			taskTokenBudget: integer(env, "CUTIEPI_TASK_TOKEN_BUDGET", 2_000_000),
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
		/** Full results of delegated tasks, one file per task. */
		resultsDir: join(dataDir, "results"),
		channelTokenFile: join(dataDir, "channel-token"),
	};
}
