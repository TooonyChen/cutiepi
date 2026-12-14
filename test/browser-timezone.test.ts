// Actual browser chat HTTP/WS entry points, local synthetic provider, source e95cf87.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startDaemon } from "../src/daemon.ts";
import { DEFAULT_FOLLOWUP_LIMITS } from "../src/followup-runner.ts";
import { type FakeReply, lastMessageOf, startFakeLlm } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

afterEach(() => setSystemTime());

const invoke = (name: string, args: Record<string, unknown> = {}): FakeReply => ({ toolCalls: [{ name, args }] });
const first = new Date("2027-04-03T13:00:00.000Z");
const afterFallback = new Date("2027-04-03T14:01:00.000Z");

test("actual chat clocks use the initiating browser, pin new cron, and preserve stored or explicit zones", async () => {
	setSystemTime(first);
	const directory = mkdtempSync(join(tmpdir(), "cutiepi-browser-clock-"));
	const llm = startFakeLlm();
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	try {
		llm.setResponder((request) => {
			const last = lastMessageOf(request);
			if (last.role === "tool") return { text: last.text };
			const schedule = /^\s*sched (\S+)(?: (\S+))?\s*$/.exec(last.text);
			if (!schedule) {
				if (last.text === "Explicit London clock") return invoke("triggers", { timezone: "Europe/London" });
				return invoke("triggers");
			}
			return invoke("trigger_set", {
				name: schedule[1], cron: "0 9 * * *", brief: "Synthetic reminder; do not contact anyone.",
				...(schedule[2] === "daemon" ? { timezone: null } : schedule[2] ? { timezone: schedule[2] } : {}),
			});
		});
		daemon = await startDaemon({ ...testConfig(directory, llm), followups: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 0 } });
		const running = daemon;
		const token = channelToken(directory);
		const base = "http://127.0.0.1:" + running.port + "/api/v1";
		const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
		const nzClient = await connect(running.port, token);
		const secondClient = await connect(running.port, token);
		try {
			const waitIdle = () => waitFor(() => !running.frontBusy, "front settlement");
			const askSocket = async (text: string, timezone?: string) => {
				const from = nzClient.send({ type: "user_message", text, ...(timezone ? { timezone } : {}) });
				const reply = await nzClient.next("assistant_message", from);
				await waitIdle();
				return reply.text;
			};
			const askHttp = async (text: string, timezone?: string) => {
				const from = secondClient.received.length;
				const response = await fetch(base + "/messages", {
					method: "POST", headers, body: JSON.stringify({ text, timezone, now: "1900-01-01T00:00:00Z" }),
				});
				expect(response.status).toBe(202);
				const receipt = (await response.json()) as { message: Record<string, unknown> };
				expect(receipt.message.text).toBe(text);
				expect(receipt.message.timezone).toBeUndefined();
				const reply = await secondClient.next("assistant_message", from);
				await waitIdle();
				return reply.text;
			};
			expect(await askSocket("What time is it?", "Pacific/Auckland")).toContain("2027-04-04T02:00 (Sunday, Pacific/Auckland, GMT+13)");
			expect(await askHttp("What time is it?", "America/New_York")).toContain("2027-04-03T09:00 (Saturday, America/New_York, GMT-4)");
			expect(await askHttp("What time is it?", "+13:00")).toContain("[daemon clock]");
			expect(await askSocket("What time is it?")).toContain("[daemon clock]");
			expect(await askSocket("Explicit London clock", "Pacific/Auckland")).toContain("2027-04-03T14:00 (Saturday, Europe/London, GMT+1)");

			for (const [name, timezone] of [["previous-local", undefined], ["previous-named", "America/New_York"]] as const) {
				const response = await fetch(base + "/triggers/" + name, {
					method: "PUT", headers, body: JSON.stringify({ kind: "cron", schedule: "0 8 * * *", brief: "fixture", timezone }),
				});
				expect(response.ok).toBe(true);
			}
			await askSocket("sched fresh", "Pacific/Auckland");
			await askSocket("sched previous-local", "Pacific/Auckland");
			await askSocket("sched previous-named", "Pacific/Auckland");
			await askHttp("sched forced-utc UTC", "America/New_York");
			await askHttp("sched forced-local daemon", "America/New_York");
			const zones = Object.fromEntries(running.triggers.list().map((trigger) => [trigger.name, trigger.timezone]));
			expect(zones).toEqual({ fresh: "Pacific/Auckland", "previous-local": undefined, "previous-named": "America/New_York", "forced-utc": "UTC", "forced-local": undefined });

			// Reuse the exact actual running cron over the NZ daylight-saving boundary.
			setSystemTime(new Date("2027-04-02T19:00:00.000Z"));
			expect(running.triggers.nextRunAt("fresh")).toBe("2027-04-02T20:00:00.000Z");
			setSystemTime(afterFallback);
			expect(running.triggers.nextRunAt("fresh")).toBe("2027-04-03T21:00:00.000Z");
			expect(await askSocket("What time is it?", "Pacific/Auckland")).toContain("2027-04-04T02:01 (Sunday, Pacific/Auckland, GMT+12)");
		} finally {
			nzClient.close();
			secondClient.close();
		}
	} finally {
		await daemon?.stop();
		await llm.stop();
		rmSync(directory, { recursive: true, force: true });
	}
}, 20_000);

test("a second device steered into an active turn does not borrow the initiating device clock", async () => {
	const directory = mkdtempSync(join(tmpdir(), "cutiepi-steer-clock-"));
	const llm = startFakeLlm();
	const gate = Promise.withResolvers<void>();
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	try {
		llm.setResponder((request) => {
			const last = lastMessageOf(request);
			if (last.text === "hold this first device") return { text: "[silent]", waitUntil: gate.promise };
			if (last.role === "tool") return { text: last.text };
			return invoke("triggers");
		});
		daemon = await startDaemon(testConfig(directory, llm));
		const token = channelToken(directory);
		const a = await connect(daemon.port, token);
		const b = await connect(daemon.port, token);
		try {
			a.send({ type: "user_message", text: "hold this first device", timezone: "Pacific/Auckland" });
			await waitFor(() => llm.requests.some((request) => lastMessageOf(request).text === "hold this first device"), "first browser enters model");
			const from = b.send({ type: "user_message", text: "what time is it, second device?", timezone: "America/New_York" });
			expect((await b.next("user_message", from)).text).toBe("what time is it, second device?");
			gate.resolve();
			const answer = await b.next("assistant_message", from);
			expect(answer.text).toContain("[daemon clock]");
			expect(answer.text).not.toContain("Pacific/Auckland");
			expect(answer.text).not.toContain("America/New_York");
		} finally {
			a.close();
			b.close();
		}
	} finally {
		gate.resolve();
		await daemon?.stop();
		await llm.stop();
		rmSync(directory, { recursive: true, force: true });
	}
}, 20_000);
