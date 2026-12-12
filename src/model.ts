// Builds the Pi model runtime for the configured OpenAI-compatible endpoint.

import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelConfig } from "./config.ts";

export const PROVIDER_ID = "cutiepi";
/** Background sessions may run on another model, registered under its own provider name. */
export const BACKGROUND_PROVIDER_ID = "cutiepi-background";

/**
 * Pi reads `$NAME` as an environment reference and a leading `!` as a command.
 * Escape both so the configured key is always taken literally.
 */
function literalApiKey(key: string): string {
	const escaped = key.replace(/\$/g, "$$$$");
	return escaped.startsWith("!") ? `$${escaped}` : escaped;
}

/** How Pi is told about one model at an OpenAI-compatible endpoint. */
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
				reasoning: false,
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
	return { modelRuntime, model };
}

export type ModelHandle = Awaited<ReturnType<typeof createModel>>;
