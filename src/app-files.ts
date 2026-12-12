// Serves the web build of the app (`nsh package . --target web`) from a folder, so that
// opening the daemon's address in a browser shows the app. The files hold no secret and
// a browser cannot send a header on a page load, so they need no token. No Pi imports here.

import { existsSync, realpathSync, statSync, type Stats } from "node:fs";
import { extname, join, relative, sep } from "node:path";

const TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json",
	".map": "application/json",
	".webmanifest": "application/manifest+json",
	".wasm": "application/wasm",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".svg": "image/svg+xml",
	".woff2": "font/woff2",
	".woff": "font/woff",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".txt": "text/plain; charset=utf-8",
	".bin": "application/octet-stream",
};

/** Precompressed copies, best first. */
const ENCODINGS = [
	{ coding: "br", suffix: ".br" },
	{ coding: "gzip", suffix: ".gz" },
] as const;

// "app.95a3423725.js": the name changes whenever the content does. NSH also puts files
// with plain names into a folder named that way ("browser.51da39d2f0/runtime.js").
const HASHED_FILE = /\.[0-9a-f]{8,}\.[a-z0-9]+$/i;
const HASHED_FOLDER = /^[\w-]+\.[0-9a-f]{8,}$/i;
const IMMUTABLE = "public, max-age=31536000, immutable";

/** A host name or IP address with an optional port, as a browser sends it in Host. */
const HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

/** The request's Host header when it is well formed, in lower case. */
export function requestHost(request: Request): string | undefined {
	const host = request.headers.get("host");
	return host && HOST.test(host) ? host.toLowerCase() : undefined;
}

/** Checks the folder once at start. */
export function openAppDir(dir: string): { root: string } | { problem: string } {
	if (!existsSync(dir)) return { problem: `${dir} does not exist` };
	try {
		const root = realpathSync(dir);
		if (!statSync(root).isDirectory()) return { problem: `${dir} is not a folder` };
		if (!statSync(join(root, "index.html")).isFile()) return { problem: `${dir} has no index.html` };
		return { root };
	} catch {
		return { problem: `${dir} has no index.html` };
	}
}

export interface AppFilesOptions {
	/** The folder, as openAppDir returned it. */
	root: string;
	/** Origins of the browser's live view, which the app shows in a frame. */
	liveViewOrigins: readonly string[];
	/** The live view's port, for a live view reached by the same host name as the daemon. */
	liveViewPort?: number;
}

function accepts(header: string | null, coding: string): boolean {
	for (const part of (header ?? "").toLowerCase().split(",")) {
		const [name, ...params] = part.split(";").map((piece) => piece.trim());
		if (name !== coding) continue;
		const q = params.find((param) => param.startsWith("q="));
		return q === undefined || Number(q.slice(2)) > 0;
	}
	return false;
}

function contentSecurityPolicy(request: Request, options: AppFilesOptions): string {
	const host = requestHost(request);
	const frames = new Set(options.liveViewOrigins);
	if (host && options.liveViewPort !== undefined) frames.add(`http://${host.replace(/:\d+$/, "")}:${options.liveViewPort}`);
	return [
		"default-src 'self'",
		"script-src 'self' 'wasm-unsafe-eval'",
		"img-src 'self' blob: data:",
		`connect-src 'self'${host ? ` http://${host} https://${host} ws://${host} wss://${host}` : ""}`,
		`frame-src ${frames.size ? [...frames].join(" ") : "'none'"}`,
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'",
	].join("; ");
}

/**
 * Answers a GET or HEAD for a file of the app, or undefined when there is no such file.
 * There is no fallback to index.html: the app has no addresses of its own below the root.
 */
export function createAppFiles(options: AppFilesOptions): (request: Request) => Response | undefined {
	const { root } = options;

	/** The file at this place, when it is a regular file inside the folder once links are followed. */
	function fileWithin(path: string): { path: string; stats: Stats } | undefined {
		try {
			const real = realpathSync(path);
			// A link may point elsewhere in the folder, but not out of it nor to a dot-file.
			if (!real.startsWith(root + sep) || relative(root, real).split(sep).some((name) => name.startsWith("."))) return undefined;
			const stats = statSync(real);
			return stats.isFile() ? { path: real, stats } : undefined;
		} catch {
			return undefined;
		}
	}

	return (request) => {
		if (request.method !== "GET" && request.method !== "HEAD") return undefined;
		let pathname: string;
		try {
			pathname = decodeURIComponent(new URL(request.url).pathname);
		} catch {
			return undefined;
		}
		const segments = pathname === "/" ? ["index.html"] : pathname.split("/").slice(1);
		// Every name must be a plain one: no "..", no dot-files, no empty part that would
		// make an absolute path, nothing a decoded "%2f" or "%5c" could have smuggled in.
		if (!pathname.startsWith("/") || segments.some((name) => name === "" || name.startsWith(".") || /[\\\0]/.test(name))) return undefined;
		const name = segments.join("/");
		const file = fileWithin(join(root, ...segments));
		if (!file) return undefined;

		const variants = ENCODINGS.map((encoding) => ({ ...encoding, file: fileWithin(`${file.path}${encoding.suffix}`) }));
		const accepted = request.headers.get("accept-encoding");
		const chosen = variants.find((variant) => variant.file && accepts(accepted, variant.coding));
		const served = chosen?.file ?? file;

		const hashed = HASHED_FILE.test(segments.at(-1) ?? "") || segments.slice(0, -1).some((folder) => HASHED_FOLDER.test(folder));
		const etag = `W/"${served.stats.size.toString(16)}-${Math.floor(served.stats.mtimeMs).toString(16)}${chosen ? `-${chosen.coding}` : ""}"`;
		const headers = new Headers({
			"content-type": TYPES[extname(name).toLowerCase()] ?? "application/octet-stream",
			"cache-control": hashed ? IMMUTABLE : "no-cache",
			etag,
			"x-content-type-options": "nosniff",
		});
		if (chosen) headers.set("content-encoding", chosen.coding);
		if (variants.some((variant) => variant.file)) headers.set("vary", "accept-encoding");
		if (name === "index.html") {
			headers.set("content-security-policy", contentSecurityPolicy(request, options));
			// The token may be in the address of the WebSocket.
			headers.set("referrer-policy", "no-referrer");
		}

		if (request.headers.get("if-none-match")?.split(",").some((tag) => tag.trim() === etag)) {
			return new Response(null, { status: 304, headers });
		}
		headers.set("content-length", String(served.stats.size));
		return new Response(request.method === "HEAD" ? null : Bun.file(served.path), { headers });
	};
}
