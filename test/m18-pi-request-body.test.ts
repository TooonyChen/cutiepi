// M18: whether a request Pi sends to a custom OpenAI-compatible provider can carry an extra
// top-level body field or an extra entry in `tools` that is not a function, without patching
// Pi; and whether a live session's tool list can change. These are the facts the endpoint's
// own web search rests on, written up in docs/pi-facts.md ("Facts added while building M18").

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AgentSession, type ExtensionFactory, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { providerConfig } from "../src/model.ts";
import { createSession } from "../src/session-factory.ts";
import { type FakeLlm, startFakeLlm, toolNamesOf } from "./support/fake-llm.ts";

setDefaultTimeout(30_000);

let llm: FakeLlm;
let dir: string;
const sessions: AgentSession[] = [];

beforeEach(() => {
	llm = startFakeLlm();
	dir = mkdtempSync(join(tmpdir(), "cutiepi-pi-body-"));
});

afterEach(async () => {
	for (const session of sessions.splice(0)) {
		await session.abort().catch(() => undefined);
		session.dispose();
	}
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

const lookup: ExtensionFactory = (pi) => {
	for (const name of ["lookup", "web_search"]) {
		pi.registerTool({
			name,
			label: name,
			description: `The ${name} tool.`,
			parameters: Type.Object({ q: Type.String() }),
			async execute() {
				return { content: [{ type: "text", text: "done" }], details: {} };
			},
		});
	}
};

const MODEL = { baseUrl: "", apiKey: "fake-key", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 };

/** A session on a model registered with `extra` merged into its definition. */
async function open(extra: Record<string, unknown>, extensions: ExtensionFactory[], tools = ["lookup"]): Promise<AgentSession> {
	const agentDir = join(dir, "agent");
	const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: join(agentDir, "models.json") });
	const config = providerConfig({ ...MODEL, baseUrl: `${llm.url}/v1` });
	modelRuntime.registerProvider("cutiepi", { ...config, models: config.models.map((model) => ({ ...model, ...extra })) });
	const model = modelRuntime.getModel("cutiepi", MODEL.id);
	if (!model) throw new Error("not registered");
	const session = await createSession(
		{ model: { modelRuntime, model, thinkingLevel: "off" }, piAgentDir: agentDir, sessionsDir: join(dir, "sessions") },
		{ cwd: join(dir, "work"), tools, contextFiles: false, persist: false, extensions },
	);
	sessions.push(session);
	return session;
}

test("a model's samplingParams put an extra top-level field into every request body, next to the function tools", async () => {
	const session = await open({ samplingParams: { web_search_options: {} } }, [lookup]);
	await session.prompt("hello", { expandPromptTemplates: false });
	await session.prompt("again", { expandPromptTemplates: false });
	expect(llm.requests).toHaveLength(2);
	for (const request of llm.requests) {
		expect(request.body.web_search_options).toEqual({});
		expect(toolNamesOf(request)).toEqual(["lookup"]);
		expect(request.body.stream).toBe(true);
	}
	console.log(`[m18 fact] samplingParams body keys: ${Object.keys(llm.requests[0]?.body ?? {}).sort().join(", ")}`);
});

test("a before_provider_request handler can add an entry that is not a function to tools", async () => {
	const addSearchTool: ExtensionFactory = (pi) => {
		pi.on("before_provider_request", (event) => {
			const payload = event.payload as { tools?: unknown[] };
			return { ...payload, tools: [...(payload.tools ?? []), { type: "web_search" }] };
		});
	};
	const session = await open({}, [lookup, addSearchTool]);
	await session.prompt("hello", { expandPromptTemplates: false });
	const tools = llm.requests[0]?.body.tools as Array<{ type: string; function?: { name: string } }>;
	expect(tools.map((tool) => tool.type)).toEqual(["function", "web_search"]);
	expect(tools[0]?.function?.name).toBe("lookup");
	expect(llm.requests[0]?.body.web_search_options).toBeUndefined();
});

test("a tool in the allowlist can be switched off and on again on a live session", async () => {
	const session = await open({}, [lookup], ["lookup", "web_search"]);
	session.setActiveToolsByName(["lookup"]);
	await session.prompt("one", { expandPromptTemplates: false });
	session.setActiveToolsByName(["lookup", "web_search"]);
	await session.prompt("two", { expandPromptTemplates: false });
	expect(toolNamesOf(llm.requests[0] as never)).toEqual(["lookup"]);
	expect(toolNamesOf(llm.requests[1] as never)).toEqual(["lookup", "web_search"]);
});

test("a tool outside the allowlist cannot be switched on later", async () => {
	const session = await open({}, [lookup], ["lookup"]);
	session.setActiveToolsByName(["lookup", "web_search"]);
	await session.prompt("one", { expandPromptTemplates: false });
	expect(toolNamesOf(llm.requests[0] as never)).toEqual(["lookup"]);
});

test("with the field on every request, a search shows in Pi's usage only as input tokens; the gateway's count is in the raw stream", async () => {
	llm.setWebSearch("searches");
	const raw: unknown[] = [];
	const watch: ExtensionFactory = (pi) => {
		pi.on("provider_stream_event", (event) => {
			raw.push(event.data);
		});
	};
	const session = await open({ samplingParams: { web_search_options: {} } }, [lookup, watch]);
	await session.prompt("what is new in bun?", { expandPromptTemplates: false });
	const last = session.messages[session.messages.length - 1];
	expect(last?.role).toBe("assistant");
	const usage = (last as unknown as { usage: Record<string, unknown> }).usage;
	expect(usage.input).toBe(3010);
	expect(Object.keys(usage).some((key) => key.includes("search"))).toBe(false);
	const counted = raw.some((data) => (data as { usage?: { magpie_searches?: number } } | null)?.usage?.magpie_searches === 1);
	expect(counted).toBe(true);
	console.log(`[m18 fact] Pi usage keys: ${Object.keys(usage).sort().join(", ")}; magpie_searches seen in provider_stream_event: ${counted}`);
});

test("with the field on every request, an endpoint that refuses it ends the turn with an error and no answer", async () => {
	llm.setWebSearch("refuses");
	const session = await open({ samplingParams: { web_search_options: {} } }, [lookup]);
	await session.prompt("hello", { expandPromptTemplates: false });
	const last = session.messages[session.messages.length - 1] as { role: string; stopReason?: string; errorMessage?: string };
	expect(last.role).toBe("assistant");
	expect(last.stopReason).toBe("error");
	expect(last.errorMessage ?? "").toContain("web_search_options");
	console.log(`[m18 fact] a refused field: stopReason=${last.stopReason}, requests=${llm.requests.length}, error=${last.errorMessage}`);
});
