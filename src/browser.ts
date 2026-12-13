// The browser that background sessions use. Three processes, all owned by the daemon:
// a virtual display (Xvfb), a Playwright MCP server that launches Camoufox on it with
// one persistent profile, and voxl, which streams the display to a browser tab so the
// user can watch and take over. No Pi imports here.

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { launchOptions } from "camoufox";
import { McpClient, McpToolError } from "./mcp-client.ts";

export interface BrowserConfig {
	/** The Camoufox binary. Without it the build installed by `bunx camoufox fetch` is used. */
	executable?: string;
	/** The operating system the browser claims to run on. Camoufox picks one when unset. */
	os?: "windows" | "macos" | "linux";
	/** Number of the X display the browser runs on. */
	display: number;
	/** The voxl binary. Without it, `voxl` on the PATH. Without either there is no live view. */
	voxl?: string;
	/** Where the live view listens. */
	viewAddr: string;
	viewPort: number;
	/** The name the user's device reaches this machine by, when that is not localhost. */
	viewHost?: string;
	/** How long a task waits for the browser while another task is using it. */
	waitMs: number;
	/** A takeover by the user ends by itself after this long, so that a forgotten one does not hold a task up for good. */
	takeoverMaxMs: number;
}

export interface BrowserPaths {
	/** Profile, tool output, view token and the generated MCP config. */
	dir: string;
	logFile: string;
}

export interface Browser {
	/** Where sessions connect to get the browser tools. */
	readonly mcpUrl: string;
	/** The link the user opens to watch and operate the browser. Undefined without voxl. */
	viewLink(): string | undefined;
	/** Opens a page in a tab of its own, returns what it shows as text, and closes the tab. The caller holds the lease. */
	readPage(url: string, signal?: AbortSignal): Promise<PageText>;
	stop(): Promise<void>;
}

export class BrowserError extends Error {}

/** A page as the browser shows it: where it ended up after redirects, its title and its visible text. */
export interface PageText {
	url: string;
	title: string;
	text: string;
}

/** The lease holder name of the front session, which borrows the browser for one page at a time. */
export const FRONT_BROWSER_HOLDER = "front";

/**
 * Runs in the page. A page that builds itself with scripts is given a few seconds: its
 * text is taken once it has stopped growing. It must return well within the tool server's
 * limit for one action (5 seconds; measured: a function that runs longer gets an empty
 * answer). Only the beginning is returned, since the caller cuts it anyway.
 */
const READ_PAGE_FUNCTION = `async () => {
	let last = -1;
	for (let i = 0; i < 7; i++) {
		const size = document.body ? document.body.innerText.length : 0;
		if (size === last && (size > 200 || i >= 3)) break;
		last = size;
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	return { url: location.href, title: document.title, text: (document.body ? document.body.innerText : "").slice(0, 200000) };
}`;

/** What a browser_evaluate result holds between its "### Result" heading and the next one. */
export function parseEvaluateResult(result: string): unknown {
	const body = result.match(/### Result\n([\s\S]*?)(?:\n### |$)/)?.[1];
	if (body === undefined) throw new BrowserError("the browser returned no result");
	let value: unknown = JSON.parse(body);
	// A function that returns a string comes back as a JSON string of it.
	if (typeof value === "string") {
		try {
			value = JSON.parse(value);
		} catch {
			// It was a plain string.
		}
	}
	return value;
}

/** The first line of a tool error that says something, without its heading, colour codes and call log. */
function toolErrorLine(message: string): string {
	const lines = message
		.replace(/\u001b\[[0-9;]*m/g, "")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("###"));
	return (lines[0] ?? "unknown error").replace(/^Error:\s*/, "").slice(0, 300);
}

/**
 * How the front session reads a page in the browser: it borrows the browser for that one
 * page and gives it back at once. It never waits long, because a task that holds the
 * browser keeps it until the task ends, and it never waits for the user.
 */
export function frontPageReader(lease: BrowserLease, readPage: (url: string, signal?: AbortSignal) => Promise<PageText>, waitMs: number) {
	return async (url: string, signal?: AbortSignal): Promise<PageText> => {
		if (lease.userHasControl()) throw new BrowserError("The user is operating the browser right now. Try again when they have handed it back.");
		if (!(await lease.acquire(FRONT_BROWSER_HOLDER, waitMs))) {
			throw new BrowserError(`The browser is in use by task ${lease.holder() ?? "another task"}. Try again when it has finished, or delegate.`);
		}
		try {
			return await readPage(url, signal);
		} finally {
			lease.release(FRONT_BROWSER_HOLDER);
		}
	};
}

type CallTool = (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;

/**
 * Reads one page through the browser tool server: a new tab, the page, its text, and the
 * tab closed again, so the tab that was current before is current after. Every client of
 * the tool server shares the current tab, so the caller must hold the browser lease.
 */
export async function readPageWith(call: CallTool, url: string, signal?: AbortSignal): Promise<PageText> {
	await call("browser_tabs", { action: "new" }, signal);
	try {
		try {
			await call("browser_navigate", { url }, signal);
		} catch (error) {
			if (!(error instanceof McpToolError)) throw error;
			throw new BrowserError(`The browser could not open the page: ${toolErrorLine(error.message)}`);
		}
		const value = parseEvaluateResult(await call("browser_evaluate", { function: READ_PAGE_FUNCTION }, signal)) as Partial<PageText> | null;
		return { url: String(value?.url ?? url), title: String(value?.title ?? ""), text: String(value?.text ?? "") };
	} finally {
		// Without the signal: the tab is closed also when the read was given up.
		await call("browser_tabs", { action: "close" }).catch(() => {});
	}
}

/** Added to the instructions of a background session that has the browser tools. */
export const BROWSER_NOTE = `You have a real web browser: the tools whose names start with mcp__browser__. Use it for pages that need JavaScript or a login, or that refuse a plain HTTP request. It keeps its cookies and logins from one task to the next.
- A page snapshot is saved to a file. Read or search the file that the tool result names, and use the element references from it to click and type.
- The user can watch this browser and operate it with their own mouse and keyboard. When a page needs them (a login, a captcha, a confirmation on their phone), call ask, say exactly what they should do in the browser, and carry on when they answer. Never ask for a password or a code in the question itself: they type it into the page.
- One task uses the browser at a time. When another task has it, your first browser call waits until it is free.
- Close the tabs you opened when you are done.`;

/** Added to the front session's instructions when the browser is on. */
export const FRONT_BROWSER_NOTE = `# The browser

Background sessions can use a real web browser that keeps the user's logins. Your web_fetch can read one page in that browser too: it does so by itself when a plain request gets nothing, and at once with browser set to true. Use that to read a single page, such as a post on X. Delegate anything that needs the page operated: a login, something to click or fill in, or many pages.

The browser is shared. When a background session or the user is using it, web_fetch says so: tell the user, try again later, or delegate.

The user can watch that browser and operate it themselves in a live view. When a background session asks for something only the user can do there (log in, solve a captcha), this is theirs to do: tell them what is needed and that the command /browser gives them the link to the live view. When they say it is done, call reply. Never ask the user to send you a password.`;

/**
 * Who may use the browser right now. Every client of the tool server works in the same
 * tab, so two tasks at once would each read the page the other one opened. A task gets
 * the browser on its first browser call and keeps it until the task ends.
 */
export class BrowserLease {
	private current: string | undefined;
	private readonly waiting: Array<{ taskId: string; grant: (granted: boolean) => void }> = [];
	private hold: { released: Promise<void>; release: () => void; timer: ReturnType<typeof setTimeout> } | undefined;
	private readonly listeners = new Set<() => void>();

	holder(): string | undefined {
		return this.current;
	}

	/** True while the user has taken the browser over and has not handed it back. */
	userHasControl(): boolean {
		return this.hold !== undefined;
	}

	/** Calls `listener` whenever the holder or the user's control changes. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private changed(): void {
		for (const listener of this.listeners) listener();
	}

	/**
	 * The user operates the browser themselves, to log in for example. Until they hand it
	 * back, every browser call of every task waits. `maxMs` ends a takeover that was
	 * forgotten, so a task is not held up for good. Returns false when they already had it.
	 */
	takeOver(maxMs: number, onExpire?: () => void): boolean {
		if (this.hold) return false;
		let release = () => {};
		const released = new Promise<void>((resolve) => {
			release = resolve;
		});
		const timer = setTimeout(() => {
			if (this.handBack()) onExpire?.();
		}, maxMs);
		this.hold = { released, release, timer };
		this.changed();
		return true;
	}

	/** Returns false when the user did not have the browser. */
	handBack(): boolean {
		const hold = this.hold;
		if (!hold) return false;
		clearTimeout(hold.timer);
		this.hold = undefined;
		hold.release();
		this.changed();
		return true;
	}

	/** Resolves true once `taskId` has the browser, false when it did not get it within `waitMs`. */
	async acquire(taskId: string, waitMs: number): Promise<boolean> {
		// The user comes first, and their time at the browser does not count against the wait.
		while (this.hold) await this.hold.released;
		if (this.current === undefined || this.current === taskId) {
			if (this.current !== taskId) {
				this.current = taskId;
				this.changed();
			}
			return true;
		}
		return new Promise((resolve) => {
			const entry = {
				taskId,
				grant: (granted: boolean) => {
					clearTimeout(timer);
					resolve(granted);
				},
			};
			const timer = setTimeout(() => {
				const index = this.waiting.indexOf(entry);
				if (index >= 0) this.waiting.splice(index, 1);
				resolve(false);
			}, waitMs);
			this.waiting.push(entry);
		});
	}

	/** Called when a task ends. The browser goes to whoever has waited longest. */
	release(taskId: string): void {
		for (let index = this.waiting.length - 1; index >= 0; index--) {
			const entry = this.waiting[index];
			if (entry?.taskId === taskId) {
				this.waiting.splice(index, 1);
				entry.grant(false);
			}
		}
		if (this.current !== taskId) return;
		const next = this.waiting.shift();
		this.current = next?.taskId;
		next?.grant(true);
		this.changed();
	}
}

/** The Playwright MCP configuration: Camoufox's launch options, headed on our display, one profile. */
export function mcpConfig(launch: Record<string, unknown>, options: { display: number; profileDir: string; outputDir: string }): Record<string, unknown> {
	const env = (launch.env ?? {}) as Record<string, string>;
	return {
		browser: {
			browserName: "firefox",
			userDataDir: options.profileDir,
			launchOptions: { ...launch, headless: false, env: { ...env, DISPLAY: `:${options.display}` } },
		},
		outputDir: options.outputDir,
		// Snapshots go to files, so a tool result stays small and the session reads what it needs.
		outputMode: "file",
	};
}

function freePort(): number {
	const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
	const port = server.port;
	void server.stop(true);
	if (port === undefined) throw new BrowserError("could not find a free port");
	return port;
}

async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		try {
			if (await check()) return;
		} catch {
			// Not up yet.
		}
		if (Date.now() > deadline) throw new BrowserError(`${what} did not come up within ${Math.round(timeoutMs / 1000)} seconds`);
		await Bun.sleep(100);
	}
}

/** The token that signs the user in to the live view. Kept so the link survives a restart. */
function viewToken(file: string): string {
	if (existsSync(file)) return readFileSync(file, "utf8").trim();
	const token = randomBytes(24).toString("hex");
	writeFileSync(file, `${token}\n`, { mode: 0o600 });
	chmodSync(file, 0o600);
	return token;
}

/** Where the user's device reaches the live view. */
export function liveViewOrigin(config: Pick<BrowserConfig, "viewAddr" | "viewHost" | "viewPort">): string {
	const host = config.viewHost ?? (config.viewAddr === "127.0.0.1" || config.viewAddr === "0.0.0.0" ? "localhost" : config.viewAddr);
	return `http://${host}:${config.viewPort}`;
}

export async function startBrowser(config: BrowserConfig, paths: BrowserPaths, log: (line: string) => void): Promise<Browser> {
	const profileDir = join(paths.dir, "profile");
	const outputDir = join(paths.dir, "output");
	mkdirSync(profileDir, { recursive: true });
	mkdirSync(outputDir, { recursive: true });
	mkdirSync(dirname(paths.logFile), { recursive: true });
	const logFd = openSync(paths.logFile, "a");

	const children: Array<{ name: string; process: Bun.Subprocess }> = [];
	let stopping = false;
	const run = (name: string, cmd: string[], env: Record<string, string | undefined> = {}) => {
		const child = Bun.spawn({ cmd, env: { ...process.env, ...env }, stdin: "ignore", stdout: logFd, stderr: logFd });
		children.push({ name, process: child });
		void child.exited.then((code) => {
			if (!stopping) log(`browser: ${name} stopped unexpectedly (exit ${code}). See ${paths.logFile}. The browser is unavailable until the daemon restarts.`);
		});
		return child;
	};
	const stop = async () => {
		stopping = true;
		for (const { process: child } of [...children].reverse()) {
			child.kill();
			await Promise.race([child.exited, Bun.sleep(3000)]);
			if (child.exitCode === null && child.signalCode === null) child.kill(9);
		}
	};

	try {
		// 1. The display.
		const xvfb = Bun.which("Xvfb");
		if (!xvfb) throw new BrowserError("Xvfb is not installed. The browser runs on a virtual display: install the xvfb package.");
		const socket = `/tmp/.X11-unix/X${config.display}`;
		if (existsSync(socket)) throw new BrowserError(`X display :${config.display} is already in use. Set CUTIEPI_BROWSER_DISPLAY to a free number.`);
		run("Xvfb", [xvfb, `:${config.display}`, "-screen", "0", "1440x900x24", "-nolisten", "tcp"]);
		await until(() => existsSync(socket), "the virtual display", 10_000);

		// 2. The tools. Playwright MCP launches Camoufox itself, on the first tool call.
		let launch: Record<string, unknown>;
		try {
			launch = (await launchOptions({
				headless: false,
				// With an identity of this machine's own system, Camoufox starts the browser once to measure it.
				env: { ...process.env, DISPLAY: `:${config.display}` } as Record<string, string>,
				...(config.executable ? { executable_path: config.executable } : {}),
				...(config.os ? { os: config.os } : {}),
			})) as Record<string, unknown>;
		} catch (error) {
			throw new BrowserError(
				`Camoufox is not ready: ${error instanceof Error ? error.message : String(error)}. Install it with "bunx camoufox fetch", or point CUTIEPI_BROWSER_EXECUTABLE at a camoufox-bin.`,
			);
		}
		const configFile = join(paths.dir, "mcp-config.json");
		writeFileSync(configFile, JSON.stringify(mcpConfig(launch, { display: config.display, profileDir, outputDir })), { mode: 0o600 });
		const mcpPort = freePort();
		const cli = join(dirname(Bun.resolveSync("@playwright/mcp/package.json", import.meta.dir)), "cli.js");
		run("the browser tool server", [process.execPath, cli, "--config", configFile, "--port", String(mcpPort), "--host", "localhost", "--shared-browser-context"]);
		const mcpUrl = `http://localhost:${mcpPort}/mcp`;
		await until(
			async () => (await fetch(`http://localhost:${mcpPort}/`, { signal: AbortSignal.timeout(1000) })).status > 0,
			"the browser tool server",
			20_000,
		);

		// 3. The live view.
		const voxl = config.voxl ?? Bun.which("voxl") ?? undefined;
		let link: string | undefined;
		if (!voxl) {
			log("browser: voxl was not found, so there is no live view. Install it (cargo install voxl-server) or set CUTIEPI_VOXL.");
		} else {
			const token = viewToken(join(paths.dir, "view-token"));
			run(
				"the live view",
				[voxl, `--addr=${config.viewAddr}`, `--port=${config.viewPort}`, "--audio-enabled=false", "--title=cutiepi browser", ...(config.viewHost ? [`--allowed-hosts=${config.viewHost}`] : [])],
				{ DISPLAY: `:${config.display}`, VOXL_PASSWORD: token },
			);
			const local = config.viewAddr === "0.0.0.0" ? "127.0.0.1" : config.viewAddr;
			await until(
				async () => (await fetch(`http://${local}:${config.viewPort}/healthz`, { signal: AbortSignal.timeout(1000) })).ok,
				"the live view",
				10_000,
			);
			link = `${liveViewOrigin(config)}/?token=${token}`;
		}

		log(`browser: ready on display :${config.display}${link ? `, live view on port ${config.viewPort}` : ""}`);
		const client = new McpClient(mcpUrl);
		const readPage = (url: string, signal?: AbortSignal) => readPageWith((name, args, s) => client.callTool(name, args, s), url, signal);
		return { mcpUrl, viewLink: () => link, readPage, stop };
	} catch (error) {
		await stop();
		throw error;
	}
}
