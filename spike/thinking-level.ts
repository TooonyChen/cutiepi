// Settings spike. Throwaway code, not production. Measures what docs/pi-facts.md says about
// a session's thinking level on a custom OpenAI-compatible provider, against the local
// fake model server: which levels Pi offers, what goes on the wire, and live changes.
// Run: bun run spike/thinking-level.ts

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createSession } from "../src/session-factory.ts";
import { startFakeLlm } from "../test/support/fake-llm.ts";

const llm = startFakeLlm();
const dir = mkdtempSync(join(tmpdir(), "cutiepi-thinking-"));
const piAgentDir = join(dir, "pi-agent");
const sessionsDir = join(dir, "sessions");

type Level = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

async function runtimeWith(provider: string, model: Record<string, unknown>) {
	const modelRuntime = await ModelRuntime.create({ authPath: join(piAgentDir, "auth.json"), modelsPath: join(piAgentDir, "models.json") });
	modelRuntime.registerProvider(provider, {
		baseUrl: `${llm.url}/v1`,
		apiKey: "key",
		api: "openai-completions",
		models: [{ type: "chat", id: "m", name: "m", input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100, ...model }],
	} as Parameters<ModelRuntime["registerProvider"]>[1]);
	const found = modelRuntime.getModel(provider, "m");
	if (!found) throw new Error("not registered");
	return { modelRuntime, model: found, thinkingLevel: "off" as const };
}

/** Wire fields that carry reasoning, from the last request. */
function wire(): string {
	const body = llm.requests.at(-1)?.body ?? {};
	const keys = ["reasoning_effort", "reasoning", "thinking", "enable_thinking", "chat_template_kwargs"].filter((key) => key in body);
	return keys.length ? keys.map((key) => `${key}=${JSON.stringify(body[key])}`).join(" ") : "(no reasoning field)";
}

async function probe(label: string, model: Record<string, unknown>, levels: Level[]) {
	const handle = await runtimeWith("p", model);
	const session = await createSession({ model: handle, piAgentDir, sessionsDir }, { cwd: join(dir, "cwd"), systemPrompt: "SYS", tools: [], contextFiles: false, persist: false });
	console.log(`${label}: available=${JSON.stringify(session.getAvailableThinkingLevels())} supportsThinking=${session.supportsThinking()} start=${session.thinkingLevel}`);
	for (const level of levels) {
		session.setThinkingLevel(level);
		await session.prompt(`level ${level}`, { expandPromptTemplates: false });
		console.log(`   set ${level} -> thinkingLevel=${session.thinkingLevel}; wire: ${wire()}; body keys: ${Object.keys(llm.requests.at(-1)?.body ?? {}).sort().join(",")}`);
	}
	session.dispose();
}

const all: Level[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
await probe("1. reasoning: false", { reasoning: false }, ["high"]);
await probe("2. reasoning: true, no thinkingLevelMap", { reasoning: true }, all);
await probe("3. reasoning: true, thinkingLevelMap {xhigh: 'xhigh', max: 'max'}", { reasoning: true, thinkingLevelMap: { xhigh: "xhigh", max: "max" } }, ["xhigh", "max", "off"]);

// A model switch in place: what level does the session have after setModel?
{
	const handle = await runtimeWith("p", { reasoning: true });
	const session = await createSession({ model: handle, piAgentDir, sessionsDir }, { cwd: join(dir, "cwd"), systemPrompt: "SYS", tools: [], contextFiles: false, persist: false });
	session.setThinkingLevel("high");
	session.modelRuntime.registerProvider("q", {
		baseUrl: `${llm.url}/v1`,
		apiKey: "key",
		api: "openai-completions",
		models: [{ type: "chat", id: "n", name: "n", reasoning: true, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 }],
	});
	await session.setModel(session.modelRuntime.getModel("q", "n")!);
	console.log(`4. after setModel to another reasoning model: thinkingLevel=${session.thinkingLevel}`);
	session.modelRuntime.registerProvider("r", {
		baseUrl: `${llm.url}/v1`,
		apiKey: "key",
		api: "openai-completions",
		models: [{ type: "chat", id: "o", name: "o", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 }],
	});
	await session.setModel(session.modelRuntime.getModel("r", "o")!);
	console.log(`5. after setModel to a model without reasoning: thinkingLevel=${session.thinkingLevel}`);
	session.setThinkingLevel("low");
	console.log(`   setThinkingLevel("low") on it: thinkingLevel=${session.thinkingLevel}`);
	session.dispose();
}

// The level given at creation, as createSession passes it.
{
	const handle = await runtimeWith("p", { reasoning: true });
	const session = await createSession({ model: handle, piAgentDir, sessionsDir }, { cwd: join(dir, "cwd"), systemPrompt: "SYS", tools: [], contextFiles: false, persist: false });
	console.log(`6. created with thinkingLevel "off" (our session factory) on a reasoning model: thinkingLevel=${session.thinkingLevel}`);
	await session.prompt("created", { expandPromptTemplates: false });
	console.log(`   wire: ${wire()}`);
	session.dispose();
}

await llm.stop();
rmSync(dir, { recursive: true, force: true });
