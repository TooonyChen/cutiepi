// Run after `nsh package . --target web`: CUTIEPI_BROWSER_TZ_APP_DIR=app/.nsh/out/cutiepi bun test test/browser-timezone-web.test.ts
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startDaemon } from "../src/daemon.ts";
import { startFakeLlm, lastMessageOf } from "./support/fake-llm.ts";
import { testConfig, channelToken, waitFor } from "./support/harness.ts";

const bundle = process.env.CUTIEPI_BROWSER_TZ_APP_DIR;
test.skipIf(!bundle)("packaged browser chat sends its own timezone on live WebSocket and HTTP fallback", async () => {
	const dir = mkdtempSync(join(tmpdir(), "cutiepi-browser-timezone-web-"));
	const llm = startFakeLlm();
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		llm.setResponder((request) => {
			const last = lastMessageOf(request);
			return last.role === "tool" ? { text: last.text } : { toolCalls: [{ name: "triggers", args: {} }] };
		});
		daemon = await startDaemon({ ...testConfig(dir, llm), appDir: bundle! });
		const server = daemon;
		const origin = "http://127.0.0.1:" + server.port;
		const token = channelToken(dir);
		browser = await chromium.launch({ executablePath: process.env.CUTIEPI_CHROMIUM ?? "/usr/bin/chromium" });
		for (const [timezoneId, httpOnly] of [["Pacific/Auckland", false], ["America/New_York", true]] as const) {
			const context = await browser.newContext({ locale: "en-US", timezoneId, viewport: { width: 1200, height: 850 } });
			try {
				if (httpOnly) await context.routeWebSocket("**/*", (socket) => socket.close());
				const page = await context.newPage();
				const sent: Array<Record<string, unknown>> = [];
				let connected = false;
				page.on("websocket", (socket) => {
					socket.on("framereceived", ({ payload }) => {
						try { if (JSON.parse(String(payload)).type === "ready") connected = true; } catch {}
					});
					socket.on("framesent", ({ payload }) => {
						try {
							const parsed = JSON.parse(String(payload));
							if (parsed.type === "user_message") sent.push(parsed);
						} catch {}
					});
				});
				page.on("request", (request) => {
					if (request.method() === "POST" && request.url().endsWith("/api/v1/messages")) {
						sent.push(request.postDataJSON() as Record<string, unknown>);
					}
				});
				await page.goto(origin);
				await page.getByRole("textbox", { name: /token/i }).fill(token, { timeout: 15_000 });
				await page.getByRole("button", { name: "Connect", exact: true }).click();
				const prompt = page.getByLabel("Prompt");
				await prompt.waitFor({ timeout: 15_000 });
				if (!httpOnly) await waitFor(() => connected, "real browser WS ready", 5_000);
				const text = httpOnly ? "Browser HTTP timezone fixture" : "Browser WS timezone fixture";
				await prompt.fill(text);
				await prompt.press("Enter");
				await waitFor(() => sent.length === 1, "the real browser chat send", 5_000);
				expect(sent).toEqual([{ ...(!httpOnly ? { type: "user_message" } : {}), text, timezone: timezoneId }]);
				await waitFor(() => llm.requests.some((request) => lastMessageOf(request).role === "tool"
					&& lastMessageOf(request).text.includes(timezoneId)) && !server.frontBusy, "real model tool used that browser clock", 5_000);
			} finally {
				await context.close();
			}
		}
	} finally {
		await browser?.close();
		await daemon?.stop();
		await llm.stop();
		rmSync(dir, { recursive: true, force: true });
	}
}, 60_000);
