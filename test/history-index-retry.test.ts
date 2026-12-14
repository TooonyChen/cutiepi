import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HandoffStore } from "../src/handoff.ts";
import { createZgIndex } from "../src/history-index.ts";

for (const restart of [false, true]) {
	test("an unsuccessful incremental history index is retried " + (restart ? "after restart" : "without a restart"), async () => {
		const dir = mkdtempSync(join(tmpdir(), "cutiepi-index-retry-"));
		try {
			const sessionsDir = join(dir, "sessions");
			const searchDir = join(dir, "search");
			mkdirSync(sessionsDir);
			const transcript = (id: string, text: string) => {
				const entries = [
					{ type: "session", id, timestamp: "2026-01-01T00:00:00Z" },
					{ type: "message", timestamp: "2026-01-01T00:00:01Z", message: { role: "user", content: text } },
				];
				writeFileSync(join(sessionsDir, "2026-01-01T00-00-00_" + id + ".jsonl"), entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
			};
			const open = () =>
				createZgIndex({
					dir: searchDir,
					sessionsDir,
					handoffs: new HandoffStore(join(dir, "handoffs")),
					bin: [process.execPath, "run", join(import.meta.dir, "support/fake-zg.ts")],
				});

			transcript("old", "The existing history.");
			const index = open();
			await index.refresh();

			const query = "new searchable text";
			transcript("new", query);
			const zgState = join(searchDir, ".zvec-grep");
			writeFileSync(join(zgState, "fail-once"), "");
			await expect(index.refresh()).rejects.toThrow("injected zg index failure");
			expect(readFileSync(join(searchDir, "messages/new.md"), "utf8")).toContain(query);
			expect(await index.search(query, { mode: "exact", limit: 5, upToDate: false })).toEqual([]);

			// No transcript or view has changed. An explicit search still needs to retry the update.
			const recovered = restart ? open() : index;
			expect(await recovered.search(query, { mode: "exact", limit: 5, upToDate: true })).toMatchObject([
				{ kind: "message", session: "new", message: { n: 1, text: query } },
			]);
			await recovered.refresh();
			expect(readFileSync(join(zgState, "attempts"), "utf8")).toBe("index\nindex\nindex\n");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
}
