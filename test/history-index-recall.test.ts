import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HandoffStore } from "../src/handoff.ts";
import { createZgIndex } from "../src/history-index.ts";
import { recall } from "../src/memory-tools.ts";
import { Notes } from "../src/notes.ts";

async function waitFor(path: string): Promise<void> {
	const deadline = performance.now() + 2_000;
	while (!existsSync(path)) {
		if (performance.now() >= deadline) throw new Error(`fixture did not reach ${path}`);
		await Bun.sleep(5);
	}
}

test("chat recall does not join the queue behind explicit indexing, but ordinary queries still search", async () => {
	const dir = mkdtempSync(join(tmpdir(), "cutiepi-recall-queue-"));
	const sessionsDir = join(dir, "sessions");
	const searchDir = join(dir, "search");
	const state = join(searchDir, ".zvec-grep");
	const queryGate = join(state, "hold-query");
	const queryHeld = join(state, "query-held");
	const indexGate = join(state, "hold-index");
	const indexHeld = join(state, "index-held");
	const index = createZgIndex({
		dir: searchDir,
		sessionsDir,
		handoffs: new HandoffStore(join(dir, "handoffs")),
		bin: [process.execPath, "run", join(import.meta.dir, "support/fake-zg.ts")],
	});
	const deps = { index, sessionsDir, notes: new Notes(join(dir, "notes")) };
	const active: Promise<unknown>[] = [];
	const saved = (id: string, text: string) => {
		const at = "2026-01-01T00:00:00Z";
		const entries = [
			{ type: "session", id, timestamp: at },
			{ type: "message", timestamp: at, message: { role: "user", content: text } },
		];
		writeFileSync(join(sessionsDir, `2026-01-01T00-00-00_${id}.jsonl`), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
	};
	const exact = { mode: "exact", limit: 5, upToDate: false } as const;
	try {
		mkdirSync(sessionsDir);
		saved("old", "older saved text");
		await index.refresh();

		writeFileSync(queryGate, "");
		const firstRead = index.search("older saved text", exact);
		active.push(firstRead);
		await waitFor(queryHeld);

		saved("new", "new searchable text");
		writeFileSync(indexGate, "");
		const explicit = index.search("new searchable text", { ...exact, mode: "hybrid", upToDate: true });
		active.push(explicit);
		const automatic = recall(deps, "new searchable text");
		active.push(automatic);
		// The first reader and the next indexer cannot finish until we let them go.
		// A recall that enqueues behind them cannot settle before this watchdog.
		expect(await Promise.race([automatic, Bun.sleep(250).then(() => "recall-queued")])).toEqual([]);
		expect(existsSync(indexHeld)).toBe(false);

		rmSync(queryGate);
		await waitFor(indexHeld);
		expect(await firstRead).toMatchObject([{ session: "old" }]);
		expect(await recall(deps, "new searchable text")).toEqual([]);

		rmSync(queryHeld);
		writeFileSync(queryGate, "");
		rmSync(indexGate);
		await waitFor(queryHeld); // The explicit search is a reader now, not an indexer.
		const secondRead = index.search("new searchable text", exact);
		active.push(secondRead);
		rmSync(queryGate);

		const matching = [{ kind: "message", session: "new", message: { text: "new searchable text" } }];
		expect(await explicit).toMatchObject(matching);
		expect(await secondRead).toMatchObject(matching);

		saved("later", "pending searchable text");
		writeFileSync(join(state, "fail-once"), "");
		await expect(index.search("pending searchable text", { ...exact, upToDate: true })).rejects.toThrow("injected zg index failure");
		// An unsuccessful explicit refresh also releases its reservation.
		expect(await index.search("new searchable text", exact)).toMatchObject(matching);
	} finally {
		rmSync(queryGate, { force: true });
		rmSync(indexGate, { force: true });
		await Promise.allSettled(active);
		await index.idle();
		rmSync(dir, { recursive: true, force: true });
	}
});
