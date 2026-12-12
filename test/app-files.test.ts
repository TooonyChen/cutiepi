// The daemon serves the web build of the app, so that opening its address in a browser
// shows the app. The files need no token; the API and the socket still do, and nothing
// outside the folder can be reached through it.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect as tcp } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { originAllowed, sameOrigin } from "../src/api.ts";
import { createAppFiles, openAppDir } from "../src/app-files.ts";
import { type Config, loadConfig } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { type FakeLlm, startFakeLlm } from "./support/fake-llm.ts";
import { channelToken, testConfig } from "./support/harness.ts";

setDefaultTimeout(30_000);

const SECRET = "the-secret-outside-the-folder";
const INDEX = '<!doctype html>\n<html lang="en"><head><link rel="manifest" href="manifest.webmanifest"><script type="module" src="nsh-start.df96592e3d.js"></script></head><body><div id="app"></div></body></html>\n';
const SCRIPT = `${"export const app = 'cutiepi';\n".repeat(50)}`;

let llm: FakeLlm;
let workDir: string;
let appDir: string;
let dataDir: string;
let daemon: Daemon | undefined;
let logged: string[];

/** A folder shaped like the output of `nsh package . --target web`, with a few traps beside it. */
function writeApp(dir: string): void {
	mkdirSync(join(dir, "browser.51da39d2f0"), { recursive: true });
	mkdirSync(join(dir, "sub"));
	mkdirSync(join(dir, ".hidden"));
	const files: Record<string, string | Uint8Array> = {
		"index.html": INDEX,
		"manifest.webmanifest": '{"name":"cutiepi","start_url":"./"}',
		"nsh-start.df96592e3d.js": SCRIPT,
		"nsh-page.13ca3bf84b.css": "body{margin:0}",
		"nsh.3ba3676485.wasm": new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]),
		"nsh-math.cc869361ca.bin": new Uint8Array([1, 2, 3, 4]),
		"data.json": '{"a":1}',
		"icon.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
		"logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
		"font.woff2": new Uint8Array([0x77, 0x4f, 0x46, 0x32]),
		"loader.js": "export {};",
		"browser.51da39d2f0/runtime.js": "export const runtime = 1;",
		"sub/inside.txt": "inside",
		".env": "KEY=value",
		".hidden/file.txt": "hidden",
	};
	for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
	writeFileSync(join(dir, "nsh-start.df96592e3d.js.br"), brotliCompressSync(SCRIPT));
	writeFileSync(join(dir, "nsh-start.df96592e3d.js.gz"), gzipSync(SCRIPT));
	writeFileSync(join(dir, "index.html.gz"), gzipSync(INDEX));
	// Links that lead out of the folder, and one that stays inside.
	symlinkSync(join(workDir, "secret.txt"), join(dir, "escape.txt"));
	symlinkSync(workDir, join(dir, "parent"));
	symlinkSync(join(dir, "sub", "inside.txt"), join(dir, "link-inside.txt"));
	symlinkSync(join(dir, ".env"), join(dir, "link-to-dotfile.txt"));
}

beforeEach(() => {
	llm = startFakeLlm();
	llm.setResponder(() => ({ text: "ok" }));
	workDir = mkdtempSync(join(tmpdir(), "cutiepi-app-"));
	appDir = join(workDir, "app");
	dataDir = join(workDir, "data");
	mkdirSync(appDir);
	mkdirSync(dataDir);
	writeFileSync(join(workDir, "secret.txt"), SECRET);
	// A sibling whose name starts like the folder's.
	mkdirSync(join(workDir, "app-other"));
	writeFileSync(join(workDir, "app-other", "x.txt"), SECRET);
	writeApp(appDir);
	daemon = undefined;
	logged = [];
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(workDir, { recursive: true, force: true });
});

async function start(overrides: Partial<Config> = {}) {
	daemon = await startDaemon({ ...testConfig(dataDir, llm), ...overrides }, (line) => logged.push(line));
	return daemon;
}
const port = () => (daemon as Daemon).port;
const base = () => `http://127.0.0.1:${port()}`;
const token = () => channelToken(dataDir);

function get(path: string, init: RequestInit & { decompress?: boolean } = {}) {
	return fetch(`${base()}${path}`, { decompress: false, ...init } as RequestInit);
}

/** Sends the request line as written, so that nothing is normalised on the way. */
function raw(target: string, method = "GET"): Promise<{ status: number; text: string }> {
	return new Promise((resolve, reject) => {
		const socket = tcp(port(), "127.0.0.1", () => socket.write(`${method} ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port()}\r\nConnection: close\r\n\r\n`));
		let text = "";
		socket.on("data", (chunk) => {
			text += chunk.toString("latin1");
		});
		socket.on("end", () => resolve({ status: Number(text.split(" ")[1]), text }));
		socket.on("error", reject);
	});
}

function openSocket(path: string, headers: Record<string, string>): Promise<string> {
	return new Promise((resolve) => {
		const ws = new WebSocket(`ws://127.0.0.1:${port()}${path}`, { headers });
		ws.addEventListener("message", (event) => {
			resolve(String(event.data));
			ws.close();
		});
		ws.addEventListener("close", () => resolve("refused"));
		ws.addEventListener("error", () => resolve("refused"));
	});
}

// ---------- 1. the setting ----------

test("CUTIEPI_APP_DIR is a setting, absent unless set", () => {
	const env = { OPENAI_BASE_URL: "http://x.test/v1", OPENAI_API_KEY: "k", CUTIEPI_MODEL: "m" };
	expect(loadConfig(env).appDir).toBeUndefined();
	expect(loadConfig({ ...env, CUTIEPI_APP_DIR: "  " }).appDir).toBeUndefined();
	expect(loadConfig({ ...env, CUTIEPI_APP_DIR: appDir }).appDir).toBe(appDir);
	expect(openAppDir(appDir)).toHaveProperty("root");
	expect(openAppDir(join(workDir, "nowhere"))).toEqual({ problem: `${join(workDir, "nowhere")} does not exist` });
	expect(openAppDir(join(appDir, "sub"))).toEqual({ problem: `${join(appDir, "sub")} has no index.html` });
});

test("without CUTIEPI_APP_DIR the root is the WebSocket's address, as before", async () => {
	await start();
	expect((await get("/")).status).toBe(401);
	expect((await get("/", { headers: { authorization: `Bearer ${token()}` } })).status).toBe(426);
	expect((await get("/index.html")).status).toBe(401);
	expect(logged.filter((line) => line.startsWith("app:"))).toEqual([]);
});

for (const [what, dir, problem] of [
	["is missing", () => join(workDir, "nowhere"), "does not exist"],
	["has no index.html", () => join(appDir, "sub"), "has no index.html"],
] as const) {
	test(`a CUTIEPI_APP_DIR that ${what} is logged once and serves nothing`, async () => {
		await start({ appDir: dir() });
		const lines = logged.filter((line) => line.startsWith("app:"));
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain(problem);
		expect(lines[0]).toContain("no web app is served");
		expect((await get("/")).status).toBe(401);
		expect((await get("/", { headers: { authorization: `Bearer ${token()}` } })).status).toBe(426);
		expect((await get("/inside.txt")).status).toBe(401);
	});
}

// ---------- 2. and 3. routes, and no token for the files ----------

test("the app is served without a token, and the API, the hooks and the socket work as before", async () => {
	await start({ appDir });
	expect(logged).toContain(`app: serving the web app from ${appDir}`);

	const index = await get("/");
	expect(index.status).toBe(200);
	expect(index.headers.get("content-type")).toBe("text/html; charset=utf-8");
	expect(await index.text()).toBe(INDEX);
	// With the token as well: a plain GET of the root is the page, not a refused upgrade.
	expect(await (await get("/", { headers: { authorization: `Bearer ${token()}` } })).text()).toBe(INDEX);
	expect(await (await get("/index.html")).text()).toBe(INDEX);
	expect(await (await get("/nsh-start.df96592e3d.js")).text()).toBe(SCRIPT);
	expect(await (await get("/browser.51da39d2f0/runtime.js")).text()).toBe("export const runtime = 1;");
	expect(await (await get("/link-inside.txt")).text()).toBe("inside");

	const head = await get("/", { method: "HEAD" });
	expect(head.status).toBe(200);
	expect(head.headers.get("content-length")).toBe(String(INDEX.length));
	expect(await head.text()).toBe("");

	// No fallback to the page for an address that is not a file.
	const missing = await get("/settings");
	expect(missing.status).toBe(404);
	expect(await missing.text()).not.toContain("<html");
	expect((await get("/nested/route")).status).toBe(404);

	// The API keeps its token, also for an address under it that does not exist.
	expect((await get("/api/v1/status")).status).toBe(401);
	expect((await get("/api/v1/status", { headers: { authorization: `Bearer ${token()}` } })).status).toBe(200);
	expect((await get("/api/v1/index.html")).status).toBe(401);
	expect((await get("/api/v1")).status).toBe(401);
	expect((await get("/hooks/anything")).status).toBe(405);
	expect((await get("/hooks/anything", { method: "POST", body: "x" })).status).toBe(404);

	// The socket at the root, with and without the token.
	expect(JSON.parse(await openSocket(`/?token=${token()}`, {}))).toMatchObject({ type: "ready" });
	expect(await openSocket("/", {})).toBe("refused");
});

// ---------- 4. safety ----------

test("nothing outside the folder, no listings, no dot-files, only GET and HEAD", async () => {
	await start({ appDir });
	const attempts = [
		"/../secret.txt",
		"/%2e%2e/secret.txt",
		"/%2E%2E/%2E%2E/secret.txt",
		"/..%2fsecret.txt",
		"/%2e%2e%2fsecret.txt",
		"/sub/..%2f..%2fsecret.txt",
		"/sub/%2e%2e%2f%2e%2e%2fsecret.txt",
		"/..%5csecret.txt",
		"/sub%5c..%5c..%5csecret.txt",
		"/%2fetc%2fpasswd",
		"//etc/passwd",
		`/${workDir.slice(1)}/secret.txt`,
		`/%2f${encodeURIComponent(workDir.slice(1))}%2fsecret.txt`,
		"/../app-other/x.txt",
		"/..%2fapp-other%2fx.txt",
		"/escape.txt",
		"/parent/secret.txt",
		"/index.html%00.js",
		"/%",
		`http://127.0.0.1/../secret.txt`,
	];
	for (const target of attempts) {
		const answer = await raw(target);
		expect({ target, status: answer.status }).toEqual({ target, status: answer.status === 400 ? 400 : 404 });
		expect(answer.text).not.toContain(SECRET);
	}
	// /etc/passwd itself, should the folder be resolved against the root of the disk.
	expect((await raw("/%2fetc%2fpasswd")).text).not.toContain("root:");

	// Folders are not listed, with or without a slash.
	for (const target of ["/sub", "/sub/", "/browser.51da39d2f0/", "/parent"]) expect((await raw(target)).status).toBe(404);
	expect((await raw("/sub/inside.txt")).status).toBe(200);

	// Dot-files and dot-folders.
	for (const target of ["/.env", "/%2eenv", "/.hidden/file.txt", "/sub/.%2e/.env", "/link-to-dotfile.txt"]) {
		const answer = await raw(target);
		expect({ target, status: answer.status }).toEqual({ target, status: 404 });
		expect(answer.text).not.toContain("KEY=value");
	}

	// Other methods are not served the files: they go to the token-guarded API as before.
	for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
		const answer = await raw("/index.html", method);
		expect(answer.status).not.toBe(200);
		expect(answer.text).not.toContain("<html");
	}
	expect((await raw("/", "POST")).status).toBe(401);
});

// ---------- 5. types, caching and compression ----------

test("content types and cache lifetimes", async () => {
	await start({ appDir });
	const types: Record<string, string> = {
		"/index.html": "text/html; charset=utf-8",
		"/nsh-start.df96592e3d.js": "text/javascript; charset=utf-8",
		"/nsh-page.13ca3bf84b.css": "text/css; charset=utf-8",
		"/data.json": "application/json",
		"/manifest.webmanifest": "application/manifest+json",
		"/nsh.3ba3676485.wasm": "application/wasm",
		"/icon.png": "image/png",
		"/logo.svg": "image/svg+xml",
		"/font.woff2": "font/woff2",
		"/nsh-math.cc869361ca.bin": "application/octet-stream",
	};
	for (const [path, type] of Object.entries(types)) {
		const response = await get(path);
		expect({ path, type: response.headers.get("content-type") }).toEqual({ path, type });
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	}

	const immutable = "public, max-age=31536000, immutable";
	for (const path of ["/nsh-start.df96592e3d.js", "/nsh.3ba3676485.wasm", "/nsh-math.cc869361ca.bin", "/nsh-page.13ca3bf84b.css", "/browser.51da39d2f0/runtime.js"]) {
		expect({ path, cache: (await get(path)).headers.get("cache-control") }).toEqual({ path, cache: immutable });
	}
	for (const path of ["/", "/index.html", "/manifest.webmanifest", "/loader.js", "/data.json"]) {
		expect({ path, cache: (await get(path)).headers.get("cache-control") }).toEqual({ path, cache: "no-cache" });
	}

	// Revalidation is cheap: the same version answers 304.
	const first = await get("/");
	const etag = first.headers.get("etag") as string;
	expect(etag).toBeTruthy();
	const again = await get("/", { headers: { "if-none-match": etag } });
	expect(again.status).toBe(304);
	expect(again.headers.get("cache-control")).toBe("no-cache");
	writeFileSync(join(appDir, "index.html"), `${INDEX}<!-- new build -->`);
	expect((await get("/", { headers: { "if-none-match": etag } })).status).toBe(200);
});

test("a precompressed copy is served when the browser takes it", async () => {
	await start({ appDir });
	const path = "/nsh-start.df96592e3d.js";
	const bytes = async (response: Response) => new Uint8Array(await response.arrayBuffer());

	const br = await get(path, { headers: { "accept-encoding": "gzip, deflate, br" } });
	expect(br.headers.get("content-encoding")).toBe("br");
	expect(br.headers.get("vary")).toBe("accept-encoding");
	expect(br.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
	expect(br.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
	expect(Buffer.from(await bytes(br)).equals(brotliCompressSync(SCRIPT))).toBe(true);

	const gz = await get(path, { headers: { "accept-encoding": "gzip" } });
	expect(gz.headers.get("content-encoding")).toBe("gzip");
	expect(new TextDecoder().decode(Bun.gunzipSync(await bytes(gz)))).toBe(SCRIPT);
	expect((await get(path, { headers: { "accept-encoding": "br;q=0, gzip;q=0.5" } })).headers.get("content-encoding")).toBe("gzip");

	const plain = await get(path, { headers: { "accept-encoding": "identity" } });
	expect(plain.headers.get("content-encoding")).toBeNull();
	expect(plain.headers.get("vary")).toBe("accept-encoding");
	expect(await plain.text()).toBe(SCRIPT);
	expect((await get(path, { headers: { "accept-encoding": "br;q=0" } })).headers.get("content-encoding")).toBeNull();

	// index.html has only a gzip copy; a file with none is sent as it is.
	expect((await get("/", { headers: { "accept-encoding": "br, gzip" } })).headers.get("content-encoding")).toBe("gzip");
	const css = await get("/nsh-page.13ca3bf84b.css", { headers: { "accept-encoding": "br, gzip" } });
	expect(css.headers.get("content-encoding")).toBeNull();
	expect(css.headers.get("vary")).toBeNull();
});

// ---------- 6. headers on the page ----------

test("the page carries a policy that lets the app work and nothing more", async () => {
	await start({ appDir });
	const index = await get("/");
	expect(index.headers.get("x-content-type-options")).toBe("nosniff");
	expect(index.headers.get("referrer-policy")).toBe("no-referrer");
	const csp = index.headers.get("content-security-policy") ?? "";
	const directives = Object.fromEntries(csp.split(";").map((part) => {
		const [name = "", ...values] = part.trim().split(/\s+/);
		return [name, values];
	}));
	const own = `127.0.0.1:${port()}`;
	expect(directives["default-src"]).toEqual(["'self'"]);
	expect(directives["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
	expect(directives["img-src"]).toEqual(["'self'", "blob:", "data:"]);
	expect(directives["connect-src"]).toEqual(["'self'", `http://${own}`, `https://${own}`, `ws://${own}`, `wss://${own}`]);
	// No browser in this daemon, so nothing may be framed.
	expect(directives["frame-src"]).toEqual(["'none'"]);
	expect(directives["object-src"]).toEqual(["'none'"]);
	expect(directives["frame-ancestors"]).toEqual(["'none'"]);
	expect(csp).not.toContain("unsafe-inline");
	expect(csp).not.toContain("*");

	// Other files do not need the page's headers.
	expect((await get("/nsh-start.df96592e3d.js")).headers.get("content-security-policy")).toBeNull();
});

test("the policy lets the page frame the browser's live view", () => {
	const root = (openAppDir(appDir) as { root: string }).root;
	const serve = createAppFiles({ root, liveViewOrigins: ["http://box.lan:6901"], liveViewPort: 6901 });
	const policy = (host: string) => {
		const response = serve(new Request("http://x/", { headers: { host } })) as Response;
		return (response.headers.get("content-security-policy") ?? "").split("; ").find((part) => part.startsWith("frame-src"));
	};
	expect(policy("192.168.1.5:4717")).toBe("frame-src http://box.lan:6901 http://192.168.1.5:6901");
	expect(policy("box.lan:4717")).toBe("frame-src http://box.lan:6901");
	// A Host that is not a host name adds nothing to the policy.
	expect(policy("evil.test; script-src *")).toBe("frame-src http://box.lan:6901");
	expect(serve(new Request("http://x/", { headers: { host: "a b" } }))?.headers.get("content-security-policy")).toContain("connect-src 'self'; ");
});

// ---------- 7. same-origin requests ----------

test("the page the daemon serves may call the API and open the socket; other origins may not", async () => {
	await start({ appDir });
	const own = `http://127.0.0.1:${port()}`;
	const withToken = (origin: string) => get("/api/v1/status", { headers: { authorization: `Bearer ${token()}`, origin } });

	expect((await withToken(own)).status).toBe(200);
	expect((await get("/api/v1/status", { headers: { origin: own } })).status).toBe(401);
	const sent = await get("/api/v1/messages", { method: "POST", headers: { authorization: `Bearer ${token()}`, origin: own, "content-type": "application/json" }, body: '{"text":"hi"}' });
	expect(sent.status).toBe(202);
	expect(JSON.parse(await openSocket(`/?token=${token()}`, { origin: own }))).toMatchObject({ type: "ready" });

	// A page on another site connects to the daemon's address, so the browser puts that address in Host
	// and the page's own origin in Origin. They never match.
	for (const origin of [
		"http://evil.test",
		`http://evil.test:${port()}`,
		`http://localhost:${port()}`,
		`http://127.0.0.1:${port() + 1}`,
		"http://127.0.0.1",
		`${own}/`,
		`${own}/path`,
		`http://user@127.0.0.1:${port()}`,
		`ws://127.0.0.1:${port()}`,
		"null",
	]) {
		expect({ origin, status: (await withToken(origin)).status }).toEqual({ origin, status: 403 });
		expect({ origin, socket: await openSocket(`/?token=${token()}`, { origin }) }).toEqual({ origin, socket: "refused" });
	}
});

test("the same-origin rule compares the page's host and port with Host", () => {
	const request = (host: string, origin: string) => new Request("http://placeholder/", { headers: { host, origin } });
	const same = (host: string, origin: string) => sameOrigin(origin, request(host, origin));
	expect(same("127.0.0.1:4717", "http://127.0.0.1:4717")).toBe(true);
	expect(same("box.lan:4717", "http://box.lan:4717")).toBe(true);
	expect(same("BOX.lan:4717", "http://box.lan:4717")).toBe(true);
	expect(same("[::1]:4717", "http://[::1]:4717")).toBe(true);
	// A port left out is the default port of the page's scheme.
	expect(same("box.lan", "http://box.lan")).toBe(true);
	expect(same("box.lan:80", "http://box.lan")).toBe(true);
	expect(same("box.lan", "https://box.lan")).toBe(true);
	expect(same("box.lan:80", "https://box.lan")).toBe(false);
	expect(same("box.lan:4717", "http://box.lan")).toBe(false);
	expect(same("box.lan:4717", "http://box.lan:4718")).toBe(false);
	expect(same("box.lan:4717", "http://evil.test:4717")).toBe(false);
	expect(same("box.lan:4717", "http://box.lan.evil.test:4717")).toBe(false);
	expect(same("box.lan.evil.test:4717", "http://box.lan:4717")).toBe(false);
	expect(same("box.lan:4717", "http://box.lan:4717/")).toBe(false);
	expect(same("box.lan:4717/x", "http://box.lan:4717")).toBe(false);
	expect(same("box.lan:4717@evil.test", "http://evil.test")).toBe(false);
	expect(same("", "http://box.lan")).toBe(false);
	expect(sameOrigin("http://box.lan:4717", new Request("http://box.lan:4717/", { headers: { origin: "http://box.lan:4717" } }))).toBe(false);

	// The listed origins still pass, and a program that sends no Origin is not affected.
	expect(originAllowed(request("box.lan:4717", "http://localhost:5173"), ["http://localhost:5173"])).toBe(true);
	expect(originAllowed(request("box.lan:4717", "http://localhost:5174"), ["http://localhost:5173"])).toBe(false);
	expect(originAllowed(new Request("http://box.lan:4717/"), [])).toBe(true);
});
