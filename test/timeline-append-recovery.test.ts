import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Timeline } from "../src/timeline.ts";

const diskAppend = fs.appendFileSync;
const outboxEntry = { role: "assistant", text: "导出完成：工作总结 📝", key: "outbox-2" } as const;
const nextEntry = { role: "assistant", text: "A different update.", key: "outbox-3" } as const;

function withTimeline(run: (file: string, timeline: Timeline) => void): void {
	const dir = fs.mkdtempSync(join(tmpdir(), "cutiepi-append-"));
	try {
		const file = join(dir, "timeline.jsonl");
		run(file, new Timeline(file, () => new Date("2026-12-12T10:00:00Z")));
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

function interruptedWrite(bytesToOmit: number, writePrefix = true) {
	return spyOn(fs, "appendFileSync").mockImplementationOnce((file, data, options) => {
		const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
		if (writePrefix) diskAppend(file, bytes.subarray(0, bytes.length - bytesToOmit), options);
		throw Object.assign(new Error("fixture disk full during append"), { code: "ENOSPC" });
	});
}

for (const sameKey of [true, false]) {
	for (const omitNewline of [true, false]) {
		test(`a complete interrupted append is recovered exactly once (sameKey=${sameKey}, omitNewline=${omitNewline})`, () => {
			withTimeline((file, timeline) => {
				timeline.append({ role: "assistant", text: "Précédent", key: "outbox-1" });
				const interrupt = interruptedWrite(omitNewline ? 1 : 0);
				try {
					expect(() => timeline.append(outboxEntry)).toThrow("fixture disk full");
				} finally {
					interrupt.mockRestore();
				}
				const next = timeline.append(sameKey ? outboxEntry : nextEntry);
				const history = new Timeline(file).page({ limit: 10 }).entries;
				expect(history.map(({ id }) => id)).toEqual(sameKey ? [1, 2] : [1, 2, 3]);
				expect(history[1]).toMatchObject(outboxEntry);
				expect(next.id).toBe(sameKey ? 2 : 3);
			});
		});
	}
}

test("a transient failure reading the uncertain bytes cannot allocate an ID or lose the retry", () => {
	withTimeline((file, timeline) => {
		const prior = { role: "assistant", text: "Existing update", key: "outbox-1" } as const;
		timeline.append(prior);
		const interrupt = interruptedWrite(0);
		try {
			expect(() => timeline.append(outboxEntry)).toThrow("fixture disk full");
		} finally {
			interrupt.mockRestore();
		}
		const unreadable = spyOn(fs, "readSync").mockImplementationOnce(() => {
			throw Object.assign(new Error("fixture could not read the tail"), { code: "EIO" });
		});
		try {
			// Even this unrelated duplicate must not hide the uncertain write.
			expect(() => timeline.append(prior)).toThrow("fixture could not read");
		} finally {
			unreadable.mockRestore();
		}
		expect(timeline.append(nextEntry).id).toBe(3);
		expect(new Timeline(file).page({ limit: 10 }).entries.map(({ id }) => id)).toEqual([1, 2, 3]);
	});
});

test("unrecognized bytes after the last append do not trigger another write", () => {
	withTimeline((file, timeline) => {
		timeline.append({ role: "assistant", text: "Existing update", key: "outbox-1" });
		const interrupt = interruptedWrite(0, false);
		try {
			expect(() => timeline.append(outboxEntry)).toThrow("fixture disk full");
		} finally {
			interrupt.mockRestore();
		}
		diskAppend(file, "unexpected");
		const saved = fs.readFileSync(file);
		expect(() => timeline.append(nextEntry)).toThrow("Timeline changed");
		expect(fs.readFileSync(file)).toEqual(saved);
	});
});

test("a partial record after a separator never consumes an ID", () => {
	withTimeline((file, _timeline) => {
		const prior = { id: 1, at: "2026-12-12T10:00:00Z", role: "assistant", text: "已有记录" };
		fs.writeFileSync(file, JSON.stringify(prior));
		const timeline = new Timeline(file);
		const partial = interruptedWrite(12);
		try {
			expect(() => timeline.append(outboxEntry)).toThrow("fixture disk full");
		} finally {
			partial.mockRestore();
		}
		expect(timeline.append(outboxEntry).id).toBe(2);
		const history = new Timeline(file).page({ limit: 10 }).entries;
		expect(history.map(({ id }) => id)).toEqual([1, 2]);
		expect(history[1]).toMatchObject(outboxEntry);
	});
});

test("a first interrupted write that never created the file can be retried", () => {
	withTimeline((file, timeline) => {
		const interrupt = interruptedWrite(0, false);
		try {
			expect(() => timeline.append(outboxEntry)).toThrow("fixture disk full");
		} finally {
			interrupt.mockRestore();
		}
		expect(fs.existsSync(file)).toBe(false);
		expect(timeline.append(outboxEntry).id).toBe(1);
		expect(new Timeline(file).page({ limit: 10 }).entries[0]).toMatchObject(outboxEntry);
	});
});
