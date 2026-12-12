// Builds the Pi model runtime for the configured OpenAI-compatible endpoint.

import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelConfig } from "./config.ts";

const PROVIDER_ID = "cutiepi";

/**
 * Pi reads `$NAME` as an environment reference and a leading `!` as a command.
 * Escape both so the configured key is always taken literally.
 */
function literalApiKey(key: string): string {
	const escaped = key.replace(/\$/g, "$$$$");
	return escaped.startsWith("!") ? `$${escaped}` : escaped;
}

export async function createModel(config: ModelConfig, piAgentDir: string) {
	const modelRuntime = await ModelRuntime.create({
		authPath: join(piAgentDir, "auth.json"),
		modelsPath: join(piAgentDir, "models.json"),
	});
	modelRuntime.registerProvider(PROVIDER_ID, {
		baseUrl: config.baseUrl,
		apiKey: literalApiKey(config.apiKey),
		api: "openai-completions",
		models: [
			{
				type: "chat",
				id: config.id,
				name: config.id,
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: config.contextWindow,
				maxTokens: config.maxTokens,
			},
		],
	});
	const model = modelRuntime.getModel(PROVIDER_ID, config.id);
	if (!model) throw new Error(`model "${config.id}" could not be registered`);
	return { modelRuntime, model };
}

export type ModelHandle = Awaited<ReturnType<typeof createModel>>;
