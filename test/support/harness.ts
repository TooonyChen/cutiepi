// Test support: a daemon config pointed at the fake model, and a channel client.

import { readFileSync } from "node:fs";
import type { ClientMessage, ServerMessage } from "../../src/channel.ts";
import { type Config, dataPaths } from "../../src/config.ts";
import { DEFAULT_REVIEW_LIMITS } from "../../src/review-runner.ts";
import type { FakeLlm } from "./fake-llm.ts";

export function testConfig(
	dataDir: string,
	llm: FakeLlm,
	limits: Partial<Config["limits"]> = {},
	rotation: Partial<Config["rotation"]> = {},
): Config {
	return {
		dataDir,
		host: "127.0.0.1",
		port: 0,
		model: { baseUrl: `${llm.url}/v1`, apiKey: "fake-key", id: "fake-chat", contextWindow: 128_000, maxTokens: 1024 },
		logRequests: true,
		workspaceDir: `${dataDir}/workspace`,
		searchModel: "local/multilingual-e5-small",
		quietHours: "off",
		allowedOrigins: [],
		limits: { maxLiveSessions: 4, taskTimeoutMs: 30_000, askTimeoutMs: 30_000, taskTokenBudget: 1_000_000, modelSilenceMs: 0, frontTurnTimeoutMs: 0, ...limits },
		// Automatic rotation is off in tests unless a test turns it on.
		rotation: { atTokens: 60_000, hardAtTokens: 108_800, quietMs: 0, idleMs: 3_600_000, nightlyHour: -1, checkIntervalMs: 0, recentTurns: 12, ...rotation },
		// Reviews of finished tasks are off in tests unless a test turns them on: a review is one more session whose requests a test would have to script.
		reviews: { ...DEFAULT_REVIEW_LIMITS, dailyRuns: 0, checkIntervalMs: 0 },
	};
}

export function channelToken(dataDir: string): string {
	return readFileSync(dataPaths(dataDir).channelTokenFile, "utf8").trim();
}

export async function waitFor(check: () => boolean, what: string, timeoutMs = 30_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await Bun.sleep(10);
	}
}

/** A connected channel client. Everything the person would see ends up in `received`. */
export async function connect(port: number, token: string) {
	const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { authorization: `Bearer ${token}` } });
	const received: ServerMessage[] = [];
	ws.addEventListener("message", (event) => {
		received.push(JSON.parse(String(event.data)) as ServerMessage);
	});

	async function next<T extends ServerMessage["type"]>(type: T, from = 0): Promise<Extract<ServerMessage, { type: T }>> {
		let hit: ServerMessage | undefined;
		await waitFor(() => {
			hit = received.slice(from).find((m) => m.type === type);
			return hit !== undefined;
		}, `a "${type}" message; got ${JSON.stringify(received.slice(from))}`);
		return hit as Extract<ServerMessage, { type: T }>;
	}

	const ready = await next("ready");
	return {
		sessionId: ready.sessionId,
		received,
		next,
		send(message: ClientMessage): number {
			const from = received.length;
			ws.send(JSON.stringify(message));
			return from;
		},
		/** Sends a user message and waits for the front session's next finished reply. */
		async say(text: string): Promise<string> {
			const from = received.length;
			ws.send(JSON.stringify({ type: "user_message", text } satisfies ClientMessage));
			return (await next("assistant_message", from)).text;
		},
		/** Texts of all finished assistant messages so far. */
		said: () => received.filter((m) => m.type === "assistant_message").map((m) => m.text),
		close: () => ws.close(),
	};
}
