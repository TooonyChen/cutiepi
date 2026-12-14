// Use the real authenticated HTTP API and Bun listener, with held synthetic work.
import { expect, test } from "bun:test";
import { type ApiDeps, createApi } from "../src/api.ts";
import type { MemoryHitView } from "../src/channel.ts";
import { HISTORY_SEARCH_IDLE_SECONDS } from "../src/history-index.ts";
import { startWsChannel } from "../src/ws-channel.ts";

test("only a valid authenticated memory search survives the normal HTTP idle timeout", async () => {
	const token = "fixture-only";
	const release = Promise.withResolvers<void>();
	const searchStarted = Promise.withResolvers<void>();
	const otherStarted = Promise.withResolvers<void>();
	const timeouts: number[] = [];
	const results: MemoryHitView[] = [{
		kind: "message", session: "fixture", n: 1, role: "user", text: "The sample field guide is ready.", at: "2026-12-14T00:00:00Z",
	}];
	const deps = {
		token,
		allowedOrigins: [],
		async searchMemory(query, limit) {
			expect(query).toBe("sample guide");
			expect(limit).toBe(2);
			searchStarted.resolve();
			await release.promise;
			return results;
		},
		async fireTrigger() {
			otherStarted.resolve();
			await release.promise;
			return "started";
		},
	} satisfies Pick<ApiDeps, "token" | "allowedOrigins" | "searchMemory" | "fireTrigger">;
	// This listener exercises only the two routes provided above.
	const api = createApi(deps as unknown as ApiDeps);
	const channel = startWsChannel(
		{ host: "127.0.0.1", port: 0, token, allowedOrigins: [] },
		{
			onClientMessage() {},
			greeting: () => ({ type: "ready", sessionId: "fixture", lastMessageId: 0 }),
			onHttp: (request, setIdleTimeout) => api.fetch(request, {
				setIdleTimeout: (seconds) => { timeouts.push(seconds); setIdleTimeout(seconds); },
			}),
		},
	);
	const get = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${channel.port}/api/v1${path}`, init);
	const request = "/memory/search?q=sample%20guide&limit=2";
	const headers = { authorization: `Bearer ${token}` };
	const abortOnStall = AbortSignal.timeout(20_000);
	try {
		expect((await get(request)).status).toBe(401);
		expect((await get(request, { headers: { ...headers, origin: "https://other.example.test" } })).status).toBe(403);
		expect((await get("/memory/search?q=sample&limit=31", { headers })).status).toBe(400);
		expect((await get("/memory/search?q=", { headers })).status).toBe(400);
		expect(timeouts).toEqual([]);

		const searching = get(request, { headers, signal: abortOnStall }).then((response) => ({ response }), (error: unknown) => ({ error }));
		await searchStarted.promise;
		const other = get("/triggers/demo/fire", { method: "POST", headers, signal: abortOnStall }).then((response) => ({ response }), (error: unknown) => ({ error }));
		await otherStarted.promise;
		// Wait for the unchanged real listener to enforce its idle limit. Both handlers
		// are still held, and the search was started first, so without the extension it
		// also disconnects. The watchdog bounds even a misconfigured listener.
		const normal = await other;
		expect("error" in normal).toBe(true);
		expect(abortOnStall.aborted).toBe(false);
		release.resolve();

		const resolved = await searching;
		if ("error" in resolved) throw resolved.error;
		expect(resolved.response.status).toBe(200);
		expect(await resolved.response.json()).toEqual({ results });
		expect(HISTORY_SEARCH_IDLE_SECONDS).toBe(255);
		expect(timeouts).toEqual([255]);
	} finally {
		release.resolve();
		await channel.stop();
	}
}, 25_000);
