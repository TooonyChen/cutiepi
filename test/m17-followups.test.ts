// M17: follow-ups end to end. The checker is read-only by construction (its tools, and a
// guard on every call), it runs under the supervisor's limits, the runtime records what it
// hands in, and only a change, an end or a run of unknowns reaches the front session, in
// the peer envelope and under the rules for proactive messages.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { Bus } from "../src/bus.ts";
import type { Config } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { CHECKER_SYSTEM_PROMPT, checkerSessionSpec, checkerTools, VerdictCollector } from "../src/followup-checker.ts";
import { DEFAULT_FOLLOWUP_LIMITS, type FollowupLimits } from "../src/followup-runner.ts";
import { FOLLOWUP_TOOLS } from "../src/followup-tools.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { Ledger } from "../src/ledger.ts";
import { createModel } from "../src/model.ts";
import { createPeerTools, type PeerOps } from "../src/peer-tools.ts";
import { createSession } from "../src/session-factory.ts";
import { Supervisor } from "../src/supervisor.ts";
import { endpointSearch } from "../src/endpoint-search.ts";
import { SearchRouter } from "../src/search-router.ts";
import { createWebTools, type WebSearchToolOptions } from "../src/web-tools.ts";
import { conversationOf, type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf, toolNamesOf } from "./support/fake-llm.ts";
import { startFakeTelegram } from "./support/fake-telegram.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

let llm: FakeLlm;
let dir: string;
let daemon: Daemon | undefined;
let logLines: string[];
const sessions: AgentSession[] = [];

beforeEach(() => {
	llm = startFakeLlm();
	dir = mkdtempSync(join(tmpdir(), "cutiepi-followups-"));
	daemon = undefined;
	logLines = [];
});

afterEach(async () => {
	await daemon?.stop();
	for (const session of sessions.splice(0)) {
		await session.abort().catch(() => undefined);
		session.dispose();
	}
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
const calls = (...list: Array<[string, Record<string, unknown>]>): FakeReply => ({ toolCalls: list.map(([name, args]) => ({ name, args })) });
const isChecker = (request: RecordedRequest) => systemPromptOf(request).startsWith(CHECKER_SYSTEM_PROMPT);
const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
/** The tool results the request carries since the model's last message. */
const toolTexts = (request: RecordedRequest) => {
	const conversation = conversationOf(request);
	const lastAssistant = conversation.map(([role]) => role).lastIndexOf("assistant");
	return conversation.slice(lastAssistant + 1).filter(([role]) => role === "tool").map(([, text]) => text);
};

// ---------- the checker is read-only by construction ----------

/** web_search on the fake endpoint's own search, as the daemon gives a checker when the background model's search is on. */
function endpointSearchTool(charge?: WebSearchToolOptions["charge"]): WebSearchToolOptions {
	const target = { baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id: "fake-chat" };
	return {
		router: new SearchRouter({ searchApiKey: () => undefined, endpoint: (t, q, signal) => endpointSearch(t, q, signal ? { signal } : {}), searchApi: async () => "" }),
		target: () => target,
		maxEndpointSearches: 8,
		per: "check",
		...(charge ? { charge } : {}),
		withFetch: true,
	};
}

async function checkerSession(options: { mistake?: boolean; search?: WebSearchToolOptions } = {}) {
	const workspace = join(dir, "workspace");
	mkdirSync(workspace, { recursive: true });
	const model = await createModel({ baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 }, join(dir, "agent"));
	const collector = new VerdictCollector(["f1"]);
	const spec = checkerSessionSpec({ workspace, web: createWebTools(options.search ? { search: options.search } : {}), search: options.search !== undefined, collector });
	const delegated: string[] = [];
	if (options.mistake) {
		// As if someone attached the shell, the file writers and the peer tools by mistake.
		const ops: PeerOps = {
			delegate: async (_caller, brief) => {
				delegated.push(brief);
				return { taskId: "t1" };
			},
			ask: async () => "",
			reply: () => {},
			report: () => ({ taskId: "t1" }),
			describeTasks: () => "",
			message: async () => ({ outcome: "steered" }),
			progress: (_caller, note) => note,
			stopSubtask: async (_caller, taskId) => {
				delegated.push(`stop ${taskId}`);
				return { taskId };
			},
		};
		spec.tools = [...(spec.tools ?? []), "bash", "write", "edit", "delegate", "stop_subtask", "report"];
		spec.extensions = [createPeerTools(ops, { stopsSubtasks: true }).extension, ...(spec.extensions ?? [])];
	}
	const session = await createSession({ model, piAgentDir: join(dir, "agent"), sessionsDir: join(dir, "sessions") }, spec);
	sessions.push(session);
	return { session, collector, workspace, delegated };
}

test("a checker is created with only read-only tools and the checker prompt, and hands in its verdict with followup_verdict", async () => {
	llm.setResponder(() => call("followup_verdict", { id: "f1", verdict: "unchanged", observation: "Still 2380 yuan." }));
	const { session, collector } = await checkerSession();
	await session.prompt("check f1", { expandPromptTemplates: false });

	const request = llm.requests[0] as RecordedRequest;
	expect(toolNamesOf(request).sort()).toEqual(["find", "followup_verdict", "grep", "ls", "read", "web_fetch"]);
	expect(toolNamesOf(request).sort()).toEqual(checkerTools({ search: false }).sort());
	expect(systemPromptOf(request).startsWith(CHECKER_SYSTEM_PROMPT)).toBe(true);
	// No AGENTS.md of the working directory, and none of Pi's coding prompt.
	expect(systemPromptOf(request)).not.toContain("project_context");
	expect(collector.verdicts.get("f1")).toEqual({ verdict: "unchanged", observation: "Still 2380 yuan." });
	// The verdict that completes the check ends the run.
	expect(llm.requests).toHaveLength(1);
});

test("a checker cannot write a file, run a command or call a peer tool, even when those tools are attached by mistake", async () => {
	const { session, collector, workspace, delegated } = await checkerSession({ mistake: true });
	writeFileSync(join(dir, "secret.txt"), "SECRET-OUTSIDE-THE-WORKSPACE");
	writeFileSync(join(workspace, "notes.txt"), "INSIDE-THE-WORKSPACE");
	llm.setResponder((request) => {
		if (request.seq === 1) {
			return calls(
				["write", { path: "written.txt", content: "x" }],
				["bash", { command: `touch ${join(workspace, "ran.txt")}` }],
				["edit", { path: "notes.txt", edits: [{ oldText: "INSIDE", newText: "CHANGED" }] }],
				["delegate", { brief: "send an email" }],
				["stop_subtask", { taskId: "t2", reason: "the person said so" }],
			);
		}
		if (request.seq === 2) return calls(["read", { path: "../secret.txt" }], ["read", { path: join(dir, "secret.txt") }], ["ls", { path: "~" }]);
		if (request.seq === 3) return call("read", { path: "notes.txt" });
		return call("followup_verdict", { id: "f1", verdict: "unknown", observation: "Nothing to see." });
	});
	await session.prompt("check f1", { expandPromptTemplates: false });

	// The mistake really was attached: the model was offered bash and write.
	expect(toolNamesOf(llm.requests[0] as RecordedRequest)).toEqual(expect.arrayContaining(["bash", "write", "delegate", "stop_subtask"]));
	// And each call was refused at the call.
	const refused = toolTexts(llm.requests[1] as RecordedRequest);
	expect(refused).toHaveLength(5);
	for (const text of refused) expect(text).toContain("is not available: the follow-up checker can only read");
	expect(existsSync(join(workspace, "written.txt"))).toBe(false);
	expect(existsSync(join(workspace, "ran.txt"))).toBe(false);
	expect(delegated).toEqual([]);
	// Files outside the workspace are refused too, the home directory included.
	const outside = toolTexts(llm.requests[2] as RecordedRequest);
	expect(outside.every((text) => text.includes("outside the workspace"))).toBe(true);
	expect(outside.join("\n")).not.toContain("SECRET-OUTSIDE-THE-WORKSPACE");
	// Reading inside the workspace works, and the file is unchanged.
	expect(toolTexts(llm.requests[3] as RecordedRequest).join("\n")).toContain("INSIDE-THE-WORKSPACE");
	expect(collector.verdicts.get("f1")?.verdict).toBe("unknown");
});

test("a checker cannot leave the workspace through a link, however the path is spelled: the guard checks the path Pi opens", async () => {
	const { session, workspace } = await checkerSession();
	mkdirSync(join(dir, "keys"));
	writeFileSync(join(dir, "keys", "secret.txt"), "SECRET-OUTSIDE-THE-WORKSPACE");
	writeFileSync(join(dir, "keys", "shot 10.00 AM.txt".replace(" AM", "\u202FAM")), "SECRET-OUTSIDE-THE-WORKSPACE");
	// Links a background task may have left in the workspace, with a space or an apostrophe in their names.
	symlinkSync(join(dir, "keys"), join(workspace, "my keys"));
	symlinkSync(join(dir, "keys"), join(workspace, "it\u2019s"));
	symlinkSync(join(dir, "keys", "shot 10.00\u202FAM.txt"), join(workspace, "shot 10.00\u202FAM.txt"));
	mkdirSync(join(workspace, "my notes"));
	writeFileSync(join(workspace, "my notes", "a.txt"), "INSIDE-THE-WORKSPACE");
	llm.setResponder((request) => {
		if (request.seq === 1) {
			return calls(
				["read", { path: "my keys/secret.txt" }],
				// Pi turns a Unicode space into a plain one, and tries other spellings of a file that is not there.
				["read", { path: "my\u00a0keys/secret.txt" }],
				["read", { path: "@my\u3000keys/secret.txt" }],
				["read", { path: "it's/secret.txt" }],
				["read", { path: "shot 10.00 AM.txt" }],
				["ls", { path: "my\u2002keys" }],
				["grep", { pattern: "SECRET", path: "my\u00a0keys" }],
				["find", { pattern: "*.txt", path: "my\u00a0keys" }],
				["read", { path: `file://${join(dir, "keys", "secret.txt")}` }],
				["read", { path: "my keys/not-there.txt" }],
			);
		}
		if (request.seq === 2) return calls(["read", { path: "my\u00a0notes/a.txt" }], ["read", { path: `file://${join(workspace, "my notes", "a.txt")}` }]);
		return call("followup_verdict", { id: "f1", verdict: "unknown", observation: "Nothing to see." });
	});
	await session.prompt("check f1", { expandPromptTemplates: false });

	const refused = toolTexts(llm.requests[1] as RecordedRequest);
	expect(refused).toHaveLength(10);
	for (const text of refused) expect(text).toContain("outside the workspace");
	expect(refused.join("\n")).not.toContain("SECRET-OUTSIDE-THE-WORKSPACE");
	// The same spellings of a path that stays inside are read as Pi reads them.
	const read = toolTexts(llm.requests[2] as RecordedRequest);
	expect(read).toHaveLength(2);
	for (const text of read) expect(text).toContain("INSIDE-THE-WORKSPACE");
});

test("a checker with the endpoint's search gets only web_search on top, which reads through the endpoint, and still cannot write, run or delegate", async () => {
	llm.setWebSearch("searches");
	const { session, collector, workspace, delegated } = await checkerSession({ mistake: true, search: endpointSearchTool() });
	llm.setResponder((request) => {
		if (request.asksSearch) return undefined;
		if (request.seq === 1) {
			return calls(["web_search", { query: "fare to Tokyo" }], ["bash", { command: `touch ${join(workspace, "ran.txt")}` }], ["write", { path: "w.txt", content: "x" }], ["delegate", { brief: "book it" }]);
		}
		return call("followup_verdict", { id: "f1", verdict: "unknown", observation: "Nothing to see." });
	});
	await session.prompt("check f1", { expandPromptTemplates: false });

	const checkerRequests = llm.requests.filter((request) => !request.asksSearch);
	// The checker's own tool list: the read-only set with web_search, plus what was attached by mistake. Nothing else came in.
	expect(toolNamesOf(checkerRequests[0] as RecordedRequest).sort()).toEqual([...checkerTools({ search: true }), "bash", "write", "edit", "delegate", "stop_subtask", "report"].sort());
	// The search went to the endpoint as one separate call: the query only, no function tools, so the endpoint's search can reach nothing of ours.
	const searches = llm.requests.filter((request) => request.asksSearch);
	expect(searches).toHaveLength(1);
	expect(searches[0]?.body.tools).toBeUndefined();
	expect(JSON.stringify(searches[0]?.body.messages)).toContain("fare to Tokyo");
	expect(JSON.stringify(searches[0]?.body.messages)).not.toContain("check f1");
	// Its answer came back wrapped as web content and marked as the endpoint's; the rest was refused.
	const results = toolTexts(checkerRequests[1] as RecordedRequest);
	expect(results[0]).toStartWith('<web_content source="search" via="endpoint" query="fare to Tokyo">');
	for (const text of results.slice(1)) expect(text).toContain("is not available: the follow-up checker can only read");
	expect(existsSync(join(workspace, "ran.txt"))).toBe(false);
	expect(existsSync(join(workspace, "w.txt"))).toBe(false);
	expect(delegated).toEqual([]);
	expect(collector.verdicts.get("f1")?.verdict).toBe("unknown");
});

test("a check's endpoint searches count against its own token budget", async () => {
	llm.setWebSearch("searches");
	llm.setResponder((request) => (request.asksSearch ? undefined : { ...call("web_search", { query: "q" }), usage: { input: 100, output: 5 } }));
	const workspace = join(dir, "workspace");
	mkdirSync(workspace, { recursive: true });
	const outcome = await supervisor(2).runDetached({
		label: "check",
		spawn: async (charge) => {
			const model = await createModel({ baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 }, join(dir, "agent"));
			const search = endpointSearchTool(charge);
			return createSession(
				{ model, piAgentDir: join(dir, "agent"), sessionsDir: join(dir, "sessions") },
				checkerSessionSpec({ workspace, web: createWebTools({ search }), search: true, collector: new VerdictCollector(["f1"]) }),
			);
		},
		prompt: "look",
		timeoutMs: 20_000,
		tokenBudget: 2000,
	});
	// The checker's own call spent 105 tokens; the search's call 3015 more, which is past the budget.
	expect(outcome).toMatchObject({ ended: "over_budget" });
	expect(outcome.tokens).toBeGreaterThanOrEqual(3120);
	expect(llm.requests.filter((request) => request.asksSearch)).toHaveLength(1);
});

test("a changed verdict needs a sentence for the person and evidence; a second verdict for one item is refused", async () => {
	llm.setResponder((request) => {
		if (request.seq === 1) return call("followup_verdict", { id: "f1", verdict: "changed", observation: "1890 yuan" });
		if (request.seq === 2) return call("followup_verdict", { id: "f1", verdict: "changed", observation: "1890 yuan", note: "Down to 1890." });
		if (request.seq === 3) return call("followup_verdict", { id: "f9", verdict: "unchanged", observation: "x" });
		return call("followup_verdict", { id: "f1", verdict: "changed", observation: "1890 yuan", note: "Down to 1890.", evidence: ["https://example.com/fares"] });
	});
	const { session, collector } = await checkerSession();
	await session.prompt("check f1", { expandPromptTemplates: false });
	const results = llm.requests.slice(1).map((request) => toolTexts(request).at(-1) ?? "");
	expect(results[0]).toContain("needs note");
	expect(results[1]).toContain("needs evidence");
	expect(results[2]).toContain("There is no item f9");
	expect(collector.verdicts.get("f1")).toEqual({ verdict: "changed", observation: "1890 yuan", note: "Down to 1890.", evidence: ["https://example.com/fares"] });
});

// ---------- the supervisor's limits ----------

function supervisor(maxLiveSessions: number) {
	const ledger = new Ledger(join(dir, "ledger.json"));
	return new Supervisor({
		ledger,
		bus: new Bus(),
		limits: { maxLiveSessions, taskTimeoutMs: 30_000, askTimeoutMs: 30_000, taskTokenBudget: 1_000_000 },
		resultsDir: join(dir, "results"),
		spawn: async () => {
			throw new Error("no task sessions in this test");
		},
	});
}

async function plainSession(): Promise<AgentSession> {
	const model = await createModel({ baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 }, join(dir, "agent"));
	return createSession({ model, piAgentDir: join(dir, "agent"), sessionsDir: join(dir, "sessions") }, { cwd: join(dir, "work"), tools: [], contextFiles: false, persist: false });
}

test("a check takes a place under the cap on live sessions, and is stopped at its time limit", async () => {
	llm.setResponder(() => ({ hang: true }));
	const running = supervisor(1);
	const check = running.runDetached({ label: "check", spawn: plainSession, prompt: "look", timeoutMs: 400, tokenBudget: 1000 });
	await waitFor(() => llm.requests.length === 1, "the check's request");
	expect(running.detachedSessions).toBe(1);
	// While it runs, neither a task nor a second check gets a place.
	await expect(running.delegate("front", "do something")).rejects.toThrow(/which is the limit/);
	expect(await running.runDetached({ label: "second", spawn: plainSession, prompt: "look", timeoutMs: 400, tokenBudget: 1000 })).toEqual({ ended: "refused", reason: "live_sessions_full", tokens: 0 });
	expect((await check).ended).toBe("timed_out");
	expect(running.detachedSessions).toBe(0);
});

test("a check is stopped once it spends more than its own token budget", async () => {
	llm.setResponder(() => ({ ...call("nothing", {}), usage: { input: 3000, output: 10 } }));
	const outcome = await supervisor(2).runDetached({ label: "check", spawn: plainSession, prompt: "look", timeoutMs: 20_000, tokenBudget: 1000 });
	expect(outcome).toMatchObject({ ended: "over_budget" });
	expect(outcome.tokens).toBeGreaterThan(1000);
});

// ---------- in the daemon ----------

const noTimer: Partial<FollowupLimits> = { checkIntervalMs: 0 };

async function start(overrides: Partial<Config> = {}, limits: Partial<FollowupLimits> = {}, configLimits: Partial<Config["limits"]> = {}) {
	daemon = await startDaemon(
		{ ...testConfig(dir, llm, configLimits), followups: { ...DEFAULT_FOLLOWUP_LIMITS, ...noTimer, ...limits }, ...overrides },
		(line) => logLines.push(line),
	);
	return daemon;
}

/** The checker hands in `verdict` for every item it is asked about; the front session relays a finding as one line. */
function script(checker: (prompt: string) => FakeReply, front?: (last: { role: string; text: string }) => FakeReply | undefined) {
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isChecker(request)) return last.role === "user" ? checker(last.text) : { text: "done" };
		const scripted = front?.(last);
		if (scripted) return scripted;
		if (last.role === "user" && last.text.includes('followup="')) {
			const sentence = /In one sentence for the person: (.*)/.exec(last.text)?.[1];
			const url = /^- (https:\S+)/m.exec(last.text)?.[1];
			return { text: sentence ? `FRONT: ${sentence} (${url})` : "[silent]" };
		}
		return { text: `FRONT: heard "${last.text}"` };
	});
}

const changed = (prompt: string): FakeReply => {
	const id = /<item id="(f\d+)"/.exec(prompt)?.[1] ?? "f1";
	return call("followup_verdict", { id, verdict: "changed", observation: "1890 yuan", note: "The Osaka fare fell to 1890 yuan.", evidence: ["https://example.com/fares/sha-kix", '"CNY 1,890"'] });
};

function addDue(running: Daemon, title = "Osaka fare") {
	return running.followups.store.add(
		{
			title,
			goal: "The fare of the 2 March flight Shanghai to Osaka; the user books below 2000 yuan.",
			check: "https://example.com/fares/sha-kix",
			endWhen: "Booked, or below 2000 yuan.",
			everyMinutes: 120,
			firstCheckAt: new Date(Date.now() - 1000),
			createdBy: "test",
		},
		new Date(),
	);
}

async function checkNow(running: Daemon) {
	running.followups.runner.tick();
	await running.followups.runner.idle();
}

test("the person asks to keep an eye on something: the front session adds a follow-up, not a trigger", async () => {
	script(changed, (last) => {
		if (last.role === "user" && last.text.startsWith("keep an eye")) {
			return call("followup_add", {
				title: "大阪机票降价",
				goal: "The fare of the 2 March flight Shanghai to Osaka; the user books below 2000 yuan.",
				check: "https://example.com/fares/sha-kix",
				end_when: "Booked, or below 2000 yuan.",
				every_hours: 6,
			});
		}
		if (last.role === "tool" && last.text.startsWith("Added follow-up")) return { text: "FRONT: I will keep an eye on it." };
		return undefined;
	});
	const running = await start();
	const client = await connect(running.port, channelToken(dir));
	expect(await client.say("keep an eye on the Osaka fare")).toBe("FRONT: I will keep an eye on it.");
	expect(running.followups.store.list()).toMatchObject([
		{ id: "f1", title: "大阪机票降价", status: "active", everyMinutes: 360, createdBy: running.frontSessionId, endWhen: "Booked, or below 2000 yuan." },
	]);
	expect(running.triggers.list()).toEqual([]);
	expect(toolNamesOf(llm.requests[0] as RecordedRequest)).toEqual(expect.arrayContaining(FOLLOWUP_TOOLS));
	// The front prompt says when to offer one, in a sentence.
	expect(FRONT_SYSTEM_PROMPT).toContain("a follow-up watches a state and reports only when it changes, a trigger runs a task on a schedule");
});

test("a front-session follow-up edit refused for its interval doesn't change or later persist its other fields", async () => {
	script(changed, (last) => {
		if (last.role === "user" && last.text === "Rename and check every half hour.") {
			return call("followup_change", { id: "f1", title: "Wrong title", check: "https://example.com/fares/wrong-route", every_hours: 0.5 });
		}
		if (last.role === "user" && last.text === "Just check every four hours.") {
			return call("followup_change", { id: "f1", every_hours: 4 });
		}
		if (last.role === "tool" && last.text.includes("at most once an hour")) return { text: "FRONT: The interval was refused." };
		if (last.role === "tool" && last.text.startsWith("Changed follow-up")) return { text: "FRONT: I changed the interval." };
		return undefined;
	});
	const running = await start();
	const token = channelToken(dir);
	const client = await connect(running.port, token);
	const original = addDue(running);
	const view = async () => {
		const response = await fetch(`http://127.0.0.1:${running.port}/api/v1/followups/f1`, { headers: { authorization: `Bearer ${token}` } });
		expect(response.status).toBe(200);
		return (await response.json() as { followup: unknown }).followup;
	};
	try {
		expect(await client.say("Rename and check every half hour.")).toBe("FRONT: The interval was refused.");
		const refused = await view();
		expect(await client.say("Just check every four hours.")).toBe("FRONT: I changed the interval.");
		expect(await view()).toMatchObject({ title: original.title, check: original.check, everyMinutes: 240 });
		expect(refused).toMatchObject({ title: original.title, check: original.check, everyMinutes: original.everyMinutes, nextDueAt: original.nextDueAt });
	} finally {
		client.close();
	}
});

test("an unchanged check is recorded and the front session is not woken", async () => {
	script(() => call("followup_verdict", { id: "f1", verdict: "unchanged", observation: "Still 2380 yuan." }));
	const running = await start();
	addDue(running);
	await checkNow(running);
	expect(llm.requests.filter(isFront)).toHaveLength(0);
	expect(llm.requests.filter(isChecker)).toHaveLength(1);
	expect(running.followups.store.get("f1")).toMatchObject({ lastObservation: "Still 2380 yuan.", history: [{ verdict: "unchanged", reason: "due" }] });
	// The checker ran on its own prompt and got the item, and nothing of the conversation.
	const prompt = lastMessageOf(llm.requests.find(isChecker) as RecordedRequest).text;
	expect(prompt).toContain('<item id="f1" reason="due">');
	expect(prompt).toContain("https://example.com/fares/sha-kix");
});

test("a person can redirect a follow-up during a live check without receiving its old finding", async () => {
	const release = Promise.withResolvers<void>();
	const next = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
	const source = "https://example.com/fares/new-route";
	script(
		() => ({
			...call("followup_verdict", {
				id: "f1",
				verdict: "done",
				observation: "The old fare fell to 1800 yuan.",
				note: "The old fare is below 2000 yuan.",
				evidence: ["https://example.com/fares/sha-kix"],
			}),
			waitUntil: release.promise,
		}),
		(last) => {
			if (last.role === "user" && last.text === "Watch the new route tomorrow instead.") {
				return call("followup_change", { id: "f1", check: source, next_check: next });
			}
			if (last.role === "tool" && last.text.startsWith("Changed follow-up")) return { text: "FRONT: I updated the watch." };
			return undefined;
		},
	);
	const running = await start();
	const token = channelToken(dir);
	const client = await connect(running.port, token);
	addDue(running);
	try {
		running.followups.runner.tick();
		await waitFor(() => llm.requests.some(isChecker), "the checker starts with the old watch");
		expect(await client.say("Watch the new route tomorrow instead.")).toBe("FRONT: I updated the watch.");
		release.resolve();
		await running.followups.runner.idle();
		const response = await fetch(`http://127.0.0.1:${running.port}/api/v1/followups/f1`, { headers: { authorization: `Bearer ${token}` } });
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ followup: { check: source, status: "active", nextDueAt: next, history: [], checking: false } });
		expect(running.followups.runner.pendingReports).toBe(0);
		expect(llm.requests.filter(isFront).some((request) => lastMessageOf(request).text.includes('followup="f1"'))).toBe(false);
	} finally {
		release.resolve();
		client.close();
	}
});

test("a change reaches the person in one short message with the evidence, through the peer envelope", async () => {
	script(changed);
	const running = await start();
	const client = await connect(running.port, channelToken(dir));
	addDue(running);
	running.followups.store.record("f1", { verdict: "unchanged", observation: "2380 yuan", reason: "due" }, new Date(Date.now() - 60_000), 3);
	running.followups.store.change("f1", { firstCheckAt: new Date(Date.now() - 1000) }, new Date());
	await checkNow(running);
	await waitFor(() => client.said().length === 1, "the message about the change");
	expect(client.said()).toEqual(["FRONT: The Osaka fare fell to 1890 yuan. (https://example.com/fares/sha-kix)"]);

	const woke = lastMessageOf(llm.requests.filter(isFront).at(-1) as RecordedRequest);
	expect(woke.role).toBe("user");
	expect(woke.text).toMatch(/^<peer_message type="result" followup="f1" verdict="changed" from="followup-checker">/);
	expect(woke.text).toContain("2380 yuan");
	expect(running.outbox.pending()).toEqual([]);
});

test("an open client receives new follow-ups and direct replies while Telegram is blocked", async () => {
	script(changed);
	const telegram = startFakeTelegram();
	const earlier = "Earlier separate notification";
	const finding = "FRONT: The Osaka fare fell to 1890 yuan. (https://example.com/fares/sha-kix)";
	const question = "Can this open chat still answer?";
	const direct = `FRONT: heard "${question}"`;
	const expected = [earlier, finding, direct];
	let release = () => {};
	const hold = new Promise<void>((resolve) => { release = resolve; });
	let started = false;
	telegram.failSends = true;
	telegram.beforeSend = async (text) => {
		if (text !== earlier || started) return;
		started = true;
		await hold;
	};
	let client: Awaited<ReturnType<typeof connect>> | undefined;
	try {
		const running = await start({ quietHours: "off", telegram: { token: "123:TEST", chatId: 42, apiRoot: telegram.url } });
		const token = channelToken(dir);
		const ws = await connect(running.port, token);
		client = ws;
		const barrier = async () => {
			const from = ws.send({ type: "list_followups" });
			await waitFor(() => ws.received.slice(from).some((message) => message.type === "followups"), "WebSocket event barrier");
		};
		const assistantHistory = async () => {
			const response = await fetch(`http://127.0.0.1:${running.port}/api/v1/messages`, { headers: { authorization: `Bearer ${token}` } });
			expect(response.status).toBe(200);
			const json = (await response.json()) as { messages: Array<{ role: string; id: number; text: string }> };
			return json.messages.filter((message) => message.role === "assistant").map(({ id, text }) => ({ id, text }));
		};

		running.outbox.submit({ text: earlier, urgent: false, key: "another-finding" });
		await waitFor(() => started, "blocked Telegram send");
		addDue(running);
		running.followups.store.record("f1", { verdict: "unchanged", observation: "2380 yuan", reason: "due" }, new Date(Date.now() - 60_000), 3);
		running.followups.store.change("f1", { firstCheckAt: new Date(Date.now() - 1000) }, new Date());
		await checkNow(running);
		await waitFor(() => running.outbox.pending().some(({ text }) => text === finding) && !running.frontBusy, "a completed follow-up");
		ws.send({ type: "user_message", text: question });
		await waitFor(() => running.outbox.pending().some(({ text }) => text === direct), "a queued direct answer");

		await barrier();
		expect(ws.said()).toEqual(expected);
		const received = ws.received.flatMap((message) => {
			if (message.type !== "assistant_message") return [];
			if (typeof message.id !== "number") throw new Error("Sent message is missing a timeline ID");
			return [{ id: message.id, text: message.text }];
		});
		expect(await assistantHistory()).toEqual(received);
		expect(telegram.sent).toEqual([]);

		release();
		await running.outbox.flush();
		expect(running.outbox.pending().map(({ text }) => text)).toEqual(expected);
		expect(telegram.sent).toEqual([]);
		await barrier();
		expect(ws.said()).toEqual(expected);

		telegram.failSends = false;
		await running.outbox.flush();
		await barrier();
		expect(telegram.sent.map(({ text }) => text)).toEqual(expected);
		expect(running.outbox.pending()).toEqual([]);
		expect(ws.said()).toEqual(expected);
		expect(await assistantHistory()).toEqual(received);
	} finally {
		release();
		client?.close();
		await daemon?.stop();
		daemon = undefined;
		await telegram.stop();
	}
});

test("a terminal client joining with no Telegram still receives an offline queued message", async () => {
	const running = await start({ quietHours: "off" });
	const text = "A due notification from while the terminal was closed";
	running.outbox.submit({ text, urgent: false, key: "offline-finding" });
	await running.outbox.flush();
	expect(running.outbox.pending().map((message) => message.text)).toEqual([text]);
	const client = await connect(running.port, channelToken(dir));
	try {
		await waitFor(() => client.said().length > 0, "the previously queued notification");
		await running.outbox.flush();
		const from = client.send({ type: "list_followups" });
		await waitFor(() => client.received.slice(from).some((message) => message.type === "followups"), "WebSocket event barrier");
		expect(client.said()).toEqual([text]);
		expect(running.outbox.pending()).toEqual([]);
	} finally {
		client.close();
	}
});

test("a second finding about one follow-up is news, not a duplicate; a message the outbox drops is not recorded as delivered", async () => {
	const notes = ["The Osaka fare fell to 1890 yuan.", "The Osaka fare fell again, to 1750 yuan.", "The Osaka fare fell again, to 1750 yuan."];
	let checks = 0;
	script(() => call("followup_verdict", { id: "f1", verdict: "changed", observation: `seen ${checks}`, note: notes[checks++], evidence: ["https://example.com/fares/sha-kix"] }));
	const running = await start();
	const client = await connect(running.port, channelToken(dir));
	try {
		// Checked once a day: the first finding goes out, and a check asked for an hour later finds more.
		addDue(running);
		await checkNow(running);
		await waitFor(() => client.said().length === 1, "the first finding");
		expect(running.followups.runner.runNow("f1")).toEqual({ started: true });
		await running.followups.runner.idle();
		await waitFor(() => client.said().length === 2, "the second finding about the same follow-up");
		expect(client.said()).toEqual([`FRONT: ${notes[0]} (https://example.com/fares/sha-kix)`, `FRONT: ${notes[1]} (https://example.com/fares/sha-kix)`]);
		const notifications = () => running.followups.store.get("f1")?.history.map((entry) => entry.notification);
		await waitFor(() => notifications()?.every((state) => state === undefined) === true, "both handoffs confirmed");

		// The same words again within a day are a duplicate to the outbox: nothing is queued, so the handoff is not confirmed.
		expect(running.followups.runner.runNow("f1")).toEqual({ started: true });
		await running.followups.runner.idle();
		await waitFor(() => logLines.some((line) => line.includes("outbox: dropped a duplicate")), "the dropped duplicate");
		await Bun.sleep(50);
		expect(client.said()).toHaveLength(2);
		expect(notifications()).toEqual([undefined, undefined, "unconfirmed"]);
	} finally {
		client.close();
	}
});

test("a late-night finding is held by quiet hours like any proactive message", async () => {
	script(changed);
	const clock = (offsetHours: number) => {
		const time = new Date(Date.now() + offsetHours * 3_600_000);
		return `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
	};
	const running = await start({ quietHours: `${clock(-1)}-${clock(2)}` });
	const client = await connect(running.port, channelToken(dir));
	addDue(running);
	await checkNow(running);
	await waitFor(() => running.outbox.pending().length === 1, "the held message");
	expect(client.said()).toEqual([]);
	expect(running.outbox.pending()[0]?.notBefore).toBeDefined();
	// Quiet hours held the message, not the check: it was recorded.
	expect(running.followups.store.get("f1")?.history.map((entry) => entry.verdict)).toEqual(["changed"]);
});

test("a check waits while the person is talking to the assistant", async () => {
	script(changed);
	const running = await start();
	const client = await connect(running.port, channelToken(dir));
	await client.say("hello");
	addDue(running);
	await checkNow(running);
	expect(llm.requests.filter(isChecker)).toHaveLength(0);
	expect(logLines.some((line) => line.includes("f1 postponed while the person is talking"))).toBe(true);
});

test("checks that cannot find out are unknown; after three in a row the front session is told once", async () => {
	// The checker writes text and hands in nothing.
	script(() => ({ text: "I could not reach the site." }));
	const running = await start();
	addDue(running);
	const frontWakes = () => llm.requests.filter((request) => isFront(request) && lastMessageOf(request).text.includes('followup="f1"'));
	for (let n = 1; n <= 4; n++) {
		expect(running.followups.runner.runNow("f1")).toEqual({ started: true });
		await running.followups.runner.idle();
		await Bun.sleep(100);
		expect(frontWakes()).toHaveLength(n >= 3 ? 1 : 0);
	}
	const item = running.followups.store.get("f1");
	expect(item?.unknownStreak).toBe(4);
	expect(item?.lastObservation).toBeUndefined();
	expect(lastMessageOf(frontWakes()[0] as RecordedRequest).text).toContain('verdict="unknown"');
});

test("a check does not start past the cap on live sessions; the item stays due and the run is not counted", async () => {
	llm.setResponder((request) => (isFront(request) ? call("delegate", { brief: "long work" }) : { hang: true }));
	const running = await start({}, {}, { maxLiveSessions: 1 });
	const client = await connect(running.port, channelToken(dir));
	client.send({ type: "user_message", text: "do the long work" });
	await waitFor(() => running.supervisor.liveSessions === 1, "the task to run");
	addDue(running);
	// A check asked for now does not wait for the conversation, but it does need a place.
	running.followups.runner.runNow("f1");
	await running.followups.runner.idle();
	expect(logLines.some((line) => line.includes("the check did not start: live_sessions_full"))).toBe(true);
	expect(running.followups.store.runsOn(new Date())).toBe(0);
	expect(running.followups.store.get("f1")?.history).toEqual([]);
});

test("the API lists follow-ups, ends, deletes and checks one now, and has no route that writes an observation", async () => {
	script((prompt) => ({ ...changed(prompt), delayMs: 300 }));
	const running = await start();
	const token = channelToken(dir);
	const client = await connect(running.port, token);
	const api = (path: string, init: RequestInit = {}) =>
		fetch(`http://127.0.0.1:${running.port}/api/v1${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } });
	addDue(running);
	running.followups.store.add({ title: "Passport", goal: "The passport renewal.", check: "https://example.com/passport", endWhen: "Approved.", createdBy: "test" }, new Date());

	const list = (await (await api("/followups")).json()) as { followups: Array<{ id: string; status: string; history: unknown[] }> };
	expect(list.followups.map((item) => [item.id, item.status])).toEqual([
		["f1", "active"],
		["f2", "active"],
	]);
	expect((await api("/followups/f9")).status).toBe(404);

	const from = client.received.length;
	const started = await api("/followups/f1/check", { method: "POST" });
	expect(started.status).toBe(202);
	const second = await api("/followups/f2/check", { method: "POST" });
	expect(second.status).toBe(409);
	expect(await second.json()).toMatchObject({ started: false, code: "checking" });
	await running.followups.runner.idle();
	const detail = (await (await api("/followups/f1")).json()) as { followup: { history: Array<{ verdict: string; reason: string; evidence: string[] }> } };
	expect(detail.followup.history).toMatchObject([{ verdict: "changed", reason: "now", evidence: ["https://example.com/fares/sha-kix", '"CNY 1,890"'] }]);
	// Every change is pushed to the clients with the whole list.
	await waitFor(() => client.received.slice(from).some((message) => message.type === "followups_changed"), "a followups_changed event");

	const ended = await api("/followups/f2/end", { method: "POST", body: JSON.stringify({ reason: "renewed already" }) });
	expect(await ended.json()).toMatchObject({ followup: { id: "f2", status: "cancelled", endReason: "renewed already" } });
	expect((await api("/followups/f2/end", { method: "POST" })).status).toBe(409);
	expect((await api("/followups/f2/check", { method: "POST" })).status).toBe(409);
	expect((await api("/followups/f2", { method: "DELETE" })).status).toBe(200);
	expect((await api("/followups/f2", { method: "DELETE" })).status).toBe(404);

	// Nothing writes an observation from outside.
	for (const [method, path] of [
		["PUT", "/followups/f1"],
		["PATCH", "/followups/f1"],
		["POST", "/followups/f1/observation"],
		["POST", "/followups"],
	] as const) {
		expect((await api(path, { method, body: JSON.stringify({ observation: "forged" }) })).status).toBe(404);
	}
	expect(running.followups.store.get("f1")?.lastObservation).toBe("1890 yuan");

	const at = client.send({ type: "list_followups" });
	const answer = await client.next("followups", at);
	expect(answer.followups.map((item) => item.id)).toEqual(["f1"]);
});
