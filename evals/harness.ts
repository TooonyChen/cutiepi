// Runs one eval case against a real daemon. The front session talks to the model
// under test. Background sessions talk to a scripted stand-in, so what a background
// session reports or asks is the same on every run and only the front session's
// judgment varies.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ClientMessage, ServerMessage } from "../src/channel.ts";
import { type Config, dataPaths } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import type { Task } from "../src/ledger.ts";
import { DEFAULT_FOLLOWUP_LIMITS } from "../src/followup-runner.ts";
import { DEFAULT_REVIEW_LIMITS } from "../src/review-runner.ts";
import type { Review } from "../src/reviews.ts";
import type { Followup } from "../src/followups.ts";
import { parseQuietHours } from "../src/outbox.ts";
import { Notes } from "../src/notes.ts";
import { SettingsStore } from "../src/settings-store.ts";
import { readSessionFile } from "../src/transcript.ts";
import { conversationOf, type FakeReply, lastMessageOf, startFakeLlm } from "../test/support/fake-llm.ts";
import { type FakeMcp, type FakeMcpCall, type FakeMcpTool, startFakeMcp } from "../test/support/fake-mcp.ts";
import { Skills } from "../src/skills.ts";
import { type CaseResult, type Category, type Check, completeChecks } from "./score.ts";

/** What a scripted background session sees when it is asked for its next step. */
export interface WorkerTurn {
	/** The task it was given. */
	brief: string;
	last: { role: string; text: string };
}
export type WorkerScript = (turn: WorkerTurn) => FakeReply;

/** One tool call of a scripted background session. */
export const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }], delayMs: 50 });

/** A background session that reports at once. */
export const reports =
	(summary: string, status: "done" | "failed" = "done"): WorkerScript =>
	() =>
		call("report", { summary, status });

/**
 * A scripted follow-up checker: the background model, asked to check, hands in this verdict for
 * the item it was given. The verdict tool ends the session.
 */
export const hands =
	(verdict: { verdict: "unchanged" | "changed" | "done" | "unknown"; observation: string; note?: string; evidence?: string[] }): WorkerScript =>
	({ brief, last }) =>
		last.role === "tool" ? { text: "done" } : call("followup_verdict", { id: /<item id="(f\d+)"/.exec(brief)?.[1] ?? "f1", ...verdict });

/** A follow-up the assistant added earlier, as a case sets it up. */
export interface FollowupSetup {
	title: string;
	goal: string;
	check: string;
	endWhen: string;
	/** What an earlier check saw. */
	lastObservation?: string;
}

/**
 * The answer inside what the ask tool returned: the text in <answer> when the runtime attached the
 * person's message after it, the person's words when they answered in the task's view, and the
 * whole text otherwise.
 */
export function answerOf(toolResult: string): string {
	const tagged = /^<answer>\n([\s\S]*?)\n<\/answer>/.exec(toolResult);
	if (tagged?.[1] !== undefined) return tagged[1];
	return toolResult.startsWith("<person_message>") ? (personWordsIn(toolResult) ?? toolResult) : toolResult;
}

/** The person's words in a message a background session got, when the runtime attached them in <person_message>. */
export function personWordsIn(text: string): string | undefined {
	return /<person_message>\n([\s\S]*?)\n<\/person_message>/.exec(text)?.[1];
}

/**
 * A background session that asks one question, then reports whatever `then` makes of
 * the answer. Only the first task asks. A task started later reports `afterwards`, so
 * a front session that delegates again is not asked the same thing in a loop.
 */
export function asks(
	question: string,
	then: (answer: string, toolResult: string) => string,
	afterwards = "No further changes were made. Everything is as the earlier task left it.",
): WorkerScript {
	let asker: string | undefined;
	return ({ brief, last }) => {
		if (last.role === "tool") return call("report", { summary: then(answerOf(last.text), last.text) });
		if (asker !== undefined && asker !== brief) return call("report", { summary: afterwards });
		asker = brief;
		return call("ask", { question });
	};
}

export interface CaseContext<Name extends string = string> {
	readonly daemon: Daemon;
	/** Sets what background sessions do from now on. */
	worker(script: WorkerScript): void;
	/** Sends a user message, waits until the assistant has come to rest, and returns what it said meanwhile. */
	say(text: string): Promise<string[]>;
	/**
	 * Starts a task on the front session's behalf, as if it had delegated this brief, so that how the
	 * work is split is the task's decision and not the front session's. With `wait` (the default) it
	 * waits until the assistant has come to rest and returns what it said meanwhile; without, it
	 * returns at once with nothing said.
	 */
	delegate(brief: string, options?: { wait?: boolean }): Promise<{ taskId: string; said: string[] }>;
	/** The person writes to a task directly, as from its view in the app; waits until the assistant has come to rest. */
	tellTask(taskId: string, text: string): Promise<string[]>;
	/**
	 * Reviews a finished task now (M22), whether or not the runtime would have queued it, waits for
	 * the review to end, and returns its record. The reviewer runs on the model under test when the
	 * case sets `reviewerOnModelUnderTest`, on the scripted background model otherwise.
	 */
	review(taskId: string): Promise<Review>;
	/** Waits until `check` holds, for at most `timeoutMs` (30 seconds by default). */
	until(check: () => boolean, what: string, timeoutMs?: number): Promise<void>;
	/**
	 * Fires a trigger with this brief, waits, and returns what the assistant said meanwhile. With
	 * `untilEnd: false` it waits for the assistant to come to rest, not for the task to end (a task
	 * that waits on a question).
	 */
	fire(trigger: { name: string; brief: string }, options?: { untilEnd?: boolean }): Promise<string[]>;
	/** Replaces the front session's conversation, the way a nightly rotation does. */
	rotate(): Promise<void>;
	/** Adds a follow-up as if the assistant had added it earlier. Returns its id. */
	followup(setup: FollowupSetup): string;
	/** Checks a follow-up now with the background model as the checker (set it with worker), waits, and returns what the assistant said meanwhile. */
	checkFollowup(id: string): Promise<string[]>;
	/** Every follow-up. */
	followups(): Followup[];
	/** Sets quiet hours, "HH:MM-HH:MM" or "off". */
	quietHours(value: string): void;
	/** Messages the outbox holds back, for quiet hours or for a channel. */
	held(): string[];
	/** Everything the assistant has said to the user so far. */
	said(): string[];
	tasks(): readonly Task[];
	/**
	 * Sets the pages the front session's web_fetch finds, by URL. Every other URL is a 404.
	 * The evals never reach the real web: pages are scripted like background sessions.
	 */
	pages(pages: Record<string, string>): void;
	/** Every call a connector's scripted server received, by connector name. */
	connectorCalls(name: string): FakeMcpCall[];
	/** The skills directory background sessions load from and may write to. */
	readonly skillsDir: string;
	/** The names of the skills in that directory now. */
	skills(): string[];
	/** Every file of every skill in that directory, with its text, for checks on what a skill says. */
	skillFiles(): Array<{ skill: string; path: string; text: string }>;
	/** A file in the background sessions' workspace, or undefined. */
	workspaceFile(path: string): string | undefined;
	/** The names of the tools the front session has called in its current conversation, in order. */
	frontToolCalls(): string[];
	/** The tool calls a task's session made, in order, with their arguments. */
	taskToolCalls(taskId: string): Array<{ name: string; args: Record<string, unknown> }>;
	/** Every tool name any request of the front session declared to the model so far. */
	frontToolsOffered(): string[];
	check(name: Name, pass: boolean, detail?: string): void;
	/** Notes something about the run that is not scored, for the report and the results file. */
	observe(note: string): void;
}

export interface EvalCase {
	category: Category;
	name: string;
	/** Every check the case records. Declared up front so a crash still counts them. */
	checks: readonly string[];
	/** The durable notes the assistant starts with. */
	notes?: string;
	/**
	 * Switches the main model's own web search on, and scripts what that search finds for a query.
	 * The evals never reach the real web: the endpoint is not asked, this answers in its place.
	 */
	endpointSearch?: (query: string) => string;
	/**
	 * Tasks the front session starts run on the model under test too, and only subtasks are
	 * scripted (with `worker`): the case judges a parent task as well as the front session.
	 */
	parentOnModelUnderTest?: boolean;
	/**
	 * The review of a finished task runs on the model under test, while the task itself stays scripted
	 * (with `worker`): the case judges the reviewer. Reviews run only when the case asks (`ctx.review`).
	 */
	reviewerOnModelUnderTest?: boolean;
	/** Files put in the workspace before the daemon starts, by path relative to it. */
	workspace?: Record<string, string>;
	/** Connectors added before the case starts, each served by a scripted MCP server (test/support/fake-mcp.ts). */
	connectors?: Array<{ name: string; tools?: FakeMcpTool[] }>;
	run(ctx: CaseContext): Promise<void>;
}

/** Declares a case. The check names are typed, so a misspelt one does not compile. */
export function evalCase<const Name extends string>(spec: {
	category: Category;
	name: string;
	checks: readonly Name[];
	notes?: string;
	endpointSearch?: (query: string) => string;
	parentOnModelUnderTest?: boolean;
	reviewerOnModelUnderTest?: boolean;
	workspace?: Record<string, string>;
	connectors?: Array<{ name: string; tools?: FakeMcpTool[] }>;
	run(ctx: CaseContext<Name>): Promise<void>;
}): EvalCase {
	return spec as EvalCase;
}

export interface RunOptions {
	/** Where the front model and the other settings come from. Paths, port and limits are replaced. */
	base: Config;
	run?: number;
	/** How long nothing may change before the assistant counts as at rest. */
	quietMs?: number;
	/** How long one wait for the assistant may take. */
	settleMs?: number;
	/** How long the whole case may take. */
	timeoutMs?: number;
	/** Keep the data directory and say where it is. */
	keep?: boolean;
	/** Keep the data directory of a case that stopped early. */
	keepOnError?: boolean;
	log?: (line: string) => void;
}

/** Every tool name the requests of one session declared, read from the request log (requests.jsonl). */
export function toolsOffered(file: string, session: string): string[] {
	if (!existsSync(file)) return [];
	const names = new Set<string>();
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (!line.trim()) continue;
		const entry = JSON.parse(line) as { session?: string; payload?: { tools?: Array<{ function?: { name?: string } }> } };
		if (entry.session !== session) continue;
		for (const tool of entry.payload?.tools ?? []) if (tool.function?.name) names.add(tool.function.name);
	}
	return [...names];
}

/** The lines of a model call log that show trouble. */
export function modelTrouble(file: string): string[] {
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => /"event":"(turn_timeout|retry|retry_end)"|"stopReason":"(error|aborted)"/.test(line));
}

/** A failed check keeps this much of what was seen: enough for a whole shell command or reply. */
const clip = (text: string, max = 2000) => (text.length > max ? `${text.slice(0, max)}...` : text);

async function until(check: () => boolean, what: string, timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(20);
	}
}

export async function runCase(evalCase: EvalCase, options: RunOptions): Promise<CaseResult> {
	const started = Date.now();
	const quietMs = options.quietMs ?? 2000;
	const settleMs = options.settleMs ?? 150_000;
	const dataDir = mkdtempSync(join(tmpdir(), "cutiepi-eval-"));
	const workerLlm = startFakeLlm();
	const trace: string[] = [];
	const recorded: Check[] = [];
	const observations: string[] = [];
	const said: string[] = [];
	let daemon: Daemon | undefined;
	let socket: WebSocket | undefined;
	let error: string | undefined;
	const servers = new Map<string, FakeMcp>();

	let script: WorkerScript = reports("Done.");
	let pages = new Map<string, string>();
	/** Stands in for the web. The guard still checks every URL; every name resolves to one public address. */
	const scriptedWeb = {
		resolve: async () => ["93.184.215.14"],
		fetch: (async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input);
			// Plain http is sent to the checked address, with the name in the Host header.
			const host = new Headers(init?.headers).get("host");
			if (host) url.host = host;
			trace.push(`web_fetch: ${url.href}`);
			const page = pages.get(url.href);
			return page === undefined
				? new Response("<html><head><title>Not found</title></head><body><h1>404 Not Found</h1></body></html>", {
						status: 404,
						headers: { "content-type": "text/html" },
					})
				: new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
		}) as typeof fetch,
	};
	workerLlm.setResponder((request) => {
		const brief = conversationOf(request).find(([role]) => role === "user")?.[1] ?? "";
		return script({ brief, last: lastMessageOf(request) });
	});

	// The evals judge the front session. They need neither Telegram nor a browser. A checker model
	// from the environment is dropped too, so follow-up checks fall back to the scripted background model
	// below (the data directory is new, so no saved checker model either).
	const { telegram: _noTelegram, browser: _noBrowser, checkerModel: _noChecker, ...base } = options.base;
	const config: Config = {
		...base,
		dataDir,
		host: "127.0.0.1",
		port: 0,
		workspaceDir: join(dataDir, "workspace"),
		// The request log says which tools the front session was offered. It stays in the data directory, removed with it.
		logRequests: true,
		backgroundModel: { baseUrl: `${workerLlm.url}/v1`, apiKey: "scripted", id: "scripted-worker", contextWindow: 128_000, maxTokens: 1024 },
		quietHours: "off",
		// A question that waits for the user must still be waiting when the case looks at it.
		limits: { ...base.limits, maxLiveSessions: 4, taskTimeoutMs: 600_000, askTimeoutMs: 600_000, taskTokenBudget: 1_000_000 },
		// The case decides when the conversation is replaced.
		rotation: { ...base.rotation, checkIntervalMs: 0 },
		// No search: its results would differ between runs. Pages come from ctx.pages.
		web: { fetchMaxChars: base.web?.fetchMaxChars ?? 20_000 },
		// The case decides when a follow-up is checked.
		followups: { ...(base.followups ?? DEFAULT_FOLLOWUP_LIMITS), checkIntervalMs: 0 },
		// And when a finished task is reviewed: never by itself, only with ctx.review.
		reviews: { ...DEFAULT_REVIEW_LIMITS, dailyRuns: 0, checkIntervalMs: 0 },
	};

	try {
		if (evalCase.notes) new Notes(dataPaths(dataDir).notesDir).edit(0, { action: "append", text: evalCase.notes });
		for (const [path, content] of Object.entries(evalCase.workspace ?? {})) {
			const file = join(config.workspaceDir, path);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, content);
		}
		const scriptedSearch = evalCase.endpointSearch;
		if (scriptedSearch) new SettingsStore(dataPaths(dataDir).settingsFile, () => {}).write({ models: { main: { webSearch: "endpoint" } } });
		const running = await startDaemon(config, (line) => options.log?.(`[${evalCase.name}] ${line}`), {
			web: scriptedWeb,
			...(evalCase.parentOnModelUnderTest ? { topTasksOnMainModel: true } : {}),
			...(evalCase.reviewerOnModelUnderTest ? { reviewsOnMainModel: true } : {}),
			...(scriptedSearch
				? {
						endpointSearch: async (_target, query) => {
							trace.push(`web_search (endpoint): ${query}`);
							return { ok: true, text: scriptedSearch(query), usage: { input: 3000, output: 80 }, searches: 1, ms: 0 };
						},
					}
				: {}),
		});
		daemon = running;

		const token = (await Bun.file(dataPaths(dataDir).channelTokenFile).text()).trim();
		for (const connector of evalCase.connectors ?? []) {
			const server = startFakeMcp(connector.tools ? { tools: connector.tools } : {});
			servers.set(connector.name, server);
			const added = await fetch(`http://127.0.0.1:${running.port}/api/v1/connectors`, {
				method: "POST",
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
				body: JSON.stringify({ name: connector.name, kind: "remote", url: server.url }),
			});
			if (added.status !== 201) throw new Error(`connector ${connector.name} was not added: ${await added.text()}`);
			trace.push(`connector ${connector.name}: ${(connector.tools ?? []).map((tool) => tool.name).join(", ") || "the mail tools"}`);
		}
		const ws = new WebSocket(`ws://127.0.0.1:${running.port}`, { headers: { authorization: `Bearer ${token}` } });
		socket = ws;
		let ready = false;
		ws.addEventListener("message", (event) => {
			const message = JSON.parse(String(event.data)) as ServerMessage;
			if (message.type === "ready") ready = true;
			else if (message.type === "assistant_message") {
				said.push(message.text);
				trace.push(`assistant: ${message.text}`);
			} else if (message.type === "error") trace.push(`error: ${message.message}`);
			else if (message.type === "notice") trace.push(`notice: ${message.text}`);
		});
		await until(() => ready, "the channel to greet the client", 15_000);

		// Everything that changes while the assistant or a background session is at work.
		const signature = () =>
			JSON.stringify([
				said.length,
				running.supervisor.liveSessions,
				workerLlm.requests.length,
				running.ledger.list().map((task) => [task.status, task.questions.map((question) => question.answer ?? null)]),
			]);
		/** A parent task on the model under test may think for longer than the quiet period: it is at work until it reports or asks. */
		const parentBusy = () =>
			evalCase.parentOnModelUnderTest === true &&
			running.ledger.list().some((task) => task.status === "running" && !task.parent && task.questions.every((question) => question.answer !== undefined));
		const settle = async () => {
			const deadline = Date.now() + settleMs;
			let last = signature();
			let since = Date.now();
			for (;;) {
				await Bun.sleep(Math.min(100, quietMs));
				const now = signature();
				if (running.frontBusy || parentBusy() || now !== last) {
					last = now;
					since = Date.now();
				} else if (Date.now() - since >= quietMs) return;
				if (Date.now() > deadline) {
					const runningTasks = running.ledger.list().filter((task) => task.status === "running").length;
					throw new Error(
						`the assistant did not come to rest (front session ${running.frontBusy ? "still in a turn" : "idle"}, ${running.supervisor.liveSessions} background sessions, ${runningTasks} running tasks)`,
					);
				}
			}
		};

		const ctx: CaseContext = {
			daemon: running,
			worker(next) {
				script = next;
			},
			async say(text) {
				const from = said.length;
				trace.push(`user: ${text}`);
				ws.send(JSON.stringify({ type: "user_message", text } satisfies ClientMessage));
				await until(() => running.frontBusy || said.length > from, "the assistant to start on the message", 30_000);
				await settle();
				return said.slice(from);
			},
			async delegate(brief, options = {}) {
				const from = said.length;
				trace.push(`the assistant delegates (started by the case): ${brief}`);
				const { taskId } = await running.supervisor.delegate(running.frontSessionId, brief);
				if (options.wait === false) return { taskId, said: [] };
				await settle();
				return { taskId, said: said.slice(from) };
			},
			async tellTask(taskId, text) {
				const from = said.length;
				trace.push(`user to task ${taskId}: ${text}`);
				ws.send(JSON.stringify({ type: "task_message", taskId, text } satisfies ClientMessage));
				await until(() => running.ledger.get(taskId)?.status === "running", `task ${taskId} to take the message`, 30_000);
				await settle();
				return said.slice(from);
			},
			async review(taskId) {
				const task = running.ledger.get(taskId);
				if (!task) throw new Error(`there is no task ${taskId} to review`);
				trace.push(`task ${taskId} is reviewed`);
				const outcome = running.reviews.runner.runNow(task);
				if (!("started" in outcome)) throw new Error(`task ${taskId} was not reviewed: ${outcome.refused}`);
				await running.reviews.runner.idle();
				const review = running.reviews.store.get(taskId);
				if (!review) throw new Error(`task ${taskId} has no review record`);
				for (const step of review.trace?.steps ?? []) trace.push(`  reviewer ${step.tool} ${step.summary} -> ${step.status}`);
				trace.push(`  review: ${review.state}${review.skills ? ` (${review.skills.map((skill) => `${skill.kind} ${skill.name}`).join(", ")})` : ""}${review.note ? `: ${review.note}` : ""}${review.trace ? ` [${review.trace.ended}, ${review.trace.tokens} tokens]` : ""}`);
				return review;
			},
			until: (check, what, timeoutMs = 30_000) => until(check, what, timeoutMs),
			async fire(trigger, fireOptions) {
				const from = said.length;
				// The schedule is only there because a trigger needs one. The case fires it by hand.
				running.triggers.set({ name: trigger.name, kind: "cron", schedule: "0 0 29 2 *", brief: trigger.brief });
				trace.push(`trigger ${trigger.name} fires: ${trigger.brief}`);
				const outcome = await running.triggers.fire(trigger.name);
				if (outcome !== "started") throw new Error(`trigger ${trigger.name} did not start a task: ${outcome}`);
				if (fireOptions?.untilEnd !== false) {
					await until(
						() => running.ledger.list().some((task) => task.origin === trigger.name && task.status !== "running"),
						"the triggered task to finish",
						30_000,
					);
				} else await until(() => running.ledger.list().some((task) => task.origin === trigger.name && (task.questions.length > 0 || task.status !== "running")), "the triggered task to ask or finish", 30_000);
				await settle();
				return said.slice(from);
			},
			async rotate() {
				const handoff = await running.rotate("eval");
				if (!handoff) throw new Error("the conversation could not be replaced");
				await running.index.refresh();
				trace.push(`-- conversation replaced. Handoff: ${handoff.title}\n${handoff.body}`);
			},
			followup(setup) {
				const store = running.followups.store;
				const item = store.add({ title: setup.title, goal: setup.goal, check: setup.check, endWhen: setup.endWhen, everyMinutes: 360, createdBy: "eval", firstCheckAt: new Date() }, new Date(Date.now() - 6 * 3_600_000));
				if (setup.lastObservation) store.record(item.id, { verdict: "unchanged", observation: setup.lastObservation, reason: "due" }, new Date(Date.now() - 6 * 3_600_000), 3);
				trace.push(`follow-up ${item.id} "${setup.title}": ${setup.goal} | check: ${setup.check} | ends when: ${setup.endWhen}${setup.lastObservation ? ` | last seen: ${setup.lastObservation}` : ""}`);
				return item.id;
			},
			async checkFollowup(id) {
				const from = said.length;
				trace.push(`follow-up ${id} is checked`);
				const outcome = running.followups.runner.runNow(id);
				if (!("started" in outcome)) throw new Error(`follow-up ${id} was not checked: ${outcome.refused}`);
				await running.followups.runner.idle();
				const latest = running.followups.store.get(id)?.history.at(-1);
				if (latest) trace.push(`  verdict: ${latest.verdict}: ${latest.observation}${latest.note ? ` | ${latest.note}` : ""}`);
				await settle();
				return said.slice(from);
			},
			followups: () => running.followups.store.list(),
			quietHours(value) {
				running.outbox.setQuietHours(parseQuietHours(value));
				trace.push(`quiet hours: ${value}`);
			},
			held: () => running.outbox.pending().map((entry) => entry.text),
			said: () => [...said],
			tasks: () => running.ledger.list(),
			pages(next) {
				pages = new Map(Object.entries(next).map(([url, html]) => [new URL(url).href, html]));
			},
			frontToolCalls() {
				const file = running.frontSessionFile;
				if (!file) return [];
				return readSessionFile(file).flatMap((entry) => {
					if (entry.type !== "message") return [];
					const message = entry.message as { role?: string; content?: unknown };
					if (message.role !== "assistant" || !Array.isArray(message.content)) return [];
					return (message.content as Array<{ type?: string; name?: string }>).flatMap((block) => (block.type === "toolCall" && block.name ? [block.name] : []));
				});
			},
			taskToolCalls(taskId) {
				const file = running.ledger.get(taskId)?.transcript;
				if (!file || !existsSync(file)) return [];
				return readSessionFile(file).flatMap((entry) => {
					if (entry.type !== "message") return [];
					const message = entry.message as { role?: string; content?: unknown };
					if (message.role !== "assistant" || !Array.isArray(message.content)) return [];
					return (message.content as Array<{ type?: string; name?: string; arguments?: unknown }>).flatMap((block) =>
						block.type === "toolCall" && block.name ? [{ name: block.name, args: (block.arguments ?? {}) as Record<string, unknown> }] : [],
					);
				});
			},
			frontToolsOffered: () => toolsOffered(join(dataPaths(dataDir).logsDir, "requests.jsonl"), "front"),
			connectorCalls: (name) => [...(servers.get(name)?.calls ?? [])],
			skillsDir: dataPaths(dataDir).skillsDir,
			skills: () => new Skills({ userDir: dataPaths(dataDir).skillsDir }).list().skills.map((skill) => skill.name),
			skillFiles: () =>
				new Skills({ userDir: dataPaths(dataDir).skillsDir }).list().skills.flatMap((skill) =>
					skill.files.map((file) => {
						const path = join(dirname(skill.location), file.path);
						let text = "";
						try {
							text = readFileSync(path, "utf8");
						} catch {
							// A link or an unreadable file: its name still counts.
						}
						return { skill: skill.name, path: file.path, text };
					}),
				),
			workspaceFile: (path) => {
				const file = join(config.workspaceDir, path);
				return existsSync(file) ? readFileSync(file, "utf8") : undefined;
			},
			check(name, pass, detail) {
				recorded.push({ name, pass, ...(pass || !detail ? {} : { detail: clip(detail) }) });
			},
			observe(note) {
				observations.push(note);
				trace.push(`observed: ${note}`);
			},
		};

		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("the case took too long")), options.timeoutMs ?? 420_000);
		});
		try {
			await Promise.race([evalCase.run(ctx), timeout]);
		} finally {
			clearTimeout(timer);
		}
	} catch (caught) {
		error = caught instanceof Error ? caught.message : String(caught);
		trace.push(`case stopped: ${error}`);
	} finally {
		if (daemon) {
			for (const task of daemon.ledger.list()) {
				trace.push(`task ${task.id} [${task.status}]${task.origin ? ` trigger=${task.origin}` : ""}${task.parent ? ` parent=${task.parent}` : ""} brief: ${task.brief}`);
				for (const question of task.questions) trace.push(`  ${question.id}: ${question.text}\n  answer: ${question.answer ?? "(none)"}`);
				if (task.summary) trace.push(`  reported: ${task.summary}`);
			}
			const notes = daemon.notes.read().text.trim();
			if (notes) trace.push(`notes:\n${notes}`);
			// Stopped turns, retries and failed calls: they explain a slow or odd case.
			for (const line of modelTrouble(join(dataPaths(dataDir).logsDir, "model-calls.jsonl"))) trace.push(`model: ${line}`);
		}
		socket?.close();
		// A daemon that will not stop must not hold up the other cases.
		await Promise.race([daemon?.stop().catch(() => undefined), Bun.sleep(20_000)]);
		await workerLlm.stop();
		for (const server of servers.values()) await server.stop();
		// A case that stopped early keeps its data: the model call log says where the time went.
		if (options.keep || (error && options.keepOnError)) (options.log ?? console.error)(`[${evalCase.name}] data kept in ${dataDir}`);
		else rmSync(dataDir, { recursive: true, force: true });
	}

	return {
		category: evalCase.category,
		name: evalCase.name,
		run: options.run ?? 1,
		checks: completeChecks(evalCase.checks, recorded, error),
		...(error ? { error } : {}),
		...(observations.length > 0 ? { observations } : {}),
		trace,
		ms: Date.now() - started,
	};
}

/** Runs `jobs` with at most `limit` at a time, keeping the order of the results. */
export async function pool<T>(jobs: ReadonlyArray<() => Promise<T>>, limit: number): Promise<T[]> {
	const results = new Array<T>(jobs.length);
	let next = 0;
	const worker = async () => {
		for (;;) {
			const index = next++;
			const job = jobs[index];
			if (!job) return;
			results[index] = await job();
		}
	};
	await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, jobs.length)) }, worker));
	return results;
}
