// M17, second round: a finding that waits for a busy front session survives a restart and
// is handed over once; each check keeps a record of what it did, readable through the API
// and never shown to a model; an item that cannot be checked backs off.

import { afterEach, beforeEach, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FollowupReport } from "../src/bus.ts";
import { renderServerMessage } from "../src/channel.ts";
import type { Config } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { CHECKER_SYSTEM_PROMPT } from "../src/followup-checker.ts";
import { type CheckRun, DEFAULT_FOLLOWUP_LIMITS, FINDING_RETRY_MS, FollowupRunner, planChecks } from "../src/followup-runner.ts";
import { type CheckTrace, FINDING_ATTEMPTS_MAX, FollowupStore, followupView, MAX_BACKOFF_MINUTES, TRACE_STEPS_MAX, TRACES_KEPT } from "../src/followups.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { Outbox } from "../src/outbox.ts";
import { STEP_OUTPUT_CHARS } from "../src/task-conversation.ts";
import { type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { type FakeTelegram, startFakeTelegram } from "./support/fake-telegram.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

let dir: string;
let file: string;
let llm: FakeLlm;
let daemon: Daemon | undefined;
const T0 = new Date("2026-12-13T10:00:00");
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cutiepi-followups-"));
	file = join(dir, "followups.json");
	llm = startFakeLlm();
	daemon = undefined;
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

const input = (extra: Partial<Parameters<FollowupStore["add"]>[0]> = {}) => ({
	title: "Osaka fare",
	goal: "The fare of the 2 March flight Shanghai to Osaka; the user books below 2000 yuan.",
	check: "https://example.com/fares/sha-kix",
	endWhen: "Booked, or below 2000 yuan.",
	everyMinutes: 120,
	createdBy: "front-1",
	...extra,
});

const changedRun: CheckRun = {
	ended: "finished",
	verdicts: new Map([["f1", { verdict: "changed", observation: "1890 yuan", note: "The fare fell to 1890 yuan.", evidence: ["https://example.com/fares/sha-kix"] }]]),
};

function runner(store: FollowupStore, options: { busy?: () => boolean; run?: CheckRun } = {}) {
	const told: FollowupReport[] = [];
	const running = new FollowupRunner({
		store,
		limits: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 },
		runCheck: async () => options.run ?? changedRun,
		frontBusy: options.busy ?? (() => false),
		lastPersonAt: () => undefined,
		ready: () => true,
		tell: (report) => {
			told.push(report);
			return true;
		},
		now: () => minutes(130),
	});
	/** The front session answers every finding it holds: the outcome is durable and the finding leaves the store. */
	const answer = () => {
		for (const { key, offeredAt } of store.pendingFindings()) if (offeredAt) running.settled(key);
	};
	return { running, told, answer };
}

// ---------- findings survive a restart and are handed over once ----------

test("the verdict and the finding are saved in one write; after a restart the finding is handed over once", async () => {
	const first = new FollowupStore(file);
	first.add(input(), T0);
	const before = runner(first, { busy: () => true });
	before.running.runNow("f1");
	await before.running.idle();
	expect(before.told).toEqual([]);

	// The daemon stops here. What is on disk has both the check and the finding.
	const reopened = new FollowupStore(file);
	expect(reopened.get("f1")?.history.map((check) => check.verdict)).toEqual(["changed"]);
	expect(reopened.pendingFindings().map((finding) => finding.key)).toEqual(["f1#1"]);

	const after = runner(reopened);
	after.running.start();
	expect(after.told.map((report) => [report.id, report.outcome, report.note])).toEqual([["f1", "changed", "The fare fell to 1890 yuan."]]);
	after.running.flush();
	expect(after.told).toHaveLength(1);
	// It stays on disk, in flight, until the front session has answered it.
	expect(new FollowupStore(file).pendingFindings()).toEqual([expect.objectContaining({ key: "f1#1", attempts: 1, offeredAt: minutes(130).toISOString() })]);
	after.answer();

	// Another restart: nothing is handed over again.
	const again = runner(new FollowupStore(file));
	again.running.start();
	expect(again.told).toEqual([]);
});

test("a finding the front session could not take stays in the store; a deleted item's finding is dropped", async () => {
	const store = new FollowupStore(file);
	store.add(input(), T0);
	let take = false;
	const told: FollowupReport[] = [];
	const running = new FollowupRunner({
		store,
		limits: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 },
		runCheck: async () => changedRun,
		frontBusy: () => false,
		lastPersonAt: () => undefined,
		ready: () => true,
		tell: (report) => {
			if (take) told.push(report);
			return take;
		},
		now: () => minutes(130),
	});
	running.runNow("f1");
	await running.idle();
	expect(new FollowupStore(file).pendingFindings()).toHaveLength(1);
	take = true;
	running.flush();
	expect(told).toHaveLength(1);
	expect(new FollowupStore(file).pendingFindings()).toEqual([expect.objectContaining({ key: "f1#1", attempts: 1 })]);
	running.settled("f1#1");
	expect(new FollowupStore(file).pendingFindings()).toEqual([]);

	store.record("f1", { verdict: "changed", observation: "1790", note: "Lower.", evidence: ["x"], reason: "due" }, minutes(200), 3, (effect) => ({ ...told[0], id: effect.item.id }) as FollowupReport);
	expect(store.pendingFindings()).toHaveLength(1);
	store.remove("f1");
	expect(new FollowupStore(file).pendingFindings()).toEqual([]);
});

for (const patch of [
	{ goal: "Watch the return flight instead." },
	{ check: "https://example.com/fares/return" },
	{ endWhen: "Only end once the user has booked." },
]) {
	test(`changing a watch's ${Object.keys(patch)[0]} drops only its queued finding before restart`, async () => {
		const store = new FollowupStore(file);
		store.add(input(), T0);
		store.add(input({ title: "Another watch" }), T0);
		const before = runner(store, {
			busy: () => true,
			run: {
				ended: "finished",
				verdicts: new Map([...changedRun.verdicts, ["f2", { verdict: "done", observation: "The other watch completed." }]]),
			},
		});
		for (const id of ["f1", "f2"]) {
			expect(before.running.runNow(id)).toEqual({ started: true });
			await before.running.idle();
		}
		expect(store.pendingFindings().map(({ key }) => key)).toEqual(["f1#1", "f2#1"]);
		store.change("f1", patch, minutes(131));

		const reopened = new FollowupStore(file);
		expect(reopened.get("f1")).toMatchObject({ ...patch, status: "active", history: [{ verdict: "changed" }] });
		const after = runner(reopened);
		after.running.start();
		expect(after.told.map(({ id, outcome }) => [id, outcome])).toEqual([["f2", "done"]]);
		after.answer();
		expect(new FollowupStore(file).pendingFindings()).toEqual([]);
		after.running.flush();
		expect(after.told).toHaveLength(1);
	});
}

test("renaming or rescheduling a watch retains its queued finding under the new title", async () => {
	const store = new FollowupStore(file);
	const item = store.add(input(), T0);
	const before = runner(store, { busy: () => true });
	before.running.runNow(item.id);
	await before.running.idle();
	store.change(item.id, { title: "Osaka ticket", firstCheckAt: minutes(500) }, minutes(131));

	const after = runner(new FollowupStore(file));
	after.running.start();
	expect(after.told).toEqual([expect.objectContaining({ id: item.id, title: "Osaka ticket", observation: "1890 yuan" })]);
	after.answer();
	expect(new FollowupStore(file).pendingFindings()).toEqual([]);
});

for (const patch of [{ title: "Revised title" }, { goal: "Watch the return flight." }]) {
	test(`an edit's ${Object.keys(patch)[0]} and queued-finding effects both wait for a successful write`, async () => {
		const store = new FollowupStore(file);
		const item = store.add(input(), T0);
		const before = runner(store, { busy: () => true });
		before.running.runNow(item.id);
		await before.running.idle();
		const oldItem = store.get(item.id);
		const oldQueue = store.pendingFindings();
		expect(oldQueue).toHaveLength(1);
		const updates: Array<{ item: unknown; queue: unknown }> = [];
		store.onChange(() => {
			const disk = new FollowupStore(file);
			expect(store.get(item.id)).toEqual(disk.get(item.id));
			expect(store.pendingFindings()).toEqual(disk.pendingFindings());
			updates.push({ item: store.get(item.id), queue: store.pendingFindings() });
		});
		mkdirSync(`${file}.tmp`);
		expect(() => store.change(item.id, patch, minutes(131))).toThrow();
		rmdirSync(`${file}.tmp`);
		expect(updates).toEqual([]);
		expect(store.get(item.id)).toEqual(oldItem);
		expect(store.pendingFindings()).toEqual(oldQueue);
		expect(new FollowupStore(file).get(item.id)).toEqual(oldItem);
		expect(new FollowupStore(file).pendingFindings()).toEqual(oldQueue);

		const accepted = store.change(item.id, patch, minutes(132));
		expect(accepted).toMatchObject(patch);
		expect(accepted.history).toEqual(oldItem?.history ?? []);
		const finalQueue = patch.title ? [expect.objectContaining({ report: expect.objectContaining({ title: patch.title }) })] : [];
		expect(updates).toEqual([{ item: accepted, queue: finalQueue }]);
		expect(new FollowupStore(file).pendingFindings()).toEqual(finalQueue);
	});
}

test("the first failure of an edited watch can replace a pending warning the assistant never received", async () => {
	const store = new FollowupStore(file);
	const item = store.add(input(), T0);
	const unknownRun: CheckRun = {
		ended: "finished",
		verdicts: new Map([[item.id, { verdict: "unknown", observation: "The site isn't answering." }]]),
	};
	const before = runner(store, { busy: () => true, run: unknownRun });
	for (let i = 0; i < DEFAULT_FOLLOWUP_LIMITS.unknownLimit; i++) {
		expect(before.running.runNow(item.id)).toEqual({ started: true });
		await before.running.idle();
	}
	expect(store.pendingFindings()).toEqual([expect.objectContaining({ report: expect.objectContaining({ outcome: "unknown" }) })]);
	store.change(item.id, { goal: "Watch the return flight instead." }, minutes(131));
	const reopened = new FollowupStore(file);
	expect(reopened.pendingFindings()).toEqual([]);
	const after = runner(reopened, { run: unknownRun });
	expect(after.running.runNow(item.id)).toEqual({ started: true });
	await after.running.idle();
	expect(after.told).toEqual([expect.objectContaining({ id: item.id, outcome: "unknown", goal: "Watch the return flight instead." })]);
});

test("reopening a legacy file with a cancelled watch does not hand off its old finding", async () => {
	const store = new FollowupStore(file);
	const item = store.add(input(), T0);
	const before = runner(store, { busy: () => true });
	before.running.runNow(item.id);
	await before.running.idle();
	const legacy = JSON.parse(readFileSync(file, "utf8"));
	expect(legacy.findings).toHaveLength(1);
	legacy.items[0].status = "cancelled"; // Older files left the now-obsolete finding in the queue.
	writeFileSync(file, JSON.stringify(legacy));

	const reopened = new FollowupStore(file);
	const after = runner(reopened);
	after.running.start();
	expect(after.told).toEqual([]);
	expect(reopened.get(item.id)).toMatchObject({ status: "cancelled", history: [{ verdict: "changed" }] });
});

// ---------- backing off ----------

test("past the unknown limit each further unknown doubles the interval, up to a week; a known verdict restores it", () => {
	const store = new FollowupStore(file);
	store.add(input({ everyMinutes: 24 * 60 }), T0);
	const gaps: number[] = [];
	let at = T0;
	for (let n = 1; n <= 7; n++) {
		at = new Date(at.getTime() + 60_000);
		store.record("f1", { verdict: "unknown", observation: "the site is down", reason: "due" }, at, 3);
		const item = store.get("f1");
		gaps.push((new Date(item?.nextDueAt ?? 0).getTime() - at.getTime()) / 60_000);
	}
	// Told on the third; from the fourth on it backs off.
	expect(gaps).toEqual([1440, 1440, 1440, 2880, 5760, MAX_BACKOFF_MINUTES, MAX_BACKOFF_MINUTES]);
	expect(store.get("f1")?.backoffMinutes).toBe(MAX_BACKOFF_MINUTES);

	at = new Date(at.getTime() + 60_000);
	store.record("f1", { verdict: "unchanged", observation: "back up, 2380 yuan", reason: "due" }, at, 3);
	expect(store.get("f1")?.backoffMinutes).toBeUndefined();
	expect(new Date(store.get("f1")?.nextDueAt ?? 0).getTime() - at.getTime()).toBe(1440 * 60_000);
});

test("a new way of checking ends the backing off; the list and the text channels say an item backs off", () => {
	const store = new FollowupStore(file);
	store.add(input(), T0);
	for (let n = 1; n <= 4; n++) store.record("f1", { verdict: "unknown", observation: "down", reason: "due" }, minutes(n), 3);
	expect(store.get("f1")?.backoffMinutes).toBe(240);
	const view = followupView(store.get("f1") as NonNullable<ReturnType<FollowupStore["get"]>>);
	expect(view.backoffMinutes).toBe(240);
	expect(view.nextDueAt).toBe(new Date(minutes(4).getTime() + 240 * 60_000).toISOString());
	expect(renderServerMessage({ type: "followups", followups: [view] })).toContain("looked at only every 4 h");

	store.change("f1", { check: "https://example.com/fares/v2/sha-kix" }, minutes(5));
	expect(store.get("f1")?.backoffMinutes).toBeUndefined();
	expect(store.get("f1")?.unknownStreak).toBe(0);
	// The next check is no longer the backed-off one: one interval of its own after the last check.
	expect(store.get("f1")?.nextDueAt).toBe(new Date(minutes(4).getTime() + 120 * 60_000).toISOString());
});

test("a new way of checking leaves the next check alone when the item was not backing off, and a time given with it wins", () => {
	const store = new FollowupStore(file);
	store.add(input({ firstCheckAt: minutes(600) }), T0);
	store.change("f1", { check: "https://example.com/fares/v2/sha-kix" }, minutes(5));
	expect(store.get("f1")?.nextDueAt).toBe(minutes(600).toISOString());

	store.add(input(), T0);
	for (let n = 1; n <= 4; n++) store.record("f2", { verdict: "unknown", observation: "down", reason: "due" }, minutes(n), 3);
	store.change("f2", { check: "https://example.com/fares/v2/sha-kix", firstCheckAt: minutes(30) }, minutes(5));
	expect(store.get("f2")).toMatchObject({ nextDueAt: minutes(30).toISOString() });
	expect(store.get("f2")?.backoffMinutes).toBeUndefined();
	// Long overdue after the back-off: it is due now, never in the past of the edit.
	store.add(input({ everyMinutes: 60 }), T0);
	for (let n = 1; n <= 4; n++) store.record("f3", { verdict: "unknown", observation: "down", reason: "due" }, minutes(n), 3);
	store.change("f3", { check: "https://example.com/fares/v3" }, minutes(100));
	expect(store.get("f3")?.nextDueAt).toBe(minutes(100).toISOString());
});

test("an item that backs off is not looked at again for an idle conversation, only at its own time", () => {
	const store = new FollowupStore(file);
	store.add(input({ everyMinutes: 24 * 60 }), T0);
	store.add(input({ everyMinutes: 24 * 60 }), T0);
	for (let n = 1; n <= 4; n++) store.record("f1", { verdict: "unknown", observation: "down", reason: "due" }, minutes(n), 3);
	const plan = planChecks(store.list(), { now: minutes(600), frontBusy: false, lastPersonAt: minutes(300), runsToday: 0, ready: true, checking: false }, DEFAULT_FOLLOWUP_LIMITS);
	expect("run" in plan && plan.run.map(({ item }) => item.id)).toEqual(["f2"]);
});

// ---------- the record of a check ----------

const trace = (steps: number): CheckTrace => ({
	ended: "finished",
	ms: 1200,
	tokens: 900,
	items: ["f1"],
	steps: Array.from({ length: steps }, (_, n) => ({ tool: "web_fetch", summary: `https://example.com/${n}`, status: "ok" as const, output: "page" })),
});

test("a record keeps at most a fixed number of steps, and only the most recent checks keep theirs", () => {
	const store = new FollowupStore(file);
	store.add(input(), T0);
	for (let n = 1; n <= TRACES_KEPT + 2; n++) store.record("f1", { verdict: "unchanged", observation: `check ${n}`, reason: "due", trace: trace(TRACE_STEPS_MAX + 4) }, minutes(n), 3);
	const history = store.get("f1")?.history ?? [];
	expect(history.map((check) => check.n)).toEqual([1, 2, 3, 4, 5]);
	expect(history.map((check) => check.trace !== undefined)).toEqual([false, false, true, true, true]);
	expect(store.checkOf("f1", 5)?.trace?.steps).toHaveLength(TRACE_STEPS_MAX);
	expect(store.checkOf("f1", 5)?.trace?.stepsLeftOut).toBe(4);
	// The list shows that a record exists, not the record.
	const view = followupView(store.get("f1") as NonNullable<ReturnType<FollowupStore["get"]>>);
	expect(view.history.map((check) => check.hasTrace)).toEqual([false, false, true, true, true]);
	expect(JSON.stringify(view)).not.toContain("https://example.com/0");
});

// ---------- in the daemon ----------

const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
const isChecker = (request: RecordedRequest) => systemPromptOf(request).startsWith(CHECKER_SYSTEM_PROMPT);
const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);

async function start(overrides: Partial<Config> = {}) {
	daemon = await startDaemon({ ...testConfig(dir, llm), followups: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 }, ...overrides });
	return daemon;
}

function addItem(running: Daemon) {
	return running.followups.store.add({ ...input(), firstCheckAt: new Date(Date.now() - 1000), createdBy: "test" }, new Date());
}

test("a finding that waits for a busy front session reaches it after a restart, and only once", async () => {
	const changed = call("followup_verdict", { id: "f1", verdict: "changed", observation: "1890 yuan", note: "The fare fell to 1890 yuan.", evidence: ["https://example.com/fares/sha-kix"] });
	llm.setResponder((request) => {
		if (isChecker(request)) return lastMessageOf(request).role === "user" ? changed : { text: "done" };
		const last = lastMessageOf(request);
		// The person's message keeps the front session busy for a long while.
		if (last.text === "tell me a long story") return { text: "Once upon a time", delayMs: 5_000 };
		return { text: last.text.includes('followup="f1"') ? "FRONT: The fare fell to 1890 yuan." : "FRONT: ok" };
	});
	const first = await start();
	addItem(first);
	const client = await connect(first.port, channelToken(dir));
	client.send({ type: "user_message", text: "tell me a long story" });
	await waitFor(() => first.frontBusy, "the front session to be busy");
	expect(first.followups.runner.runNow("f1")).toEqual({ started: true });
	await first.followups.runner.idle();
	expect(first.followups.runner.pendingReports).toBe(1);
	client.close();
	await first.stop();
	daemon = undefined;

	const frontWakes = () => llm.requests.filter((request) => isFront(request) && lastMessageOf(request).text.includes('followup="f1"')).length;
	expect(frontWakes()).toBe(0);
	const second = await start();
	const after = await connect(second.port, channelToken(dir));
	await waitFor(() => after.said().includes("FRONT: The fare fell to 1890 yuan."), "the finding after the restart");
	expect(frontWakes()).toBe(1);
	expect(second.followups.runner.pendingReports).toBe(0);
	after.close();
	await second.stop();
	daemon = undefined;

	const third = await start();
	await Bun.sleep(300);
	expect(frontWakes()).toBe(1);
	expect(third.followups.runner.pendingReports).toBe(0);
});

test("a requested watch is quiet until its one useful completion reaches the person after restart", async () => {
	const requestText = "Tell me once the sample field guide is ready.";
	const acknowledgment = "I’ll keep an eye on the sample field guide.";
	const notification = "The sample field guide is ready. (sample-guide.txt)";
	const morning = new Date(2026, 11, 13, 6);
	const afterMidnight = (hours: number, minutes = 0) => new Date(2026, 11, 13, hours, minutes);
	const workspace = join(dir, "workspace");
	const status = join(workspace, "sample-guide.txt");
	mkdirSync(workspace);
	writeFileSync(status, "GUIDE_PENDING");
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isChecker(request)) {
			if (last.role === "user") return call("read", { path: "sample-guide.txt" });
			if (last.text.includes("GUIDE_PENDING")) {
				return call("followup_verdict", { id: "f1", verdict: "changed", observation: "Still being reviewed.", note: "Review is in progress.", evidence: ["sample-guide.txt: GUIDE_PENDING"] });
			}
			if (last.text.includes("GUIDE_READY")) {
				return call("followup_verdict", { id: "f1", verdict: "done", observation: "Guide ready.", note: "The sample field guide is ready.", evidence: ["sample-guide.txt: GUIDE_READY"] });
			}
			return { text: "done" };
		}
		if (last.text === requestText) return call("followup_add", {
			title: "Sample field guide",
			goal: "Watch the sample field guide and tell the person only when it is ready.",
			check: "Read sample-guide.txt in the workspace.",
			end_when: "The file says GUIDE_READY.",
			every_hours: 1,
		});
		if (last.text.startsWith("Added follow-up")) return { text: acknowledgment };
		if (last.text.includes('followup="f1"')) return { text: last.text.includes('verdict="done"') ? notification : "[silent]" };
		return { text: "OK" };
	});
	const options: Partial<Config> = {
		quietHours: "00:00-06:00",
		followups: { ...DEFAULT_FOLLOWUP_LIMITS, idleMs: 30 * 60_000, checkIntervalMs: 0 },
	};
	// The daemon clock is controlled for idle/quiet hours; failure deadlines must use real elapsed time.
	const until = async (condition: () => boolean, what: string) => {
		const deadline = performance.now() + 4000;
		while (!condition()) {
			if (performance.now() >= deadline) throw new Error(`timed out waiting for ${what}`);
			await Bun.sleep(10);
		}
	};
	const token = () => channelToken(dir);
	const syncSocket = async (channel: Awaited<ReturnType<typeof connect>>) => {
		const from = channel.send({ type: "list_followups" });
		await until(() => channel.received.slice(from).some((message) => message.type === "followups"), "the WebSocket event barrier");
	};
	const api = async (path: string, running: Daemon) => {
		const result = await fetch(`http://127.0.0.1:${running.port}/api/v1${path}`, { headers: { authorization: `Bearer ${token()}` } });
		expect(result.status).toBe(200);
		return result.json() as Promise<{ messages?: { text: string }[]; followup?: unknown }>;
	};
	const checkerTurnCount = () => llm.requests.filter((req) => isChecker(req) && lastMessageOf(req).role === "user").length;
	const deltas = (messages: Awaited<ReturnType<typeof connect>>["received"]) =>
		messages.flatMap((message) => (message.type === "assistant_delta" ? [message.text] : [])).join("");
	let client: Awaited<ReturnType<typeof connect>> | undefined;
	try {
		setSystemTime(afterMidnight(1));
		const first = await start(options);
		client = await connect(first.port, token());
		expect(await client.say(requestText)).toBe(acknowledgment);
		expect(deltas(client.received)).toContain(acknowledgment);
		expect(first.triggers.list()).toEqual([]);
		expect((await api("/followups/f1", first)).followup).toMatchObject({ title: "Sample field guide", status: "active", nextDueAt: afterMidnight(2).toISOString() });
		await until(() => !first.frontBusy, "the acknowledgment to finish");

		const afterUser = client.received.length;
		setSystemTime(afterMidnight(1, 31));
		first.followups.runner.tick();
		await first.followups.runner.idle();
		await until(() => llm.requests.some((req) => isFront(req) && lastMessageOf(req).text.includes('verdict="changed"')), "the quiet-hours no-op summary");
		await until(() => !first.frontBusy, "the quiet summary to finish");
		await syncSocket(client);
		expect((await api("/messages", first)).messages?.map(({ text }) => text)).toEqual([requestText, acknowledgment]);
		expect(deltas(client.received.slice(afterUser))).toBe("");
		expect(client.said()).toEqual([acknowledgment]);
		expect(first.outbox.pending()).toEqual([]);
		expect(first.followups.store.get("f1")?.history).toMatchObject([{ reason: "idle", verdict: "changed" }]);

		setSystemTime(afterMidnight(2, 32));
		writeFileSync(status, "GUIDE_READY");
		first.followups.runner.tick();
		await first.followups.runner.idle();
		await until(() => first.outbox.pending().some(({ text }) => text === notification), "one delayed completion");
		expect(first.outbox.pending()).toMatchObject([{ text: notification, notBefore: morning.toISOString() }]);
		await syncSocket(client);
		expect((await api("/messages", first)).messages?.map(({ text }) => text)).toEqual([requestText, acknowledgment]);
		expect(deltas(client.received.slice(afterUser))).toBe("");
		expect(client.said()).toEqual([acknowledgment]);
		expect((await api("/followups/f1", first)).followup).toMatchObject({ status: "done", history: [{ reason: "idle", verdict: "changed" }, { reason: "due", verdict: "done" }] });
		expect(checkerTurnCount()).toBe(2);

		client.close();
		await first.stop();
		setSystemTime(afterMidnight(5, 59));
		const second = await start(options);
		client = await connect(second.port, token());
		await second.outbox.flush();
		expect(client.said()).toEqual([]);
		expect(second.outbox.pending()).toMatchObject([{ text: notification, notBefore: morning.toISOString() }]);
		setSystemTime(morning);
		await second.outbox.flush();
		await until(() => client?.said().includes(notification) === true, "the released completion");
		expect(client.said()).toEqual([notification]);
		expect(second.outbox.pending()).toEqual([]);
		expect((await api("/messages", second)).messages?.map(({ text }) => text)).toEqual([requestText, acknowledgment, notification]);

		client.close();
		await second.stop();
		const third = await start(options);
		client = await connect(third.port, token());
		third.followups.runner.tick();
		await third.followups.runner.idle();
		await third.outbox.flush();
		await syncSocket(client);
		expect(third.outbox.pending()).toEqual([]);
		expect(client.said()).toEqual([]);
		expect(checkerTurnCount()).toBe(2);
		expect((await api("/messages", third)).messages?.filter(({ text }) => text === notification)).toHaveLength(1);
	} finally {
		client?.close();
		setSystemTime();
	}
});

test("ending a watch via the API suppresses its queued message without suppressing another watch", async () => {
	const release = Promise.withResolvers<void>();
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isChecker(request)) {
			const id = /<item id="(f\d+)"/.exec(last.text)?.[1];
			return id
				? call("followup_verdict", { id, verdict: "changed", observation: `finding for ${id}`, note: `A change on ${id}.`, evidence: [`https://example.com/${id}`] })
				: { text: "done" };
		}
		if (last.text === "wait for me") return { text: "Ready.", waitUntil: release.promise };
		const id = /followup="(f\d+)"/.exec(last.text)?.[1];
		return { text: id ? `FRONT: finding for ${id}` : "FRONT: ok" };
	});
	// Explicitly disable quiet hours for this notification test.
	const running = await start({ quietHours: "off" });
	const first = addItem(running);
	const second = addItem(running);
	const token = channelToken(dir);
	const client = await connect(running.port, token);
	try {
		client.send({ type: "user_message", text: "wait for me" });
		await waitFor(() => running.frontBusy, "the front session to be busy");
		for (const id of [first.id, second.id]) {
			expect(running.followups.runner.runNow(id)).toEqual({ started: true });
			await running.followups.runner.idle();
		}
		expect(running.followups.runner.pendingReports).toBe(2);
		const response = await fetch(`http://127.0.0.1:${running.port}/api/v1/followups/${first.id}/end`, {
			method: "POST",
			headers: { authorization: `Bearer ${token}` },
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({ followup: { id: first.id, status: "cancelled", history: [{ verdict: "changed" }] } });
		release.resolve();
		await waitFor(() => client.said().includes(`FRONT: finding for ${second.id}`), "the other watch's finding");
		expect(client.said()).not.toContain(`FRONT: finding for ${first.id}`);
		expect(llm.requests.filter(isFront).some((request) => lastMessageOf(request).text.includes(`followup="${first.id}"`))).toBe(false);
	} finally {
		release.resolve();
		client.close();
	}
});

test("each check keeps a record of its tool calls, cut and redacted, readable through the API and never given to a model", async () => {
	const running = await start();
	const token = channelToken(dir);
	const workspace = join(dir, "workspace");
	mkdirSync(workspace, { recursive: true });
	writeFileSync(join(workspace, "big.txt"), `MARKER-FROM-A-FILE ${token} ${"x".repeat(5000)}`);
	writeFileSync(join(dir, "outside.txt"), "outside");
	let checks = 0;
	llm.setResponder((request) => {
		if (!isChecker(request)) return { text: "[silent]" };
		const last = lastMessageOf(request);
		if (last.role === "user") {
			checks++;
			return checks === 1 ? { toolCalls: [{ name: "read", args: { path: "big.txt" } }, { name: "read", args: { path: "../outside.txt" } }], usage: { input: 400, output: 20 } } : { text: "nothing" };
		}
		// It ends without a verdict: unknown, and the record says why.
		return { text: "I could not tell." };
	});
	addItem(running);
	running.followups.runner.runNow("f1");
	await running.followups.runner.idle();

	const api = (path: string) => fetch(`http://127.0.0.1:${running.port}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
	const item = (await (await api("/followups/f1")).json()) as { followup: { history: Array<Record<string, unknown>> } };
	expect(item.followup.history).toMatchObject([{ n: 1, verdict: "unknown", hasTrace: true }]);
	expect(item.followup.history[0]?.trace).toBeUndefined();

	const answer = (await (await api("/followups/f1/checks/1")).json()) as { check: { verdict: string; trace: CheckTrace } };
	expect(answer.check.verdict).toBe("unknown");
	const record = answer.check.trace;
	expect(record).toMatchObject({ ended: "finished", items: ["f1"] });
	expect(record.tokens).toBeGreaterThan(0);
	expect(record.ms).toBeGreaterThanOrEqual(0);
	expect(record.steps.map((step) => [step.tool, step.summary.endsWith("txt"), step.status])).toEqual([
		["read", true, "ok"],
		["read", true, "error"],
	]);
	const [inside, outside] = record.steps;
	expect(inside?.output.length).toBe(STEP_OUTPUT_CHARS);
	expect(inside).toMatchObject({ outputTruncated: true });
	expect(inside?.output).toContain("MARKER-FROM-A-FILE [redacted]");
	expect(JSON.stringify(record)).not.toContain(token);
	expect(outside?.output).toContain("outside the workspace");

	expect((await api("/followups/f1/checks/2")).status).toBe(404);
	expect((await api("/followups/f9/checks/1")).status).toBe(404);
	expect((await api("/followups/f1/checks/zero")).status).toBe(400);

	// The next check is not shown the record: no model reads it.
	running.followups.runner.runNow("f1");
	await running.followups.runner.idle();
	const secondPrompt = lastMessageOf(llm.requests.filter(isChecker).at(-1) as RecordedRequest).text;
	expect(secondPrompt).toContain('<item id="f1"');
	expect(secondPrompt).not.toContain("MARKER-FROM-A-FILE");
	expect(llm.requests.filter(isFront).some((request) => JSON.stringify(request.body).includes("MARKER-FROM-A-FILE"))).toBe(false);
});

test("the Telegram help names /followups", async () => {
	const telegram: FakeTelegram = startFakeTelegram();
	try {
		await start({ telegram: { token: "123:TEST", chatId: 42, apiRoot: telegram.url } });
		telegram.push(42, "/start");
		await waitFor(() => telegram.sent.length > 0, "the help text");
		expect(telegram.sent[0]?.text).toContain("/followups");
	} finally {
		await daemon?.stop();
		daemon = undefined;
		await telegram.stop();
	}
});

// Real local daemon and fake loopback provider; requires a writable temp directory.
test("a finding the daemon was killed holding is offered again once after the restart, and reaches the person once", async () => {
	const matches = (request: RecordedRequest) => isFront(request) && lastMessageOf(request).text.includes('followup="f1"');
	const wakes = () => llm.requests.filter(matches).length;
	const notification = "The requested field guide is ready.";
	llm.setResponder((request) => {
		if (isChecker(request)) return lastMessageOf(request).role === "user"
			? call("followup_verdict", { id: "f1", verdict: "done", observation: "GUIDE_READY", note: "The requested field guide is ready.", evidence: ["fixture: GUIDE_READY"] })
			: { text: "done" };
		if (matches(request)) return { hang: true };
		return { text: "ready" };
	});
	const boot = Promise.withResolvers<number>();
	const source = [
		'import { startDaemon } from "./src/daemon.ts";',
		'import { DEFAULT_FOLLOWUP_LIMITS } from "./src/followup-runner.ts";',
		'import { testConfig } from "./test/support/harness.ts";',
		'const dataDir = process.env.TEST_FOLLOWUP_DIR;',
		'const config = testConfig(dataDir, { url: process.env.TEST_FOLLOWUP_LLM_URL });',
		'const daemon = await startDaemon({ ...config, quietHours: "off", followups: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 } });',
		'daemon.followups.store.add({ title: "Field guide", goal: "Tell me once the field guide is ready", check: "Read the fixture readiness flag", endWhen: "The fixture says GUIDE_READY", everyMinutes: 60, createdBy: "fixture" }, new Date());',
		'process.send({ port: daemon.port });',
	].join("\n");
	const child = Bun.spawn([process.execPath, "--eval", source], {
		env: { ...process.env, TEST_FOLLOWUP_DIR: dir, TEST_FOLLOWUP_LLM_URL: llm.url },
		stdout: "ignore",
		stderr: "inherit",
		ipc(message: unknown) {
			if (message && typeof message === "object" && "port" in message && typeof message.port === "number") boot.resolve(message.port);
		},
	});
	try {
		const port = await Promise.race([
			boot.promise,
			child.exited.then((exit) => { throw new Error("fixture daemon exited before boot: " + exit); }),
		]);
		const headers = { authorization: "Bearer " + channelToken(dir) };
		const root = "http://127.0.0.1:" + port + "/api/v1";
		const response = await fetch(root + "/followups/f1/check", { method: "POST", headers });
		expect(response.status).toBe(202);
		await waitFor(() => wakes() === 1, "the first front request blocked before response");
		// The item has ended; its finding is on disk, in flight, with no answer from the front session yet.
		const atCrash = new FollowupStore(file);
		expect(atCrash.get("f1")).toMatchObject({ status: "done", history: [{ verdict: "done", note: notification }] });
		expect(atCrash.get("f1")?.history[0]?.notification).toBeUndefined();
		expect(atCrash.pendingFindings()).toEqual([expect.objectContaining({ key: "f1#1", attempts: 1, offeredAt: expect.any(String) })]);
		const before = await fetch(root + "/messages", { headers });
		expect(await before.json()).toMatchObject({ messages: [] });
		child.kill("SIGKILL");
		await child.exited;
		expect(child.signalCode).toBe("SIGKILL");

		// After the restart the front session answers.
		llm.setResponder((request) => (matches(request) ? { text: notification } : { text: "ready" }));
		const restarted = await start({ quietHours: "off" });
		const client = await connect(restarted.port, channelToken(dir));
		try {
			await waitFor(() => client.said().includes(notification), "the finding after the restart");
			await waitFor(() => restarted.followups.store.pendingFindings().length === 0, "the finding to leave the store");
			expect(wakes()).toBe(2);
			expect(client.said()).toEqual([notification]);
			expect(restarted.followups.store.get("f1")?.status).toBe("done");
			expect(restarted.followups.store.checkOf("f1", 1)?.notification).toBeUndefined();
		} finally {
			client.close();
		}
		await restarted.stop();
		daemon = undefined;

		// Another restart offers it no more.
		const third = await start({ quietHours: "off" });
		const again = await connect(third.port, channelToken(dir));
		try {
			third.followups.runner.flush();
			await Bun.sleep(200);
			await third.outbox.flush();
			expect(wakes()).toBe(2);
			expect(again.said()).toEqual([]);
			expect(third.timeline.page({ limit: 10 }).entries.filter((entry) => entry.text === notification)).toHaveLength(1);
		} finally {
			again.close();
		}
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
		await child.exited;
	}
});

test("a refused write before dispatch generates no front offer and the finding stays waiting", async () => {
	const store = new FollowupStore(file);
	store.add(input(), T0);
	const before = runner(store, { busy: () => true });
	before.running.runNow("f1");
	await before.running.idle();
	expect(store.pendingFindings()).toHaveLength(1);
	mkdirSync(file + ".tmp");
	const after = runner(store);
	try {
		after.running.flush();
		expect(after.told).toEqual([]);
		expect(store.checkOf("f1", 1)?.notification).toBeUndefined();
		expect(new FollowupStore(file).pendingFindings()).toEqual([expect.not.objectContaining({ offeredAt: expect.anything() })]);
	} finally {
		rmdirSync(file + ".tmp");
	}
	after.running.flush();
	expect(after.told).toHaveLength(1);
	expect(new FollowupStore(file).pendingFindings()).toEqual([expect.objectContaining({ key: "f1#1", attempts: 1, offeredAt: expect.any(String) })]);
	expect(new FollowupStore(file).checkOf("f1", 1)?.notification).toBeUndefined();
});

for (const reply of ["Confirmed fixture update.", "[silent]"]) {
	test("an automatic final answer settles the finding: " + reply, async () => {
		llm.setResponder((request) => {
			const last = lastMessageOf(request);
			if (isChecker(request)) return last.role === "user"
				? call("followup_verdict", { id: "f1", verdict: "done", observation: "Ready", note: "Ready.", evidence: ["fixture: Ready"] })
				: { text: "done" };
			return { text: reply };
		});
		const current = await start({ quietHours: "off" });
		const client = await connect(current.port, channelToken(dir));
		try {
			addItem(current);
			expect(current.followups.runner.runNow("f1")).toEqual({ started: true });
			await current.followups.runner.idle();
			await waitFor(() => llm.requests.some(isFront) && !current.frontBusy
				&& new FollowupStore(file).checkOf("f1", 1)?.notification === undefined, "pure settlement and durable status cleanup");
			expect(new FollowupStore(file).pendingFindings()).toEqual([]);
			if (reply === "[silent]") expect(client.said()).toEqual([]);
			else {
				await waitFor(() => client.said().includes(reply), "normal notification");
				expect(client.said().filter((text) => text === reply)).toHaveLength(1);
			}
		} finally {
			client.close();
		}
	});
}

// Append to the same real daemon test file; current fake checker and front both loopback only.
test("a real user reply during a finding still goes out under quiet hours, and the finding the front session answered is settled", async () => {
	const direct = "Ordinary concurrent fixture request.";
	const answer = "Ordinary fixture response.";
	const release = Promise.withResolvers<void>();
	const firstProvider = Promise.withResolvers<void>();
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isChecker(request)) return last.role === "user"
			? call("followup_verdict", { id: "f1", verdict: "done", observation: "Ready", note: "Ready.", evidence: ["fixture: Ready"] })
			: { text: "done" };
		if (last.text.includes(direct)) return { text: answer };
		if (last.text.includes('followup="f1"')) {
			firstProvider.resolve();
			return { text: "[silent]", waitUntil: release.promise };
		}
		return { text: "unrelated synthetic fixture response" };
	});
	// Keep the local daemon within quiet hours without changing system time.
	const wallClock = (offset: number) => {
		const time = new Date(Date.now() + offset * 60_000);
		return String(time.getHours()).padStart(2, "0") + ":" + String(time.getMinutes()).padStart(2, "0");
	};
	const current = await start({ quietHours: wallClock(-40) + "-" + wallClock(40) });
	const client = await connect(current.port, channelToken(dir));
	try {
		addItem(current);
		expect(current.followups.runner.runNow("f1")).toEqual({ started: true });
		await waitFor(() => llm.requests.some((request) => isFront(request) && lastMessageOf(request).text.includes('followup="f1"')), "the first proactive provider input", 5_000);
		await firstProvider.promise;
		expect(new FollowupStore(file).pendingFindings()).toEqual([expect.objectContaining({ key: "f1#1", offeredAt: expect.any(String) })]);
		const from = client.send({ type: "user_message", text: direct });
		expect((await client.next("user_message", from)).text).toBe(direct);
		release.resolve();
		await waitFor(() => client.said().includes(answer) && !current.frontBusy, "ordinary reply despite quiet hours", 5_000);
		expect(client.said()).toEqual([answer]);
		const requests = llm.requests.filter(isFront);
		expect(requests).toHaveLength(2);
		const mixedProvider = requests[1];
		expect(mixedProvider && lastMessageOf(mixedProvider).text).toContain(direct);
		expect(JSON.stringify(mixedProvider?.body.messages)).toContain("followup=");
		// The front session read the finding and ended its turn normally: a deliberate answer, not offered again.
		await waitFor(() => new FollowupStore(file).pendingFindings().length === 0, "the answered finding to leave the store");
		expect(new FollowupStore(file).checkOf("f1", 1)?.notification).toBeUndefined();
		expect(current.outbox.pending()).toEqual([]);
	} finally {
		release.resolve();
		client.close();
	}
});

test("a finding that waited for the person's turn stays on disk in flight while the front session answers it, and leaves once it has", async () => {
	const firstRelease = Promise.withResolvers<void>();
	const reportRelease = Promise.withResolvers<void>();
	const direct = "Hold this synthetic user request.";
	const isReport = (request: RecordedRequest) => isFront(request) && lastMessageOf(request).text.includes('followup="f1"');
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isChecker(request)) return last.role === "user"
			? call("followup_verdict", { id: "f1", verdict: "done", observation: "Ready", note: "Ready.", evidence: ["fixture: Ready"] })
			: { text: "done" };
		if (last.text === direct) return { text: "Initial user answer.", waitUntil: firstRelease.promise };
		if (isReport(request)) return { text: "[silent]", waitUntil: reportRelease.promise };
		return { text: "other fixture answer" };
	});
	const running = await start();
	const client = await connect(running.port, channelToken(dir));
	try {
		client.send({ type: "user_message", text: direct });
		await waitFor(() => llm.requests.some((request) => isFront(request) && lastMessageOf(request).text === direct), "the initial ordinary request", 5_000);
		addItem(running);
		expect(running.followups.runner.runNow("f1")).toEqual({ started: true });
		await running.followups.runner.idle();
		expect(running.followups.runner.pendingReports).toBe(1);
		expect(new FollowupStore(file).pendingFindings()).toEqual([expect.not.objectContaining({ offeredAt: expect.anything() })]);
		firstRelease.resolve();
		await waitFor(() => llm.requests.some(isReport), "deferred report reaches the front", 5_000);
		expect(new FollowupStore(file).pendingFindings()).toEqual([expect.objectContaining({ key: "f1#1", attempts: 1, offeredAt: expect.any(String) })]);
		expect(new FollowupStore(file).checkOf("f1", 1)?.notification).toBeUndefined();
		reportRelease.resolve();
		await waitFor(() => new FollowupStore(file).pendingFindings().length === 0 && !running.frontBusy, "the deliberate silence to settle the finding", 5_000);
		expect(new FollowupStore(file).checkOf("f1", 1)?.notification).toBeUndefined();
		expect(client.said()).toEqual(["Initial user answer."]);
	} finally {
		firstRelease.resolve();
		reportRelease.resolve();
		client.close();
	}
});

test("a failed attempt waits a while, the attempts are bounded, and a throwing observer cannot stop a handoff or the give-up", async () => {
	const store = new FollowupStore(file);
	store.add(input(), T0);
	const before = runner(store, { busy: () => true });
	before.running.runNow("f1");
	await before.running.idle();

	const notified: Array<"unconfirmed" | undefined> = [];
	store.onChange(() => { throw new Error("fixture observer error"); });
	store.onChange(() => { notified.push(new FollowupStore(file).checkOf("f1", 1)?.notification); });
	let take = false;
	let offers = 0;
	let clock = minutes(130);
	const log: string[] = [];
	const staged = new FollowupRunner({
		store, limits: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 }, runCheck: async () => changedRun,
		frontBusy: () => false, lastPersonAt: () => undefined, ready: () => true,
		tell: () => { offers++; return take; }, now: () => clock, log: (line) => log.push(line),
	});
	const onDisk = () => new FollowupStore(file).pendingFindings();
	// Nobody took it: the attempt did not happen.
	staged.flush();
	expect(offers).toBe(1);
	expect(onDisk()).toEqual([expect.not.objectContaining({ attempts: expect.anything() })]);

	mkdirSync(file + ".tmp");
	try {
		staged.flush();
		expect(offers).toBe(1); // A refused write offers nothing.
	} finally {
		rmdirSync(file + ".tmp");
	}

	take = true;
	for (let attempt = 1; attempt <= FINDING_ATTEMPTS_MAX; attempt++) {
		staged.flush();
		expect(offers).toBe(1 + attempt);
		expect(onDisk()).toEqual([expect.objectContaining({ attempts: attempt, offeredAt: clock.toISOString() })]);
		// The front session's turn failed.
		staged.failed("f1#1");
		if (attempt === FINDING_ATTEMPTS_MAX) break;
		expect(onDisk()).toEqual([expect.objectContaining({ attempts: attempt, retryAt: new Date(clock.getTime() + FINDING_RETRY_MS).toISOString() })]);
		staged.flush();
		expect(offers).toBe(1 + attempt); // Not before its time.
		clock = new Date(clock.getTime() + FINDING_RETRY_MS);
	}
	// Past the limit it is no longer offered, and the check says so.
	expect(onDisk()).toEqual([]);
	expect(new FollowupStore(file).checkOf("f1", 1)?.notification).toBe("unconfirmed");
	expect(log).toContain("follow-ups: gave up handing f1#1 to the front session; its check shows the notification as unconfirmed");
	clock = new Date(clock.getTime() + 10 * FINDING_RETRY_MS);
	staged.flush();
	expect(offers).toBe(1 + FINDING_ATTEMPTS_MAX);
	expect(notified).toEqual([]);
	await Promise.resolve();
	expect(notified).toEqual(["unconfirmed"]); // Published once, despite the throwing observer.
});

test("a waiting finding waits through no-model boots and offers once when a model is saved; one past its attempts is given up at boot", async () => {
	const store = new FollowupStore(file);
	const seed = (title: string) => {
		const item = store.add(input({ title }), T0);
		store.record(item.id, { verdict: "done", observation: "Ready", note: title, reason: "due" }, minutes(1), 3, (effect) => ({
			id: effect.item.id, title, goal: item.goal, endWhen: item.endWhen, outcome: "done", checkedAt: minutes(1).toISOString(),
			observation: "Ready", note: title, evidence: ["fixture: Ready"],
		}));
		return item.id;
	};
	const waiting = seed("A pending finding");
	const attempted = seed("An earlier uncertain attempt");
	// Its last attempt was in flight when the daemon stopped.
	for (let attempt = 1; attempt <= FINDING_ATTEMPTS_MAX; attempt++) {
		expect(store.offerFinding(attempted + "#1", minutes(attempt))?.attempts).toBe(attempt);
		if (attempt < FINDING_ATTEMPTS_MAX) store.returnFinding(attempted + "#1");
	}
	const automatic = "The pending fixture update is ready.";
	llm.setResponder(() => ({ text: automatic }));
	const noModel = { model: { contextWindow: 128_000, maxTokens: 1024 } };
	const first = await start(noModel);
	// No model-driven work (and no timer) is available. Neither boot nor an
	// ordinary extra flush is a valid boundary for claiming a pending result.
	first.followups.runner.flush();
	expect(new FollowupStore(file).pendingFindings().map((entry) => entry.key)).toEqual([waiting + "#1"]);
	expect(new FollowupStore(file).checkOf(waiting, 1)?.notification).toBeUndefined();
	expect(new FollowupStore(file).checkOf(attempted, 1)?.notification).toBe("unconfirmed");
	expect(llm.requests).toEqual([]);
	await first.stop();
	daemon = undefined;

	const running = await start(noModel);
	const client = await connect(running.port, channelToken(dir));
	const settings = "http://127.0.0.1:" + running.port + "/api/v1/settings";
	const headers = { authorization: "Bearer " + channelToken(dir), "content-type": "application/json" };
	const { LiveModels } = await import("../src/live-models.ts");
	const originalSync = LiveModels.prototype.sync;
	const allowSync = Promise.withResolvers<void>();
	LiveModels.prototype.sync = function (session) {
		return allowSync.promise.then(() => originalSync.call(this, session));
	};
	try {
		expect(new FollowupStore(file).pendingFindings().map((entry) => entry.key)).toEqual([waiting + "#1"]);
		const before = await fetch(settings, { headers });
		expect(await before.json()).toMatchObject({ models: { ready: false } });

		const settingsBody = { models: { main: { baseUrl: llm.url + "/v1", id: "fake-chat", apiKey: "fixture-key" } } };
		const saved = await fetch(settings, { method: "PATCH", headers, body: JSON.stringify(settingsBody) });
		expect(saved.status).toBe(200);
		expect(await saved.json()).toMatchObject({ models: { ready: true } });
		// The HTTP settings model now exists, but the front is deliberately still on
		// its placeholder. Even a flush in this exact gap must not claim the finding.
		running.followups.runner.flush();
		expect(new FollowupStore(file).pendingFindings().map((entry) => entry.key)).toEqual([waiting + "#1"]);
		expect(llm.requests).toEqual([]);
		allowSync.resolve();
		await waitFor(() => client.said().includes(automatic), "automatic finding after settings model was applied", 5_000);
		await waitFor(() => new FollowupStore(file).checkOf(waiting, 1)?.notification === undefined, "clean finding settlement", 5_000);
		const front = llm.requests.filter(isFront);
		expect(front).toHaveLength(1);
		expect(front[0]?.body.model).toBe("fake-chat");
		expect(lastMessageOf(front[0]!).text).toContain('followup="' + waiting + '"');
		expect(JSON.stringify(front[0]?.body.messages)).not.toContain('An earlier uncertain attempt');
		expect(new FollowupStore(file).pendingFindings()).toEqual([]);
		expect(new FollowupStore(file).checkOf(attempted, 1)?.notification).toBe("unconfirmed");
		running.followups.runner.flush();
		running.followups.runner.tick();
		await Bun.sleep(100);
		expect(client.said()).toEqual([automatic]);
		expect(llm.requests.filter(isFront)).toHaveLength(1);
	} finally {
		LiveModels.prototype.sync = originalSync;
		allowSync.resolve();
		client.close();
	}
});

// ---------- a finding stays on disk until the front session's answer to it is durable ----------

/** Waits on real elapsed time: the tests below move the daemon's clock. */
async function until(condition: () => boolean, what: string, ms = 10_000) {
	const deadline = performance.now() + ms;
	while (!condition()) {
		if (performance.now() >= deadline) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(10);
	}
}

/** Moves the daemon's clock past the wait after a failed attempt. */
const pastRetry = () => setSystemTime(new Date(Date.now() + FINDING_RETRY_MS + 1000));

const isAbout = (id: string) => (request: RecordedRequest) => isFront(request) && lastMessageOf(request).text.includes(`followup="${id}"`);
const wakesAbout = (id: string) => llm.requests.filter(isAbout(id)).length;
const verdictsFor = (prompt: string, verdict: "changed" | "done" = "done"): FakeReply => ({
	toolCalls: [...prompt.matchAll(/<item id="(f\d+)"/g)].map(([, id]) => ({
		name: "followup_verdict",
		args: { id, verdict, observation: `${id} ready`, note: `Watch ${id} is ready.`, evidence: [`fixture: ${id}`] },
	})),
});

test("a finding whose front turn fails is offered again a while later, up to the bound, and then shows as unconfirmed", async () => {
	llm.setResponder((request) => {
		if (isChecker(request)) return lastMessageOf(request).role === "user" ? verdictsFor(lastMessageOf(request).text) : { text: "done" };
		if (isAbout("f1")(request)) return { refuse: { status: 400, message: "fixture: the model request failed" } };
		return { text: "ok" };
	});
	const running = await start({ quietHours: "off" });
	const client = await connect(running.port, channelToken(dir));
	const onDisk = () => new FollowupStore(file).pendingFindings();
	try {
		addItem(running);
		expect(running.followups.runner.runNow("f1")).toEqual({ started: true });
		await running.followups.runner.idle();
		for (let attempt = 1; attempt <= FINDING_ATTEMPTS_MAX; attempt++) {
			await until(() => wakesAbout("f1") === attempt && !running.frontBusy && onDisk().every((finding) => !finding.offeredAt), `attempt ${attempt} to fail`);
			if (attempt === FINDING_ATTEMPTS_MAX) break;
			expect(onDisk()).toEqual([expect.objectContaining({ key: "f1#1", attempts: attempt, retryAt: expect.any(String) })]);
			expect(running.followups.store.checkOf("f1", 1)?.notification).toBeUndefined();
			// Not offered again at once: a model that fails now likely fails a moment later too.
			running.followups.runner.flush();
			await Bun.sleep(100);
			expect(wakesAbout("f1")).toBe(attempt);
			pastRetry();
			running.followups.runner.flush();
		}
		// Past the bound it is not offered again, and Activity and the API say no notification was confirmed.
		expect(onDisk()).toEqual([]);
		expect(new FollowupStore(file).checkOf("f1", 1)?.notification).toBe("unconfirmed");
		const detail = await fetch(`http://127.0.0.1:${running.port}/api/v1/followups/f1`, { headers: { authorization: `Bearer ${channelToken(dir)}` } });
		expect(await detail.json()).toMatchObject({ followup: { id: "f1", status: "done", history: [{ verdict: "done", notification: "unconfirmed" }] } });
		pastRetry();
		running.followups.runner.flush();
		await Bun.sleep(100);
		expect(wakesAbout("f1")).toBe(FINDING_ATTEMPTS_MAX);
		expect(client.said()).toEqual([]);
	} finally {
		setSystemTime();
		client.close();
	}
});

test("a finding whose message the outbox took before a crash is not offered again after the restart; one whose turn never ended is", async () => {
	// The data directory as a crash leaves it: both findings in flight, and the outbox holding the
	// front session's message about f1, written just before the store would have been updated.
	const store = new FollowupStore(file);
	for (const title of ["First watch", "Second watch"]) {
		const item = store.add(input({ title }), T0);
		store.record(item.id, { verdict: "done", observation: "Ready", note: `${title} is ready.`, reason: "due" }, minutes(1), 3, (effect) => ({
			id: effect.item.id, title, goal: item.goal, endWhen: item.endWhen, outcome: "done", checkedAt: minutes(1).toISOString(),
			observation: "Ready", note: `${title} is ready.`, evidence: ["fixture: Ready"],
		}));
		expect(store.offerFinding(`${item.id}#1`, minutes(2))?.attempts).toBe(1);
	}
	const first = "The first watch is ready.";
	const second = "The second watch is ready.";
	const outbox = new Outbox({ file: join(dir, "outbox.json"), deliver: async () => false });
	expect(outbox.submit({ text: first, urgent: false, key: "followup-f1#1", keyWindowMs: 60 * 60_000 })).toBe("queued");
	await outbox.flush();

	llm.setResponder((request) => {
		if (isAbout("f1")(request)) return { text: "A second message about the first watch." };
		if (isAbout("f2")(request)) return { text: second };
		return { text: "ok" };
	});
	const running = await start({ quietHours: "off" });
	const client = await connect(running.port, channelToken(dir));
	try {
		await until(() => client.said().includes(first) && client.said().includes(second), "both messages");
		await until(() => running.followups.store.pendingFindings().length === 0 && !running.frontBusy, "both findings to leave the store");
		expect(wakesAbout("f1")).toBe(0);
		expect(wakesAbout("f2")).toBe(1);
		expect([...client.said()].sort()).toEqual([first, second]);
		expect(running.followups.store.checkOf("f1", 1)?.notification).toBeUndefined();
		expect(running.followups.store.checkOf("f2", 1)?.notification).toBeUndefined();
		running.followups.runner.flush();
		await Bun.sleep(100);
		expect(wakesAbout("f1")).toBe(0);
		expect(client.said()).toHaveLength(2);
	} finally {
		client.close();
	}
});

test("a finding in flight whose watch is edited or withdrawn meanwhile is discarded; another one is offered again", async () => {
	const gates = new Map(["f1", "f2", "f3"].map((id) => [id, Promise.withResolvers<void>()]));
	let f2Answers = false;
	llm.setResponder((request) => {
		// A change keeps each watch active, so the person can still edit or end it.
		if (isChecker(request)) return lastMessageOf(request).role === "user" ? verdictsFor(lastMessageOf(request).text, "changed") : { text: "done" };
		for (const [id, gate] of gates) {
			if (!isAbout(id)(request)) continue;
			if (id === "f2" && f2Answers) return { text: "Watch f2 is ready." };
			return { refuse: { status: 400, message: "fixture: the model request failed" }, waitUntil: gate.promise };
		}
		return { text: "ok" };
	});
	const running = await start({ quietHours: "off" });
	const client = await connect(running.port, channelToken(dir));
	const headers = { authorization: `Bearer ${channelToken(dir)}` };
	const settledAfter = (id: string, wakes: number) => until(() => wakesAbout(id) === wakes && !running.frontBusy
		&& running.followups.store.pendingFindings().every((finding) => !finding.offeredAt), `the turn about ${id} to end`);
	const offer = async (id: string) => {
		expect(running.followups.runner.runNow(id)).toEqual({ started: true });
		await running.followups.runner.idle();
		await until(() => wakesAbout(id) === 1, `${id} to reach the front session`);
		expect(running.followups.store.pendingFindings()).toEqual([expect.objectContaining({ key: `${id}#1`, offeredAt: expect.any(String) })]);
	};
	try {
		for (let i = 0; i < 3; i++) addItem(running);
		// f1 is edited while the front session holds its finding.
		await offer("f1");
		running.followups.store.change("f1", { goal: "Watch the return flight instead." }, new Date());
		gates.get("f1")?.resolve();
		await settledAfter("f1", 1);
		// f3 is withdrawn through the API while the front session holds its finding.
		await offer("f3");
		const ended = await fetch(`http://127.0.0.1:${running.port}/api/v1/followups/f3/end`, { method: "POST", headers });
		expect(ended.status).toBe(200);
		gates.get("f3")?.resolve();
		await settledAfter("f3", 1);
		// f2's turn fails with nothing changed: it waits for another attempt.
		await offer("f2");
		gates.get("f2")?.resolve();
		await settledAfter("f2", 1);
		expect(running.followups.store.pendingFindings()).toEqual([expect.objectContaining({ key: "f2#1", attempts: 1, retryAt: expect.any(String) })]);

		f2Answers = true;
		pastRetry();
		running.followups.runner.flush();
		await until(() => client.said().includes("Watch f2 is ready."), "the second attempt about f2");
		await until(() => running.followups.store.pendingFindings().length === 0 && !running.frontBusy, "f2 to leave the store");
		pastRetry();
		running.followups.runner.flush();
		await Bun.sleep(100);
		expect([wakesAbout("f1"), wakesAbout("f2"), wakesAbout("f3")]).toEqual([1, 2, 1]);
		expect(client.said()).toEqual(["Watch f2 is ready."]);
		for (const id of ["f1", "f3"]) expect(running.followups.store.checkOf(id, 1)?.notification).toBeUndefined();
	} finally {
		for (const gate of gates.values()) gate.resolve();
		setSystemTime();
		client.close();
	}
});
