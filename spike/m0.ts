// M0 spike. Throwaway code, not production. See PLAN.md.
//
// Creates Pi sessions through the SDK against a local fake model server and
// prints every outgoing model request, to answer the three M0 questions.
// Run: bun run spike:m0            (summary)
//      bun run spike:m0 --full     (every request body in full)
// Full request bodies are also written to spike/out/.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
	type AgentSession,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionAPI,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { type FakeLlm, type RecordedRequest, startFakeLlm, type WireApi } from "../test/support/fake-llm.ts";

type DefaultResourceLoaderOptions = ConstructorParameters<typeof DefaultResourceLoader>[0];

const FULL = process.argv.includes("--full");
const repoRoot = resolve(import.meta.dir, "..");
const outDir = join(import.meta.dir, "out");
mkdirSync(outDir, { recursive: true });

// An empty agent dir, so nothing from ~/.pi leaks into the experiment.
const agentDir = mkdtempSync(join(tmpdir(), "cutiepi-m0-agent-"));

const CUSTOM_PROMPT = "You are cutiepi's front session. SENTINEL-CUSTOM-PROMPT.";

const llm: FakeLlm = startFakeLlm();

const modelRuntime = await ModelRuntime.create({
	authPath: join(agentDir, "auth.json"),
	modelsPath: join(agentDir, "models.json"),
});
const modelDefaults = {
	type: "chat" as const,
	reasoning: false,
	input: ["text" as const],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 128000,
	maxTokens: 8192,
};
modelRuntime.registerProvider("fake-openai", {
	baseUrl: `${llm.url}/v1`,
	apiKey: "fake-key",
	api: "openai-completions",
	models: [{ ...modelDefaults, id: "fake-chat", name: "Fake Chat" }],
});
modelRuntime.registerProvider("fake-anthropic", {
	baseUrl: llm.url,
	apiKey: "fake-key",
	api: "anthropic-messages",
	models: [{ ...modelDefaults, id: "fake-claude", name: "Fake Claude" }],
});

interface Harness {
	session: AgentSession;
	pi: ExtensionAPI;
	/** Payloads seen by the before_provider_request hook. */
	hookPayloads: unknown[];
	/** Requests the fake server received since this harness was created. */
	newRequests(): RecordedRequest[];
	dispose(): void;
}

async function makeSession(
	api: WireApi,
	loaderOptions: Partial<DefaultResourceLoaderOptions>,
	sessionOptions: { noTools?: "all" | "builtin" } = {},
	extend?: (pi: ExtensionAPI) => void,
): Promise<Harness> {
	let pi: ExtensionAPI | undefined;
	const hookPayloads: unknown[] = [];
	const firstSeq = llm.requests.length;

	const resourceLoader = new DefaultResourceLoader({
		cwd: repoRoot,
		agentDir,
		...loaderOptions,
		extensionFactories: [
			(api_) => {
				pi = api_;
				api_.on("before_provider_request", (event) => {
					hookPayloads.push(event.payload);
				});
				extend?.(api_);
			},
		],
	});
	await resourceLoader.reload();

	const model =
		api === "openai"
			? modelRuntime.getModel("fake-openai", "fake-chat")
			: modelRuntime.getModel("fake-anthropic", "fake-claude");
	if (!model) throw new Error(`fake model for ${api} not registered`);

	const { session } = await createAgentSession({
		cwd: repoRoot,
		agentDir,
		model,
		thinkingLevel: "off",
		modelRuntime,
		resourceLoader,
		sessionManager: SessionManager.inMemory(repoRoot),
		settingsManager: SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } }),
		...sessionOptions,
	});
	await session.bindExtensions({});
	if (!pi) throw new Error("inline extension was not loaded");

	return {
		session,
		pi,
		hookPayloads,
		newRequests: () => llm.requests.slice(firstSeq),
		dispose: () => session.dispose(),
	};
}

// ---------- helpers to read a recorded request ----------

function systemText(req: RecordedRequest): string {
	if (req.api === "anthropic") {
		const system = req.body.system;
		if (typeof system === "string") return system;
		if (Array.isArray(system)) return system.map((b) => (b as { text?: string }).text ?? "").join("\n");
		return "";
	}
	const messages = (req.body.messages ?? []) as Array<{ role: string; content: unknown }>;
	return messages
		.filter((m) => m.role === "system" || m.role === "developer")
		.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
		.join("\n");
}

function conversation(req: RecordedRequest): Array<{ role: string; content: unknown }> {
	const messages = (req.body.messages ?? []) as Array<{ role: string; content: unknown }>;
	return messages.filter((m) => m.role !== "system" && m.role !== "developer");
}

function toolNames(req: RecordedRequest): string[] {
	const tools = (req.body.tools ?? []) as Array<{ name?: string; function?: { name?: string } }>;
	return tools.map((t) => t.name ?? t.function?.name ?? "?");
}

function section(title: string): void {
	console.log(`\n${"=".repeat(78)}\n${title}\n${"=".repeat(78)}`);
}

function dump(label: string, value: unknown): void {
	console.log(`--- ${label}`);
	console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

function save(name: string, reqs: RecordedRequest[]): void {
	writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(reqs, null, 2)}\n`);
	if (FULL) for (const r of reqs) dump(`${name} request #${r.seq} (${r.api}) full body`, r.body);
}

const failures: string[] = [];

/** Records a fact this spike is expected to confirm. The run exits non-zero if any fail. */
function check(fact: string, ok: boolean): void {
	console.log(`  ${ok ? "PASS" : "FAIL"}: ${fact}`);
	if (!ok) failures.push(fact);
}

function last<T>(items: T[]): T {
	const item = items[items.length - 1];
	if (item === undefined) throw new Error("expected at least one item");
	return item;
}

// ---------- Q1: custom system prompt ----------

async function q1(): Promise<void> {
	section("Q1. Custom system prompt: what does Pi still add?");

	const variants: Array<{
		name: string;
		loader: Partial<DefaultResourceLoaderOptions>;
		session?: { noTools?: "all" | "builtin" };
		extend?: (pi: ExtensionAPI) => void;
	}> = [
		{ name: "q1a-default-prompt", loader: {} },
		{ name: "q1b-override-only", loader: { systemPromptOverride: () => CUSTOM_PROMPT } },
		{
			name: "q1c-override-no-append",
			loader: { systemPromptOverride: () => CUSTOM_PROMPT, appendSystemPromptOverride: () => [] },
		},
		{
			name: "q1d-override-no-context-files",
			loader: {
				systemPromptOverride: () => CUSTOM_PROMPT,
				appendSystemPromptOverride: () => [],
				noContextFiles: true,
				noSkills: true,
			},
		},
		{
			name: "q1e-override-no-context-files-no-tools",
			loader: {
				systemPromptOverride: () => CUSTOM_PROMPT,
				appendSystemPromptOverride: () => [],
				noContextFiles: true,
				noSkills: true,
			},
			session: { noTools: "all" },
		},
		{
			// Same as q1e, plus a before_agent_start handler that returns the whole prompt.
			name: "q1f-forced-from-before-agent-start",
			loader: {
				systemPromptOverride: () => CUSTOM_PROMPT,
				appendSystemPromptOverride: () => [],
				noContextFiles: true,
				noSkills: true,
			},
			session: { noTools: "all" },
			extend: (pi) => {
				pi.on("before_agent_start", () => ({ systemPrompt: CUSTOM_PROMPT }));
			},
		},
	];

	for (const api of ["openai", "anthropic"] as const) {
		for (const v of variants) {
			const h = await makeSession(api, v.loader, v.session, v.extend);
			try {
				await h.session.prompt("hello");
				const reqs = h.newRequests();
				save(`${v.name}-${api}`, reqs);
				const req = last(reqs);
				const sys = systemText(req);
				console.log(`\n[${v.name}] api=${api}`);
				console.log(`  system prompt length: ${sys.length} chars`);
				console.log(`  equals our string exactly: ${sys === CUSTOM_PROMPT}`);
				console.log(`  contains our sentinel: ${sys.includes("SENTINEL-CUSTOM-PROMPT")}`);
				console.log(`  contains repo AGENTS.md text: ${sys.includes("Rules for any coding agent")}`);
				console.log(`  tools sent: [${toolNames(req).join(", ")}]`);
				console.log(`  session.systemPrompt equals wire prompt: ${h.session.systemPrompt === sys}`);
				if (v.name.startsWith("q1e")) {
					check(`${api}: prompt starts with our string, no AGENTS.md, no tools`, sys.startsWith(CUSTOM_PROMPT) && !sys.includes("Rules for any coding agent") && toolNames(req).length === 0);
				}
				if (v.name.startsWith("q1f")) check(`${api}: before_agent_start gives a byte-exact prompt`, sys === CUSTOM_PROMPT);
				if (v.name === "q1a-default-prompt") {
					dump("default prompt, first 300 chars", sys.slice(0, 300));
				} else {
					// Everything Pi put around our string, with the AGENTS.md body elided.
					const added = sys.replace(CUSTOM_PROMPT, "<<OUR PROMPT>>").replace(
						/(<project_instructions path="[^"]*">)[\s\S]*?(<\/project_instructions>)/g,
						"$1 ...file body elided... $2",
					);
					dump("system prompt as sent", added);
				}
			} finally {
				h.dispose();
			}
		}
	}
}

// ---------- Q2: role and visibility of a custom message ----------

async function q2(): Promise<void> {
	section("Q2. pi.sendMessage: role on the wire, and is customType visible?");

	for (const api of ["openai", "anthropic"] as const) {
		const h = await makeSession(
			api,
			{ systemPromptOverride: () => CUSTOM_PROMPT, appendSystemPromptOverride: () => [], noContextFiles: true, noSkills: true },
			{ noTools: "all" },
		);
		try {
			await h.session.prompt("first user message");
			h.pi.sendMessage(
				{
					customType: "peer.result",
					content: "LABEL-LINE from session s2, task t1, reference data.\nBODY-OF-PEER-RESULT",
					display: false,
					details: { secret: "DETAILS-SENTINEL" },
				},
				{ deliverAs: "nextTurn" },
			);
			await h.session.prompt("second user message");
			const reqs = h.newRequests();
			save(`q2-${api}`, reqs);
			const req = last(reqs);
			const raw = JSON.stringify(req.body);
			console.log(`\n[q2] api=${api}`);
			dump("conversation messages in the last request", conversation(req));
			console.log(`  wire contains "peer.result" (customType): ${raw.includes("peer.result")}`);
			console.log(`  wire contains details: ${raw.includes("DETAILS-SENTINEL")}`);
			console.log(`  wire contains the content: ${raw.includes("BODY-OF-PEER-RESULT")}`);
			console.log(`  hook payload count == server request count: ${h.hookPayloads.length === reqs.length}`);
			const peer = conversation(req).find((m) => JSON.stringify(m.content).includes("BODY-OF-PEER-RESULT"));
			check(`${api}: custom message reaches the model with role "user"`, peer?.role === "user");
			check(`${api}: customType and details are not on the wire`, !raw.includes("peer.result") && !raw.includes("DETAILS-SENTINEL"));
			dump(
				"session.messages roles (Pi's own transcript)",
				h.session.messages.map((m) => ("customType" in m ? `${m.role}(${m.customType})` : m.role)),
			);
		} finally {
			h.dispose();
		}
	}
}

// ---------- Q3: triggerTurn wakes an idle session ----------

async function q3(): Promise<void> {
	section("Q3. pi.sendMessage with triggerTurn: true on an idle session");

	const loader: Partial<DefaultResourceLoaderOptions> = {
		systemPromptOverride: () => CUSTOM_PROMPT,
		appendSystemPromptOverride: () => [],
		noContextFiles: true,
		noSkills: true,
	};

	for (const deliverAs of ["followUp", "steer"] as const) {
		for (const primed of [false, true]) {
			const h = await makeSession("anthropic", loader, { noTools: "all" });
			try {
				if (primed) await h.session.prompt("earlier user message");
				const before = h.newRequests().length;
				const events: string[] = [];
				h.session.subscribe((e) => {
					if (e.type === "agent_start" || e.type === "agent_end" || e.type === "agent_settled") events.push(e.type);
				});

				h.pi.sendMessage(
					{ customType: "peer.result", content: `WAKE-${deliverAs}: task t1 finished.`, display: false },
					{ deliverAs, triggerTurn: true },
				);
				await Bun.sleep(50);
				await h.session.waitForIdle();
				await Bun.sleep(50);

				const reqs = h.newRequests();
				save(`q3-${deliverAs}-${primed ? "primed" : "empty"}`, reqs);
				console.log(`\n[q3] deliverAs=${deliverAs} history=${primed ? "one earlier exchange" : "empty"}`);
				console.log(`  model requests caused by sendMessage: ${reqs.length - before}`);
				console.log(`  lifecycle events: ${events.join(", ")}`);
				console.log(`  last assistant text: ${JSON.stringify(h.session.getLastAssistantText())}`);
				check(
					`triggerTurn (${deliverAs}, ${primed ? "primed" : "empty"}) wakes the idle session and gets a reply`,
					reqs.length - before === 1 && (h.session.getLastAssistantText() ?? "").startsWith("fake reply"),
				);
				if (reqs.length > before) dump("conversation messages in that request", conversation(last(reqs)));
			} finally {
				h.dispose();
			}
		}
	}

	// Control: same call without triggerTurn must not wake the session.
	const h = await makeSession("anthropic", loader, { noTools: "all" });
	try {
		await h.session.prompt("earlier user message");
		const before = h.newRequests().length;
		h.pi.sendMessage({ customType: "peer.result", content: "NO-WAKE", display: false }, { deliverAs: "followUp" });
		await Bun.sleep(200);
		console.log(`\n[q3 control] no triggerTurn: model requests caused = ${h.newRequests().length - before}`);
		check("without triggerTurn the idle session stays idle", h.newRequests().length - before === 0);
	} finally {
		h.dispose();
	}
}

// ---------- Extra: delivery while the session is busy ----------

async function busy(): Promise<void> {
	section("Extra. sendMessage while the session is streaming");

	const loader: Partial<DefaultResourceLoaderOptions> = {
		systemPromptOverride: () => CUSTOM_PROMPT,
		appendSystemPromptOverride: () => [],
		noContextFiles: true,
		noSkills: true,
	};

	for (const deliverAs of ["followUp", "steer"] as const) {
		const h = await makeSession("anthropic", loader, { noTools: "all" });
		try {
			llm.setDelayMs(300);
			const running = h.session.prompt("user message that keeps the session busy");
			await Bun.sleep(100);
			console.log(`\n[busy] deliverAs=${deliverAs} isStreaming at send time: ${h.session.isStreaming}`);
			h.pi.sendMessage(
				{ customType: "peer.result", content: `BUSY-${deliverAs}: task t2 finished.`, display: false },
				{ deliverAs, triggerTurn: true },
			);
			await running;
			await h.session.waitForIdle();
			llm.setDelayMs(0);
			const reqs = h.newRequests();
			save(`busy-${deliverAs}`, reqs);
			console.log(`  total model requests: ${reqs.length}`);
			check(`busy session (${deliverAs}): message is delivered in a second request`, reqs.length === 2);
			dump("conversation messages in the last request", conversation(last(reqs)));
		} finally {
			llm.setDelayMs(0);
			h.dispose();
		}
	}
}

try {
	await q1();
	await q2();
	await q3();
	await busy();
	console.log(`\nFull request bodies: ${outDir}`);
	if (failures.length > 0) {
		console.error(`\n${failures.length} expected fact(s) did not hold:`);
		for (const f of failures) console.error(`  - ${f}`);
		process.exitCode = 1;
	} else {
		console.log("All expected facts hold.");
	}
} finally {
	await llm.stop();
}
