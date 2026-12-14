// Follow-ups say when they are being checked: `checking` on an item's view is true from the
// moment a check session for it really started until its verdict is recorded or the check ended
// without one, and each turn of it pushes `followups_changed`. Runtime state only: a refused check
// never shows it, and a restart clears it.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerMessage } from "../src/channel.ts";
import type { Config } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { CHECKER_SYSTEM_PROMPT } from "../src/followup-checker.ts";
import { type CheckRun, DEFAULT_FOLLOWUP_LIMITS, FollowupRunner, type FollowupLimits } from "../src/followup-runner.ts";
import { FollowupStore, followupsFile } from "../src/followups.ts";
import { type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(60_000);

let llm: FakeLlm;
let dir: string;
let daemon: Daemon | undefined;

beforeEach(() => {
	llm = startFakeLlm();
	dir = mkdtempSync(join(tmpdir(), "cutiepi-checking-"));
	daemon = undefined;
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dir, { recursive: true, force: true });
});

const running = () => daemon as Daemon;
const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
const isChecker = (request: RecordedRequest) => systemPromptOf(request).startsWith(CHECKER_SYSTEM_PROMPT);

async function start(limits: Partial<FollowupLimits> = {}, configLimits: Partial<Config["limits"]> = {}) {
	daemon = await startDaemon({ ...testConfig(dir, llm, configLimits), followups: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0, ...limits } });
	return daemon;
}

async function api(path: string, method = "GET") {
	const response = await fetch(`http://127.0.0.1:${running().port}/api/v1${path}`, { method, headers: { authorization: `Bearer ${channelToken(dir)}` } });
	return { status: response.status, body: (await response.json()) as Record<string, any> };
}

/** The checker waits `delayMs` before it hands in an unchanged verdict; the front session just answers. */
function script(delayMs = 400) {
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isChecker(request)) {
			if (last.role !== "user") return { text: "done" };
			const id = /<item id="(f\d+)"/.exec(last.text)?.[1] ?? "f1";
			return { ...call("followup_verdict", { id, verdict: "unchanged", observation: "Still 2380 yuan." }), delayMs };
		}
		return { text: "FRONT: ok" };
	});
}

function add(due = true) {
	return running().followups.store.add(
		{
			title: "Osaka fare",
			goal: "The fare of the 2 March flight Shanghai to Osaka.",
			check: "https://example.com/fares/sha-kix",
			endWhen: "Booked.",
			everyMinutes: 120,
			firstCheckAt: new Date(Date.now() + (due ? -1000 : 3_600_000)),
			createdBy: "test",
		},
		new Date(),
	);
}

/** f1's `checking` in each followups_changed event, in order. */
const checkingEvents = (received: ServerMessage[]) =>
	received.flatMap((message) => (message.type === "followups_changed" ? [message.followups.find((item) => item.id === "f1")?.checking] : []));

/** Runs a check started by `begin` and asserts what the API and the events show while it runs and after. */
async function showsChecking(begin: () => void, reason: "due" | "idle" | "now") {
	const client = await connect(running().port, channelToken(dir));
	const from = client.received.length;
	expect((await api("/followups/f1")).body.followup.checking).toBe(false);
	begin();
	await waitFor(() => running().followups.runner.isChecking("f1"), "the check to start");
	expect((await api("/followups/f1")).body.followup.checking).toBe(true);
	expect((await api("/followups")).body.followups[0].checking).toBe(true);
	// An item being checked refuses a second check with the code that says so.
	const again = await api("/followups/f1/check", "POST");
	expect(again.status).toBe(409);
	expect(again.body.code).toBe("checking");
	await running().followups.runner.idle();
	expect((await api("/followups/f1")).body.followup.checking).toBe(false);
	expect((await api("/followups/f1")).body.followup.history.at(-1).reason).toBe(reason);
	await waitFor(() => checkingEvents(client.received.slice(from)).at(-1) === false, "the event that the check ended");
	const events = checkingEvents(client.received.slice(from));
	// It turned true with an event of its own, and false with another, after the verdict was recorded (still true then).
	expect(events[0]).toBe(true);
	expect(events.at(-1)).toBe(false);
	expect(events.filter((value) => value === false)).toHaveLength(1);
	client.close();
}

test("a due check shows checking from the start of its session until its verdict is recorded", async () => {
	script();
	await start();
	add();
	await showsChecking(() => running().followups.runner.tick(), "due");
});

test("a check for an idle conversation shows checking too", async () => {
	script();
	await start({ idleMs: 1, recentMs: 0 });
	add(false);
	const client = await connect(running().port, channelToken(dir));
	await client.say("hello");
	client.close();
	await Bun.sleep(20);
	await showsChecking(() => running().followups.runner.tick(), "idle");
});

test("a check asked for now shows checking too", async () => {
	script();
	await start();
	add(false);
	await showsChecking(() => {
		void api("/followups/f1/check", "POST");
	}, "now");
});

test("the authenticated snooze pauses automatic checks, survives restart, and leaves Check now available", async () => {
	script();
	const limits = { idleMs: 1, recentMs: 0 };
	await start(limits);
	const due = add();
	const later = running().followups.store.change(add(false).id, { firstCheckAt: new Date(Date.now() + 2 * 3_600_000) }, new Date());
	const client = await connect(running().port, channelToken(dir));
	await client.say("hello");
	const from = client.received.length;

	const unauthenticated = await fetch(`http://127.0.0.1:${running().port}/api/v1/followups/${due.id}/snooze`, { method: "POST" });
	expect(unauthenticated.status).toBe(401);
	expect((await api(`/followups/${due.id}`)).body.followup.snoozedUntil).toBeUndefined();
	expect(await api("/followups/f999/snooze", "POST")).toMatchObject({ status: 404, body: { code: "unknown_followup" } });

	const first = await api(`/followups/${due.id}/snooze`, "POST");
	expect(first.status).toBe(200);
	const paused = first.body.followup;
	expect(Date.parse(paused.snoozedUntil) - Date.parse(paused.updatedAt)).toBe(3_600_000);
	expect(paused).toMatchObject({ goal: due.goal, check: due.check, endWhen: due.endWhen, everyMinutes: due.everyMinutes, nextDueAt: paused.snoozedUntil, history: [] });
	await waitFor(() => client.received.slice(from).some((event) => event.type === "followups_changed" && event.followups.some((item) => item.id === due.id && item.snoozedUntil === paused.snoozedUntil)), "the pause on the WebSocket");
	const second = await api(`/followups/${later.id}/snooze`, "POST");
	expect(second.body.followup.nextDueAt).toBe(later.nextDueAt);
	running().followups.runner.tick();
	await running().followups.runner.idle();
	expect(llm.requests.filter(isChecker)).toHaveLength(0);

	client.close();
	await running().stop();
	daemon = undefined;
	await start(limits);
	expect((await api(`/followups/${due.id}`)).body.followup.snoozedUntil).toBe(paused.snoozedUntil);
	expect((await api(`/followups/${later.id}`)).body.followup.nextDueAt).toBe(later.nextDueAt);

	expect((await api(`/followups/${due.id}/check`, "POST")).status).toBe(202);
	const during = await api(`/followups/${due.id}/snooze`, "POST");
	expect(during).toMatchObject({ status: 409, body: { code: "checking" } });
	await running().followups.runner.idle();
	expect((await api(`/followups/${due.id}`)).body.followup).toMatchObject({ snoozedUntil: paused.snoozedUntil, history: [{ reason: "now", verdict: "unchanged" }] });
	expect((await api(`/followups/${later.id}/end`, "POST")).body.followup.status).toBe("cancelled");
	expect(await api(`/followups/${later.id}/snooze`, "POST")).toMatchObject({ status: 409, body: { code: "not_active" } });
});

test("a check refused for lack of a place under the cap on live sessions never shows checking", async () => {
	script();
	await start({}, { maxLiveSessions: 0 });
	add();
	const client = await connect(running().port, channelToken(dir));
	const from = client.received.length;
	let seen = false;
	const stop = running().followups.runner.onCheckingChange(() => {
		seen = true;
	});
	running().followups.runner.tick();
	await running().followups.runner.idle();
	stop();
	expect(seen).toBe(false);
	expect((await api("/followups/f1")).body.followup.checking).toBe(false);
	expect(running().followups.store.get("f1")?.history).toHaveLength(0);
	await Bun.sleep(100);
	expect(checkingEvents(client.received.slice(from))).toEqual([]);
	client.close();
});

test("checking is not saved: after a restart in the middle of a check the item is not checking", async () => {
	script(60_000);
	await start();
	add();
	running().followups.runner.tick();
	await waitFor(() => running().followups.runner.isChecking("f1"), "the check to start");
	expect((await api("/followups/f1")).body.followup.checking).toBe(true);
	await running().stop();
	daemon = undefined;
	script();
	await start();
	expect((await api("/followups/f1")).body.followup.checking).toBe(false);
	expect(running().followups.runner.isChecking("f1")).toBe(false);
});

// ---------- the runner on its own ----------

test("the runner marks the items only once the session started, and clears them after recording, also when the check fails", async () => {
	const store = new FollowupStore(followupsFile(dir));
	store.add({ title: "a", goal: "g", check: "c", endWhen: "e", everyMinutes: 120, createdBy: "t", firstCheckAt: new Date(0) }, new Date(0));
	const seen: Array<{ checking: boolean; recorded: number }> = [];
	let outcome: CheckRun = { ended: "finished", verdicts: new Map([["f1", { verdict: "unchanged", observation: "same" }]]) };
	let startedFirst = true;
	const runner: FollowupRunner = new FollowupRunner({
		store,
		limits: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 },
		runCheck: async (_items, _label, started) => {
			expect(runner.isChecking("f1")).toBe(false);
			if (startedFirst) started();
			if (outcome.ended === "failed") throw new Error("boom");
			return outcome;
		},
		frontBusy: () => false,
		lastPersonAt: () => undefined,
		ready: () => true,
		tell: () => true,
	});
	runner.onCheckingChange(() => seen.push({ checking: runner.isChecking("f1"), recorded: store.get("f1")?.history.length ?? 0 }));

	runner.runNow("f1");
	await runner.idle();
	// True before anything was recorded, false once the verdict was.
	expect(seen).toEqual([
		{ checking: true, recorded: 0 },
		{ checking: false, recorded: 1 },
	]);

	seen.length = 0;
	outcome = { ended: "failed", verdicts: new Map() };
	runner.runNow("f1");
	await runner.idle();
	expect(seen.map((entry) => entry.checking)).toEqual([true, false]);

	seen.length = 0;
	startedFirst = false;
	outcome = { ended: "refused", detail: "live_sessions_full", verdicts: new Map() };
	runner.runNow("f1");
	await runner.idle();
	expect(seen).toEqual([]);
});
