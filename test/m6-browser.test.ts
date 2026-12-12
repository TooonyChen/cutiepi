// M6: background sessions get a real browser, the front session does not, and the
// user gets a link to watch it. The tests that start the browser need a Camoufox
// build and run only when CUTIEPI_TEST_BROWSER_EXECUTABLE points at one
// (CUTIEPI_TEST_VOXL adds the live view).

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_NOTE, BrowserLease, FRONT_BROWSER_NOTE, mcpConfig } from "../src/browser.ts";
import { parseClientMessage, parseUserLine } from "../src/channel.ts";
import { type Config, dataPaths, loadConfig } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { conversationOf, type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf, toolNamesOf } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(120_000);

const executable = process.env.CUTIEPI_TEST_BROWSER_EXECUTABLE;
const voxl = process.env.CUTIEPI_TEST_VOXL;
const withBrowser = executable && existsSync(executable) ? test : test.skip;

let llm: FakeLlm;
let dataDir: string;
let daemon: Daemon | undefined;
let logLines: string[];

beforeEach(() => {
	llm = startFakeLlm();
	dataDir = mkdtempSync(join(tmpdir(), "cutiepi-test-"));
	daemon = undefined;
	logLines = [];
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dataDir, { recursive: true, force: true });
});

async function start(overrides: Partial<Config> = {}) {
	daemon = await startDaemon({ ...testConfig(dataDir, llm), ...overrides }, (line) => logLines.push(line));
	const client = await connect(daemon.port, channelToken(dataDir));
	return { daemon, client };
}

const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
const call = (name: string, args: Record<string, unknown>): FakeReply => ({ toolCalls: [{ name, args }] });
/** The task a background session was given: its first user message. */
const systemAndFirstUser = (request: RecordedRequest) => conversationOf(request).find(([role]) => role === "user")?.[1] ?? "";
const freePort = () => {
	const server = Bun.serve({ port: 0, fetch: () => new Response("") });
	const port = server.port as number;
	void server.stop(true);
	return port;
};

// ---------- settings and wiring, no browser needed ----------

test("the browser is off unless asked for, and its settings are checked", () => {
	const env = { OPENAI_BASE_URL: "http://x.test/v1", OPENAI_API_KEY: "k", CUTIEPI_MODEL: "m" };
	expect(loadConfig(env).browser).toBeUndefined();

	// The live view listens on this machine only unless told otherwise: it controls a logged-in browser.
	expect(loadConfig({ ...env, CUTIEPI_BROWSER: "1" }).browser).toEqual({ os: "linux", display: 87, viewAddr: "127.0.0.1", viewPort: 6901, waitMs: 120_000, takeoverMaxMs: 900_000 });
	expect(
		loadConfig({
			...env,
			CUTIEPI_BROWSER: "1",
			CUTIEPI_BROWSER_OS: "windows",
			CUTIEPI_BROWSER_EXECUTABLE: "/opt/camoufox/camoufox-bin",
			CUTIEPI_VOXL: "/usr/local/bin/voxl",
			CUTIEPI_BROWSER_VIEW_ADDR: "0.0.0.0",
			CUTIEPI_BROWSER_VIEW_HOST: "box.tailnet.ts.net",
			CUTIEPI_BROWSER_DISPLAY: "91",
			CUTIEPI_BROWSER_WAIT_S: "30",
		}).browser,
	).toEqual({
		executable: "/opt/camoufox/camoufox-bin",
		os: "windows",
		display: 91,
		voxl: "/usr/local/bin/voxl",
		viewAddr: "0.0.0.0",
		viewPort: 6901,
		viewHost: "box.tailnet.ts.net",
		waitMs: 30_000,
		takeoverMaxMs: 900_000,
	});
	expect(() => loadConfig({ ...env, CUTIEPI_BROWSER: "1", CUTIEPI_BROWSER_OS: "amiga" })).toThrow("must be windows, macos or linux");
	expect(() => loadConfig({ ...env, CUTIEPI_BROWSER: "1", CUTIEPI_BROWSER_VIEW_HOST: "evil.test --read-only=false" })).toThrow("must be a host name");
});

test("the tool server gets Camoufox's own launch options, headed on our display, with one profile", () => {
	const launch = { executablePath: "/opt/camoufox/camoufox-bin", headless: true, env: { CAMOU_CONFIG_1: "{...}", DISPLAY: ":0" }, firefoxUserPrefs: { a: 1 } };
	expect(mcpConfig(launch, { display: 91, profileDir: "/data/browser/profile", outputDir: "/data/browser/output" })).toEqual({
		browser: {
			browserName: "firefox",
			userDataDir: "/data/browser/profile",
			launchOptions: {
				executablePath: "/opt/camoufox/camoufox-bin",
				headless: false,
				env: { CAMOU_CONFIG_1: "{...}", DISPLAY: ":91" },
				firefoxUserPrefs: { a: 1 },
			},
		},
		outputDir: "/data/browser/output",
		outputMode: "file",
	});
});

test("one task has the browser at a time, and the next in line gets it when that task ends", async () => {
	const lease = new BrowserLease();
	expect(await lease.acquire("t1", 50)).toBe(true);
	// The holder's later calls go straight through.
	expect(await lease.acquire("t1", 50)).toBe(true);
	expect(lease.holder()).toBe("t1");

	// A second task waits, and gives up after its waiting time.
	const started = Date.now();
	expect(await lease.acquire("t2", 80)).toBe(false);
	expect(Date.now() - started).toBeGreaterThanOrEqual(70);
	expect(lease.holder()).toBe("t1");

	// Two tasks wait. The first to ask is the first to get it.
	const second = lease.acquire("t2", 5_000);
	const third = lease.acquire("t3", 5_000);
	lease.release("t1");
	expect(await second).toBe(true);
	expect(lease.holder()).toBe("t2");

	// A task that ends while waiting is taken out of the line.
	lease.release("t3");
	expect(await third).toBe(false);
	lease.release("t2");
	expect(lease.holder()).toBeUndefined();
	// Releasing what is not held changes nothing.
	lease.release("t9");
	expect(await lease.acquire("t4", 50)).toBe(true);
});

test("while the user has the browser every task waits, and a forgotten takeover ends by itself", async () => {
	const lease = new BrowserLease();
	const changes: string[] = [];
	lease.onChange(() => changes.push(`${lease.userHasControl() ? "user" : (lease.holder() ?? "nobody")}`));
	expect(await lease.acquire("t1", 50)).toBe(true);

	expect(lease.takeOver(5_000)).toBe(true);
	expect(lease.takeOver(5_000)).toBe(false);
	expect(lease.userHasControl()).toBe(true);
	// The task that holds the browser waits too, and so does a newcomer, however short its patience.
	let holderWent = false;
	let newcomer: boolean | undefined;
	const holderCall = lease.acquire("t1", 50).then(() => { holderWent = true; });
	const newcomerCall = lease.acquire("t2", 50).then((granted) => { newcomer = granted; });
	await Bun.sleep(150);
	expect(holderWent).toBe(false);
	expect(newcomer).toBeUndefined();

	expect(lease.handBack()).toBe(true);
	expect(lease.handBack()).toBe(false);
	await holderCall;
	await newcomerCall;
	expect(holderWent).toBe(true);
	// The newcomer's own wait for the other task started only once the user was done.
	expect(newcomer).toBe(false);

	// Nobody handed it back: it goes back by itself and the owner is told.
	let expired = 0;
	lease.takeOver(60, () => expired++);
	await Bun.sleep(150);
	expect(lease.userHasControl()).toBe(false);
	expect(expired).toBe(1);
	expect(changes).toEqual(["t1", "user", "t1", "user", "t1"]);
});

test("/browser, /takeover and /handback are commands, not messages for the model", () => {
	expect(parseUserLine("/browser")).toEqual({ type: "browser_view" });
	expect(parseUserLine("/takeover")).toEqual({ type: "browser_takeover" });
	expect(parseUserLine("/handback")).toEqual({ type: "browser_handback" });
	expect(parseClientMessage('{"type":"browser_view"}')).toEqual({ type: "browser_view" });
	expect(parseClientMessage('{"type":"browser_takeover"}')).toEqual({ type: "browser_takeover" });
	expect(parseClientMessage('{"type":"browser_handback"}')).toEqual({ type: "browser_handback" });
});

test("without the browser nothing about it reaches a model, and /browser says how to turn it on", async () => {
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (!isFront(request)) return call("report", { summary: "Done." });
		if (last.role === "tool") return { text: "Started." };
		if (last.text.includes("<peer_message")) return { text: "Finished." };
		return call("delegate", { brief: "Do it." });
	});
	const { daemon: running, client } = await start();
	expect(running.browser).toBeUndefined();

	await client.say("Do it.");
	await waitFor(() => client.said().includes("Finished."), "the task to finish");
	for (const request of llm.requests) {
		expect(systemPromptOf(request)).not.toContain("mcp__browser__");
		expect(systemPromptOf(request)).not.toContain("# The browser");
		expect(toolNamesOf(request).some((name) => name.startsWith("mcp__"))).toBe(false);
	}

	const from = client.send({ type: "browser_view" });
	expect((await client.next("notice", from)).text).toBe("The browser is not turned on. Set CUTIEPI_BROWSER=1.");
	const taken = client.send({ type: "browser_takeover" });
	expect((await client.next("notice", taken)).text).toBe("The browser is not turned on. Set CUTIEPI_BROWSER=1.");
});

// ---------- with a real Camoufox ----------

withBrowser("after a takeover the task's browser calls wait until the user hands the browser back", async () => {
	const visits: number[] = [];
	const site = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: () => {
			visits.push(Date.now());
			return new Response("<!doctype html><title>Members</title><p>Welcome back.</p>", { headers: { "content-type": "text/html" } });
		},
	});
	const url = `http://127.0.0.1:${site.port}/`;
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isFront(request)) {
			if (last.role === "tool") return { text: "Started." };
			if (last.text.includes("<peer_message")) return { text: "Finished." };
			return call("delegate", { brief: `Open ${url}.` });
		}
		if (last.role === "user") return call("mcp__browser__browser_navigate", { url });
		return call("report", { summary: `Saw: ${last.text.match(/Page Title: .*/)?.[0] ?? "nothing"}` });
	});
	const { daemon: running, client } = await start({
		browser: { executable: executable as string, display: 91, viewAddr: "127.0.0.1", viewPort: freePort(), waitMs: 60_000, takeoverMaxMs: 600_000 },
	});
	const api = async (path: string, method = "GET") => {
		const response = await fetch(`http://127.0.0.1:${running.port}/api/v1${path}`, { method, headers: { authorization: `Bearer ${channelToken(dataDir)}` } });
		return (await response.json()) as Record<string, any>;
	};
	try {
		// The user takes the browser first, as they would to log in.
		expect((await api("/browser/takeover", "POST")).browser).toMatchObject({ enabled: true, control: "user" });
		expect((await api("/status")).browser.control).toBe("user");

		await client.say("Open the members page.");
		await waitFor(() => llm.requests.some((request) => !isFront(request)), "the background session to start");
		await Bun.sleep(1500);
		// The task wanted the browser and is being held back.
		expect(visits).toHaveLength(0);
		expect(running.ledger.get("t1")?.status).toBe("running");

		const handedBackAt = Date.now();
		expect((await api("/browser/handback", "POST")).browser.control).not.toBe("user");
		await waitFor(() => running.ledger.get("t1")?.status === "done", "the task to finish", 90_000);
		expect(visits[0]).toBeGreaterThanOrEqual(handedBackAt);
		expect(running.ledger.get("t1")?.summary).toBe("Saw: Page Title: Members");

		// Every open client was told who had the browser, as it changed.
		const pushed = client.received.filter((m) => m.type === "browser").map((m: any) => `${m.control}${m.task ? ` ${m.task}` : ""}`);
		expect(pushed).toEqual(["user", "nobody", "assistant t1", "nobody"]);
		expect((await api("/browser")).control).toBe("nobody");

		// The same from the chat, for Telegram and the command line client.
		const taken = client.send({ type: "browser_takeover" });
		expect((await client.next("notice", taken)).text).toBe("The browser is yours. Tasks wait until you send /handback.");
		const again = client.send({ type: "browser_takeover" });
		expect((await client.next("notice", again)).text).toBe("You already have the browser.");
		const back = client.send({ type: "browser_handback" });
		expect((await client.next("notice", back)).text).toBe("The browser is back with the assistant.");
	} finally {
		void site.stop(true);
	}
});

withBrowser("two tasks that want the browser at once each read their own page", async () => {
	const site = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: (request) =>
			new Response(`<!doctype html><title>Page ${new URL(request.url).pathname.slice(1)}</title><p>Content.</p>`, { headers: { "content-type": "text/html" } }),
	});
	const base = `http://127.0.0.1:${site.port}`;
	const steps = new Map<string, number>();
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isFront(request)) {
			if (last.role === "tool") return { text: "Started." };
			if (last.text.includes("<peer_message")) return { text: "Noted." };
			return { toolCalls: [{ name: "delegate", args: { brief: `Open ${base}/one` } }, { name: "delegate", args: { brief: `Open ${base}/two` } }] };
		}
		// Each background session opens its page, waits a moment, then looks at the page again.
		const brief = systemAndFirstUser(request);
		const url = brief.includes("/one") ? `${base}/one` : `${base}/two`;
		const step = (steps.get(url) ?? 0) + 1;
		steps.set(url, step);
		if (step === 1) return call("mcp__browser__browser_navigate", { url });
		if (step === 2) return { ...call("mcp__browser__browser_snapshot", {}), delayMs: 700 };
		return call("report", { summary: `Looked again and saw: ${last.text.match(/Page Title: .*/)?.[0] ?? last.text.slice(0, 200)}` });
	});

	const { daemon: running, client } = await start({
		browser: { executable: executable as string, display: 92, viewAddr: "127.0.0.1", viewPort: freePort(), waitMs: 60_000, takeoverMaxMs: 600_000 },
	});
	try {
		await client.say("Open both pages.");
		await waitFor(() => running.ledger.list().length === 2 && running.ledger.list().every((task) => task.status === "done"), "both tasks to finish", 90_000);
		const summaries = running.ledger
			.list()
			.map((task) => `${task.brief.includes("/one") ? "one" : "two"}: ${task.summary}`)
			.sort();
		// Without the lease, the second navigation replaces the page the first task is reading.
		expect(summaries).toEqual(["one: Looked again and saw: Page Title: Page one", "two: Looked again and saw: Page Title: Page two"]);
	} finally {
		void site.stop(true);
	}
});

withBrowser("what the browser was given on one run is still there after the daemon restarts", async () => {
	// A site that hands out a cookie on the first visit and records what later visits bring.
	const cookies: string[] = [];
	const site = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch(request) {
			if (new URL(request.url).pathname !== "/") return new Response("", { status: 404 });
			cookies.push(request.headers.get("cookie") ?? "");
			return new Response("<!doctype html><title>Members</title><p>Welcome.</p>", {
				headers: { "content-type": "text/html", "set-cookie": "session=logged-in-as-the-user; Max-Age=86400; Path=/" },
			});
		},
	});
	const url = `http://127.0.0.1:${site.port}/`;
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isFront(request)) {
			if (last.role === "tool") return { text: "Started." };
			if (last.text.includes("<peer_message")) return { text: "Finished." };
			return call("delegate", { brief: `Open ${url}.` });
		}
		if (last.role === "user") return call("mcp__browser__browser_navigate", { url });
		return call("report", { summary: "Opened." });
	});
	const browser = { executable: executable as string, display: 94, viewAddr: "127.0.0.1", viewPort: freePort(), waitMs: 60_000, takeoverMaxMs: 600_000 };

	try {
		const first = await start({ browser });
		await first.client.say("Open the members page.");
		await waitFor(() => first.daemon.ledger.get("t1")?.status === "done", "the first visit", 90_000);
		first.client.close();
		await first.daemon.stop();

		const second = await start({ browser });
		await second.client.say("Open the members page again.");
		await waitFor(() => second.daemon.ledger.get("t2")?.status === "done", "the second visit", 90_000);

		expect(cookies[0]).toBe("");
		expect(cookies[cookies.length - 1]).toContain("session=logged-in-as-the-user");
	} finally {
		void site.stop(true);
	}
});

withBrowser("a background session opens a page in Camoufox and reports what is on it", async () => {
	// A page on this machine, which also records who asked for it.
	const agents: string[] = [];
	const site = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch(request) {
			agents.push(request.headers.get("user-agent") ?? "");
			return new Response("<!doctype html><title>Probe page</title><h1>Opening hours</h1><p>Open from nine to five.</p><button>Book a table</button>", {
				headers: { "content-type": "text/html" },
			});
		},
	});
	const url = `http://127.0.0.1:${site.port}/`;
	let navigateResult = "";
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (isFront(request)) {
			if (last.role === "tool") return { text: "Started." };
			if (last.text.includes("<peer_message")) return { text: "Finished." };
			return call("delegate", { brief: `Open ${url} and report the opening hours.` });
		}
		if (last.role === "user") return call("mcp__browser__browser_navigate", { url });
		navigateResult = last.text;
		return call("report", { summary: `The page says: ${last.text.slice(0, 600)}` });
	});

	const viewPort = freePort();
	const { daemon: running, client } = await start({
		browser: { executable: executable as string, display: 93, viewAddr: "127.0.0.1", viewPort, waitMs: 60_000, takeoverMaxMs: 600_000, ...(voxl ? { voxl } : {}) },
	});
	try {
		await client.say("What are the opening hours?");
		await waitFor(() => running.ledger.get("t1")?.status === "done", "the task to finish", 90_000);

		// The tool ran in the real browser: the page was fetched by a Firefox, and its title came back.
		expect(navigateResult).toContain("Probe page");
		expect(running.ledger.get("t1")?.summary).toContain("Probe page");
		expect(agents.some((agent) => agent.includes("Firefox/"))).toBe(true);
		expect(agents.some((agent) => /HeadlessChrome|Playwright/i.test(agent))).toBe(false);

		// Only the background session has the tools. Each side is told what it needs to know.
		const worker = llm.requests.find((request) => !isFront(request)) as RecordedRequest;
		const front = llm.requests.find(isFront) as RecordedRequest;
		expect(toolNamesOf(worker)).toContain("mcp__browser__browser_navigate");
		expect(toolNamesOf(worker)).toContain("mcp__browser__browser_click");
		expect(systemPromptOf(worker)).toContain(BROWSER_NOTE);
		expect(toolNamesOf(front).some((name) => name.startsWith("mcp__"))).toBe(false);
		expect(systemPromptOf(front)).toContain(FRONT_BROWSER_NOTE);

		// The profile is on disk, which is what keeps a login.
		expect(readdirSync(join(dataPaths(dataDir).browserDir, "profile")).length).toBeGreaterThan(0);

		const from = client.send({ type: "browser_view" });
		const notice = (await client.next("notice", from)).text;
		if (voxl) {
			// The link signs the user in, and the view shows the display.
			const link = notice.match(/http:\/\/localhost:\d+\/\?token=([0-9a-f]{48})/);
			expect(link).not.toBeNull();
			const shot = await fetch(`http://127.0.0.1:${viewPort}/screenshot`, { headers: { authorization: `Bearer ${link?.[1]}` } });
			expect(shot.status).toBe(200);
			expect(shot.headers.get("content-type")).toContain("image/png");
			expect((await fetch(`http://127.0.0.1:${viewPort}/screenshot`)).status).toBe(401);
		} else {
			expect(notice).toBe("The browser is on, but there is no live view: voxl is not installed.");
		}
	} finally {
		void site.stop(true);
	}

	// Stopping the daemon takes the display, the tool server and the view down with it.
	await running.stop();
	daemon = undefined;
	expect(existsSync("/tmp/.X11-unix/X93")).toBe(false);
	if (voxl) await expect(fetch(`http://127.0.0.1:${viewPort}/healthz`)).rejects.toThrow();
});
