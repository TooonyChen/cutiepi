// WebSocket implementation of the user channel. It binds to the configured host and
// requires a bearer token read from the data directory. Requests that are not a
// WebSocket handshake go to the HTTP API.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { ServerWebSocket } from "bun";
import { originAllowed } from "./api.ts";
import { parseClientMessage, type ServerMessage, type UserChannel, type UserChannelHandlers } from "./channel.ts";

/** Returns the channel token, creating it on first use. Only the owner can read the file. */
export function ensureChannelToken(file: string): string {
	if (existsSync(file)) {
		const token = readFileSync(file, "utf8").trim();
		if (token) return token;
	}
	const token = randomBytes(32).toString("hex");
	writeFileSync(file, `${token}\n`, { mode: 0o600 });
	chmodSync(file, 0o600);
	return token;
}

function tokenMatches(expected: string, header: string | null): boolean {
	const given = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
	const a = Buffer.from(expected);
	const b = Buffer.from(given);
	return a.length === b.length && timingSafeEqual(a, b);
}

/** A client cannot make the daemon watch every task at once. */
const MAX_FOLLOWED_TASKS = 20;

export function startWsChannel(
	options: { host: string; port: number; token: string; allowedOrigins: readonly string[] },
	handlers: UserChannelHandlers,
): UserChannel {
	const clients = new Set<ServerWebSocket<undefined>>();
	/** The tasks each client follows. A client that follows nothing gets none of their events. */
	const follows = new Map<ServerWebSocket<undefined>, Set<string>>();

	const server = Bun.serve({
		hostname: options.host,
		port: options.port,
		async fetch(req, srv) {
			if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return handlers.onHttp(req, (seconds) => srv.timeout(req, seconds));
			// Browsers always send Origin on a WebSocket handshake. Only pages from an allowed
			// origin get through, which keeps arbitrary web pages away from a daemon on localhost.
			if (!originAllowed(req, options.allowedOrigins)) return new Response("forbidden", { status: 403 });
			// A browser cannot set a header on a WebSocket handshake, so the token may come in the address.
			const inAddress = new URL(req.url).searchParams.get("token");
			if (!tokenMatches(options.token, req.headers.get("authorization")) && !tokenMatches(options.token, inAddress ? `Bearer ${inAddress}` : null)) {
				return new Response("unauthorized", { status: 401 });
			}
			if (srv.upgrade(req)) return undefined;
			return new Response("expected a WebSocket upgrade", { status: 426 });
		},
		websocket: {
			open(ws) {
				clients.add(ws);
				ws.send(JSON.stringify(handlers.greeting()));
				handlers.onConnect?.();
			},
			message(ws, raw) {
				const message = parseClientMessage(typeof raw === "string" ? raw : raw.toString("utf8"));
				if (!message) {
					ws.send(JSON.stringify({ type: "error", message: "unrecognised message" } satisfies ServerMessage));
					return;
				}
				if (message.type === "follow_task") {
					const followed = follows.get(ws) ?? new Set<string>();
					if (followed.size >= MAX_FOLLOWED_TASKS && !followed.has(message.taskId)) {
						ws.send(JSON.stringify({ type: "error", message: `a client follows at most ${MAX_FOLLOWED_TASKS} tasks` } satisfies ServerMessage));
						return;
					}
					follows.set(ws, followed.add(message.taskId));
				} else if (message.type === "unfollow_task") {
					follows.get(ws)?.delete(message.taskId);
				}
				handlers.onClientMessage(message, (response) => ws.send(JSON.stringify(response)));
			},
			close(ws) {
				clients.delete(ws);
				follows.delete(ws);
			},
		},
	});

	return {
		port: server.port ?? options.port,
		send(message) {
			const data = JSON.stringify(message);
			for (const ws of clients) ws.send(data);
		},
		sendToFollowers(taskId, message) {
			const data = JSON.stringify(message);
			for (const [ws, followed] of follows) if (followed.has(taskId)) ws.send(data);
		},
		isFollowed: (taskId) => [...follows.values()].some((followed) => followed.has(taskId)),
		clients: () => clients.size,
		stop: () => server.stop(true),
	};
}
