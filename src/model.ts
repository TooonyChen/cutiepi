// Builds the Pi model runtime for the configured OpenAI-compatible endpoint.

import { join } from "node:path";
import { type AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelConfig } from "./config.ts";

/** Pi's thinking level names. */
export type ThinkingLevel = Parameters<AgentSession["setThinkingLevel"]>[0];

/**
 * The one Pi level a session with an effort runs at. Its `thinkingLevelMap` entry is the
 * effort, so whatever the endpoint calls it is sent verbatim (docs/pi-facts.md).
 */
export const EFFORT_LEVEL: ThinkingLevel = "high";

/** The level a session on this model runs at. "off" sends nothing (docs/pi-facts.md). */
export const thinkingLevelOf = (config: ModelConfig): ThinkingLevel => (config.effort ? EFFORT_LEVEL : "off");

export const PROVIDER_ID = "cutiepi";
/** Background sessions may run on another model, registered under its own provider name. */
export const BACKGROUND_PROVIDER_ID = "cutiepi-background";
/** And follow-up checks on a model of their own, under another. */
export const CHECKER_PROVIDER_ID = "cutiepi-checker";

/**
 * Pi reads `$NAME` as an environment reference and a leading `!` as a command.
 * Escape both so the configured key is always taken literally.
 */
function literalApiKey(key: string): string {
	const escaped = key.replace(/\$/g, "$$$$");
	return escaped.startsWith("!") ? `$${escaped}` : escaped;
}

/**
 * How Pi is told about one model at an OpenAI-compatible endpoint. A model with an effort is
 * declared as a reasoning model whose EFFORT_LEVEL maps to the effort, so Pi sends
 * `reasoning_effort` with that string, whatever it is ("ultra", "none", ...). Without an
 * effort it is not a reasoning model, so Pi sends no reasoning field whatever level a session
 * asks for (measured in docs/pi-facts.md).
 */
export function providerConfig(config: ModelConfig) {
	return {
		baseUrl: config.baseUrl,
		apiKey: literalApiKey(config.apiKey),
		api: "openai-completions" as const,
		models: [
			{
				type: "chat" as const,
				id: config.id,
				name: config.id,
				reasoning: config.effort !== undefined,
				...(config.effort !== undefined ? { thinkingLevelMap: { [EFFORT_LEVEL]: config.effort } } : {}),
				input: ["text" as const],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: config.contextWindow,
				maxTokens: config.maxTokens,
			},
		],
	};
}

export async function createModel(config: ModelConfig, piAgentDir: string, providerId: string = PROVIDER_ID) {
	const modelRuntime = await ModelRuntime.create({
		authPath: join(piAgentDir, "auth.json"),
		modelsPath: join(piAgentDir, "models.json"),
	});
	modelRuntime.registerProvider(providerId, providerConfig(config));
	const model = modelRuntime.getModel(providerId, config.id);
	if (!model) throw new Error(`model "${config.id}" could not be registered`);
	return { modelRuntime, model, thinkingLevel: thinkingLevelOf(config) };
}

export type ModelHandle = Awaited<ReturnType<typeof createModel>>;
