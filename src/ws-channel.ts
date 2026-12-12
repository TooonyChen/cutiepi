// WebSocket implementation of the user channel. Local only: it binds to the
// configured host and requires a bearer token read from the data directory.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { ServerWebSocket } from "bun";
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

export function startWsChannel(
	options: { host: string; port: number; token: string },
	handlers: UserChannelHandlers,
): UserChannel {
	const clients = new Set<ServerWebSocket<undefined>>();

	const server = Bun.serve({
		hostname: options.host,
		port: options.port,
		async fetch(req, srv) {
			// Webhooks carry their own secret and are not WebSocket clients.
			const handled = await handlers.onHttp?.(req, new URL(req.url));
			if (handled) return handled;
			// Browsers always send Origin on a WebSocket handshake. No browser client exists yet,
			// so refusing it keeps arbitrary web pages from reaching a daemon on localhost.
			if (req.headers.get("origin")) return new Response("forbidden", { status: 403 });
			if (!tokenMatches(options.token, req.headers.get("authorization"))) {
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
				handlers.onClientMessage(message, (response) => ws.send(JSON.stringify(response)));
			},
			close(ws) {
				clients.delete(ws);
			},
		},
	});

	return {
		port: server.port ?? options.port,
		send(message) {
			const data = JSON.stringify(message);
			for (const ws of clients) ws.send(data);
		},
		clients: () => clients.size,
		stop: () => server.stop(true),
	};
}
