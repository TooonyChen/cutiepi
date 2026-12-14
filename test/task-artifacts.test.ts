import { expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TaskDetail } from "../src/channel.ts";
import { dataPaths } from "../src/config.ts";
import { startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { Ledger } from "../src/ledger.ts";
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

test("an unusable optional export directory does not prevent delegation or a text report", async () => {
	const root = mkdtempSync(join(tmpdir(), "cutiepi-optional-artifacts-"));
	const paths = dataPaths(root);
	const llm = startFakeLlm();
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	let client: Awaited<ReturnType<typeof connect>> | undefined;
	const logs: string[] = [];
	let firstPrompt = "", publicationFailed = false;
	try {
		mkdirSync(paths.resultsDir, { recursive: true });
		writeFileSync(join(paths.resultsDir, ".exports"), "a file blocks the export directory");
		llm.setResponder((request) => {
			const last = lastMessageOf(request);
			if (systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT)) {
				if (last.role === "tool") return { text: "Started." };
				if (last.text.startsWith("<peer_message")) return { text: "Done." };
				return { toolCalls: [{ name: "delegate", args: { brief: last.text } }] };
			}
			if (last.role === "tool") {
				publicationFailed = last.text.includes("Not a private task directory");
				return { toolCalls: [{ name: "report", args: { summary: "Text result still works." } }] };
			}
			firstPrompt = last.text;
			return { toolCalls: [{ name: "report", args: { summary: "Result", artifacts: ["unavailable.csv"] } }] };
		});
		daemon = await startDaemon(testConfig(root, llm), (line) => logs.push(line));
		client = await connect(daemon.port, channelToken(root));
		await client.say("Make a report");
		await waitFor(() => daemon?.ledger.get("t1")?.status === "done", "text report to finish");
		expect(firstPrompt).not.toContain("report.artifacts");
		expect(publicationFailed).toBe(true);
		expect(logs.some((line) => line.includes("task t1 export directory unavailable"))).toBe(true);
		expect(daemon.ledger.get("t1")?.artifacts).toBeUndefined();
		expect(readFileSync(join(paths.resultsDir, "t1.md"), "utf8")).toBe("Text result still works.\n");
	} finally {
		client?.close();
		await daemon?.stop();
		await llm.stop();
		rmSync(root, { recursive: true, force: true });
	}
});

test("a failed ledger commit rolls back publication, but a failed notification after commit keeps it", async () => {
	const root = mkdtempSync(join(tmpdir(), "cutiepi-artifact-commit-"));
	const paths = dataPaths(root);
	const llm = startFakeLlm();
	let daemon: Awaited<ReturnType<typeof startDaemon>> | undefined;
	let client: Awaited<ReturnType<typeof connect>> | undefined;
	const ledgerTemp = paths.ledgerFile + ".tmp";
	try {
		llm.setResponder((request) => {
			if (!systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT)) return { hang: true };
			if (lastMessageOf(request).role === "tool") return { text: "Started." };
			return { toolCalls: [{ name: "delegate", args: { brief: "Generate output." } }] };
		});
		daemon = await startDaemon(testConfig(root, llm));
		const running = daemon;
		const token = channelToken(root);
		client = await connect(daemon.port, token);
		await client.say("Generate output.");
		const task = daemon.ledger.get("t1");
		if (!task) throw new Error("Task was not delegated.");
		daemon.ledger.setProgress(task.id, "About to publish.");
		const before = structuredClone(task);
		const output = join(paths.resultsDir, ".exports", task.id, "output.csv");
		const snapshots = join(paths.resultsDir, ".artifacts", task.id);
		writeFileSync(output, "original");
		const report = () => running.supervisor.report(task.assignee, "Published.", "done", ["output.csv"]);
		mkdirSync(ledgerTemp); // Force the temp write to fail after the snapshot is written.
		expect(report).toThrow();
		expect(daemon.ledger.get(task.id)).toEqual(before);
		expect(new Ledger(paths.ledgerFile).get(task.id)).toEqual(before);
		expect(readdirSync(snapshots)).toEqual([]);
		rmdirSync(ledgerTemp);

		// Failure after the atomic ledger write must not be treated as a failed commit.
		const unregister = daemon.ledger.onChange((changed) => {
			if (changed.id === task.id && changed.status === "done") throw new Error("test notification failed");
		});
		try {
			expect(report).toThrow("test notification failed");
		} finally {
			unregister();
		}
		const committed = new Ledger(paths.ledgerFile).get(task.id);
		const id = committed?.artifacts?.[0]?.id;
		if (!id) throw new Error("The committed task did not have an artifact.");
		expect(committed?.status).toBe("done");
		expect(daemon.ledger.get(task.id)).toEqual(committed);
		expect(readdirSync(snapshots)).toEqual([id]);
		const response = await fetch("http://127.0.0.1:" + daemon.port + "/api/v1/tasks/" + task.id + "/artifacts/" + id, {
			headers: { authorization: "Bearer " + token },
		});
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("original");
	} finally {
		rmSync(ledgerTemp, { recursive: true, force: true });
		client?.close();
		await daemon?.stop();
		await llm.stop();
		rmSync(root, { recursive: true, force: true });
	}
});

test("the aggregate byte limit applies across reports and reopenings", () => {
	const root = mkdtempSync(join(tmpdir(), "cutiepi-artifact-budget-"));
	try {
		const file = join(root, "ledger.json");
		const ledger = new Ledger(file);
		const id = ledger.allocateTaskId();
		ledger.createTask({ id, requester: "front", assignee: "worker", brief: "Make deliverables.", resultPath: join(root, "result.md") });
		const exports = prepareTaskExports(root, id);
		const names = ["one.csv", "two.csv", "three.csv", "four.csv"];
		for (const name of names) {
			const path = join(exports, name);
			writeFileSync(path, "");
			truncateSync(path, 5 * 1024 * 1024);
		}
		const artifacts = snapshotTaskArtifacts(root, id, names, []);
		expect(ledger.finish(id, { status: "done", summary: "Files.", artifacts })).toBe(true);
		const resumed = new Ledger(file);
		expect(resumed.reopen(id, { anchor: 0, by: "person" })).toBe(true);
		const previous = resumed.get(id)?.artifacts ?? [];
		expect(previous).toEqual(artifacts);
		writeFileSync(join(exports, "extra.csv"), "x");
		expect(() => snapshotTaskArtifacts(root, id, ["extra.csv"], previous)).toThrow("20 MiB per task");
		expect(readdirSync(join(root, ".artifacts", id)).sort()).toEqual(artifacts.map(({ id: artifactId }) => artifactId).sort());
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
