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

// Any string a gateway invents, through thinkingLevelMap: the session runs at one Pi level
// ("high") whose map entry is the string to send.
{
	const register = (runtime: ModelRuntime, provider: string, id: string, effort: string) =>
		runtime.registerProvider(provider, {
			baseUrl: `${llm.url}/v1`,
			apiKey: "key",
			api: "openai-completions",
			models: [{ type: "chat", id, name: id, reasoning: true, thinkingLevelMap: { high: effort }, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 }],
		});
	for (const effort of ["ultra", "persistent", "none"]) {
		const handle = await runtimeWith("p", { reasoning: true, thinkingLevelMap: { high: effort } });
		const session = await createSession({ model: { ...handle, thinkingLevel: "high" }, piAgentDir, sessionsDir }, { cwd: join(dir, "cwd"), systemPrompt: "SYS", tools: [], contextFiles: false, persist: false });
		await session.prompt("new", { expandPromptTemplates: false });
		console.log(`7. new session, map {high: "${effort}"}, level ${session.thinkingLevel}: wire: ${wire()}; available=${JSON.stringify(session.getAvailableThinkingLevels())}`);
		session.dispose();
	}
	// Live change on one session: the same model under a new provider name with another map, then setModel.
	const handle = await runtimeWith("p", { reasoning: false });
	const session = await createSession({ model: handle, piAgentDir, sessionsDir }, { cwd: join(dir, "cwd"), systemPrompt: "SYS", tools: [], contextFiles: false, persist: false });
	let n = 0;
	for (const [id, effort] of [["m", "ultra"], ["m", "persistent"], ["m", "none"], ["other", "ultra"], ["other2", "none"]] as const) {
		const provider = `live-${++n}`;
		register(session.modelRuntime, provider, id, effort);
		await session.setModel(session.modelRuntime.getModel(provider, id)!);
		const before = session.thinkingLevel;
		session.setThinkingLevel("high");
		await session.prompt(`live ${effort}`, { expandPromptTemplates: false });
		console.log(`8. live ${id === "m" ? "effort change" : "model switch"} to ${id} with {high: "${effort}"}: level after setModel=${before}, then ${session.thinkingLevel}; model=${llm.requests.at(-1)?.body.model} wire: ${wire()}`);
	}
	// Back to no effort: reasoning false, level off.
	register(session.modelRuntime, "live-off", "m", "unused");
	session.modelRuntime.registerProvider("live-plain", {
		baseUrl: `${llm.url}/v1`,
		apiKey: "key",
		api: "openai-completions",
		models: [{ type: "chat", id: "m", name: "m", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1000, maxTokens: 100 }],
	});
	await session.setModel(session.modelRuntime.getModel("live-plain", "m")!);
	session.setThinkingLevel("off");
	await session.prompt("plain", { expandPromptTemplates: false });
	console.log(`9. back to a model without reasoning, level ${session.thinkingLevel}: wire: ${wire()}`);
	session.dispose();
}

await llm.stop();
rmSync(dir, { recursive: true, force: true });
