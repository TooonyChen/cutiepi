import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TaskDetail } from "../src/channel.ts";
import { dataPaths } from "../src/config.ts";
import { startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { prepareTaskExports, snapshotTaskArtifacts } from "../src/task-artifacts.ts";
import { startFakeLlm, lastMessageOf, systemPromptOf } from "./support/fake-llm.ts";
import { channelToken, connect, testConfig, waitFor } from "./support/harness.ts";

test("a report publishes exact bytes to the authenticated task route, across restart and source changes", async () => {
	const root = mkdtempSync(join(tmpdir(), "cutiepi-artifacts-"));
	const llm = startFakeLlm();
	const config = testConfig(root, llm);
	// Serve an intentionally broad app folder to exercise exclusion of the hidden snapshots.
	const appDir = dataPaths(root).resultsDir;
	mkdirSync(appDir, { recursive: true });
	writeFileSync(join(appDir, "index.html"), "<!doctype html><title>fixture</title>");
	const bytes = Uint8Array.of(0, 0xff, 17, 13, 10, 0x89, 0x60);
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	let client: Awaited<ReturnType<typeof connect>> | undefined;
	try {
		llm.setResponder((request) => {
			const last = lastMessageOf(request);
			if (systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT)) {
				if (last.role === "tool") return { text: "Started." };
				if (last.text.startsWith("<peer_message")) return { text: "Done." };
				return { toolCalls: [{ name: "delegate", args: { brief: last.text } }] };
			}
			if (last.text.includes("No attachment")) {
				return { toolCalls: [{ name: "report", args: { summary: "Text only." } }] };
			}
			// The test writes the output on behalf of the scripted task, to the exact path it received.
			const exportPath = last.text.match(/write it to (.+?) and list its filename/)?.[1];
			if (!exportPath) throw new Error("The task was not told where to write deliverables.");
			writeFileSync(join(exportPath, "汇总.csv"), bytes);
			return { toolCalls: [{ name: "report", args: { summary: "Prepared a summary.", artifacts: ["汇总.csv"] } }] };
		});
		daemon = await startDaemon({ ...config, appDir });
		const token = channelToken(root);
		client = await connect(daemon.port, token);
		await client.say("Generate an attachment");
		await waitFor(() => daemon?.ledger.get("t1")?.status === "done", "artifact report to finish");
		await waitFor(() => !daemon?.frontBusy, "front session to finish");
		await client.say("No attachment");
		await waitFor(() => daemon?.ledger.get("t2")?.status === "done", "legacy report to finish");

		writeFileSync(join(appDir, ".exports", "t1", "汇总.csv"), "overwritten draft");
		client.close();
		await daemon.stop();
		const chromiumPath = Bun.env.CUTIEPI_ARTIFACT_CHROMIUM;
		const packagedApp = join(import.meta.dir, "..", "app", ".nsh", "out", "cutiepi");
		if (chromiumPath && !existsSync(join(packagedApp, "index.html"))) throw new Error("Package the web app before running the browser check.");
		daemon = await startDaemon({ ...config, appDir: chromiumPath ? packagedApp : appDir });
		const base = "http://127.0.0.1:" + daemon.port;
		const headers = { authorization: "Bearer " + token };
		const detail = await fetch(base + "/api/v1/tasks/t1", { headers }).then((r) => r.json()) as { task: TaskDetail };
		const file = detail.task.artifacts?.[0];
		expect(file).toEqual({ id: expect.any(String), name: "汇总.csv", size: bytes.length });
		const id = file?.id ?? "missing";
		const endpoint = base + "/api/v1/tasks/t1/artifacts/" + id;
		expect((await fetch(endpoint)).status).toBe(401);
		expect((await fetch(endpoint + "?token=" + encodeURIComponent(token))).status).toBe(401);
		expect((await fetch(endpoint, { headers: { ...headers, origin: "https://example.invalid" } })).status).toBe(403);
		expect((await fetch(base + "/api/v1/tasks/t2/artifacts/" + id, { headers })).status).toBe(404);
		expect((await fetch(base + "/.artifacts/t1/" + id)).status).toBe(404);

		const response = await fetch(endpoint, { headers });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/octet-stream");
		expect(response.headers.get("content-disposition")).toContain("attachment;");
		expect(response.headers.get("content-disposition")).toContain("filename*=UTF-8''%E6%B1%87%E6%80%BB.csv");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
		const legacy = await fetch(base + "/api/v1/tasks/t2", { headers }).then((r) => r.json()) as { task: TaskDetail };
		expect(legacy.task.artifacts).toBeUndefined();
		if (chromiumPath) {
			const { chromium } = await import("playwright-core");
			const browser = await chromium.launch({ executablePath: chromiumPath });
			try {
				const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true, locale: "en" });
				await page.goto(base + "/#task=t1");
				await page.getByRole("textbox", { name: /token/i }).fill(token, { timeout: 20_000 });
				await page.getByRole("button", { name: "Connect", exact: true }).click();
				const button = page.getByRole("button", { name: "Download 汇总.csv" });
				await button.waitFor({ timeout: 20_000 });
				const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), button.click()]);
				expect(download.suggestedFilename()).toBe("汇总.csv");
				expect(new Uint8Array(readFileSync(await download.path()))).toEqual(bytes);
			} finally {
				await browser.close();
			}
		}
	} finally {
		client?.close();
		await daemon?.stop();
		await llm.stop();
		rmSync(root, { recursive: true, force: true });
	}
}, 65_000);

test("publication refuses unsafe names, links, directories, tallies and partial batches", () => {
	const root = mkdtempSync(join(tmpdir(), "cutiepi-artifact-paths-"));
	try {
		const exports = prepareTaskExports(root, "t1");
		const unrelated = join(root, "unrelated.txt");
		writeFileSync(unrelated, "not a deliverable");
		writeFileSync(join(exports, "ok.csv"), "a,b");
		writeFileSync(join(exports, "huge.csv"), "");
		truncateSync(join(exports, "huge.csv"), 5 * 1024 * 1024 + 1);
		symlinkSync(unrelated, join(exports, "shortcut.csv"));
		linkSync(unrelated, join(exports, "hardlink.csv"));
		mkdirSync(join(exports, "folder"));
		const capture = (names: string[]) => snapshotTaskArtifacts(root, "t1", names, []);
		for (const file of ["../unrelated.txt", unrelated, "D:stream.csv", "a\\b.csv", "CON.txt", "shortcut.csv", "hardlink.csv", "folder", "huge.csv"]) {
			expect(() => capture([file])).toThrow();
		}
		expect(() => capture(["ok.csv", "missing.csv"])).toThrow();
		expect(() => capture(["ok.csv", "ok.csv"])).toThrow();
		expect(() => capture(["1", "2", "3", "4", "5", "6"])).toThrow();
		expect(existsSync(join(root, ".artifacts", "t1"))).toBe(true);
		expect(capture(["ok.csv"])).toEqual([{ id: expect.any(String), name: "ok.csv", size: 3 }]);

		symlinkSync(exports, join(root, ".exports", "t2"), "dir");
		expect(() => snapshotTaskArtifacts(root, "t2", ["ok.csv"], [])).toThrow();
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
