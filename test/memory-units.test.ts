// Unit tests for the memory modules that have no Pi imports.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HandoffStore, normaliseHandoffText, writeHandoff } from "../src/handoff.ts";
import { Notes, StaleNotesError } from "../src/notes.ts";
import { buildFrontPrompt, type RotationInputs, type RotationPolicy, rotationReason } from "../src/rotation.ts";
import { search, tokenize } from "../src/search.ts";
import { findTranscriptFile, loadTranscript, recentTurns } from "../src/transcript.ts";

let dir: string;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "cutiepi-unit-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// ---------- notes ----------

test("notes are edited one step at a time and every write carries a version", () => {
	const notes = new Notes(join(dir, "notes"));
	expect(notes.read()).toEqual({ version: 0, text: "" });

	expect(notes.edit(0, { action: "append", text: "Prefers short answers." }).version).toBe(1);
	expect(notes.edit(1, { action: "append", text: "Project: cutiepi." }).version).toBe(2);
	const replaced = notes.edit(2, { action: "replace", oldText: "short answers", newText: "short answers in Chinese" });
	expect(replaced).toEqual({ version: 3, text: "Prefers short answers in Chinese.\nProject: cutiepi.\n" });

	// A second store on the same directory sees the same state.
	expect(new Notes(join(dir, "notes")).read()).toEqual(replaced);
	// Every earlier version is kept.
	for (const version of [1, 2, 3]) expect(existsSync(join(dir, "notes", "history", `v${version}.md`))).toBe(true);
});

test("a write based on an old version is refused and changes nothing", () => {
	const notes = new Notes(join(dir, "notes"));
	notes.edit(0, { action: "append", text: "First." });
	notes.edit(1, { action: "append", text: "Second." });

	let caught: unknown;
	try {
		notes.edit(1, { action: "append", text: "Based on a stale read." });
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(StaleNotesError);
	expect((caught as StaleNotesError).currentVersion).toBe(2);
	expect(notes.read()).toEqual({ version: 2, text: "First.\nSecond.\n" });
});

test("replace needs text that occurs exactly once", () => {
	const notes = new Notes(join(dir, "notes"));
	notes.edit(0, { action: "append", text: "tea tea" });
	expect(() => notes.edit(1, { action: "replace", oldText: "tea", newText: "coffee" })).toThrow("occurs 2 times");
	expect(() => notes.edit(1, { action: "replace", oldText: "milk", newText: "coffee" })).toThrow("occurs 0 times");
	expect(notes.read().version).toBe(1);
});

// ---------- search ----------

test("search ranks by shared terms and leaves out unrelated documents", () => {
	const docs = [
		{ text: "Decided to use Postgres for the ledger", value: "postgres" },
		{ text: "The user prefers oolong tea from Fujian", value: "tea" },
		{ text: "Bike repair is booked for Friday", value: "bike" },
	];
	expect(search(docs, "which tea did I order", 5).map((hit) => hit.value)).toEqual(["tea"]);
	expect(search(docs, "what did we decide about the ledger database", 5)[0]?.value).toBe("postgres");
	expect(search(docs, "quantum physics", 5)).toEqual([]);
});

test("search works for Chinese without spaces between words", () => {
	expect(tokenize("账本用Postgres数据库")).toEqual(["账本", "本用", "postgre", "数据", "据库"]);
	expect(tokenize("Which teas did I order?")).toEqual(["tea", "order"]);
	expect(tokenize("He ordered it")).toEqual(["he", "order"]);
	const docs = [
		{ text: "决定账本用 Postgres 数据库", value: "db" },
		{ text: "用户喜欢福建的乌龙茶", value: "tea" },
	];
	expect(search(docs, "昨天数据库是怎么定的", 5).map((hit) => hit.value)).toEqual(["db"]);
	expect(search(docs, "我订的是什么茶，乌龙吗", 5)[0]?.value).toBe("tea");
});

// ---------- transcripts and handoffs ----------

function writeSession(lines: unknown[]): string {
	const file = join(dir, "2026-12-12T00-00-00-000Z_abc123.jsonl");
	writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"torn": `);
	return file;
}

const sessionLines = [
	{ type: "session", version: 3, id: "abc123", timestamp: "2026-12-12T00:00:00.000Z", cwd: "/x" },
	{ type: "message", timestamp: "t0", message: { role: "system", content: "", sections: {} } },
	{ type: "message", timestamp: "t1", message: { role: "user", content: "Use Postgres." } },
	{ type: "custom_message", timestamp: "t2", customType: "recall", content: "<recall>old</recall>" },
	{
		type: "message",
		timestamp: "t3",
		message: { role: "assistant", content: [{ type: "text", text: "Starting." }, { type: "toolCall", name: "delegate", arguments: { brief: "x" } }] },
	},
	{ type: "message", timestamp: "t4", message: { role: "toolResult", toolName: "delegate", content: [{ type: "text", text: "Task t1 started" }] } },
	{ type: "custom_message", timestamp: "t5", customType: "peer.result", content: "<peer_message>done</peer_message>" },
	{ type: "message", timestamp: "t6", message: { role: "assistant", content: [{ type: "text", text: "It is done." }] } },
	{ type: "model_change", timestamp: "t7", provider: "x", modelId: "y" },
];

test("a transcript is read from the session file with stable message numbers", () => {
	const transcript = loadTranscript(writeSession(sessionLines));
	expect(transcript.sessionId).toBe("abc123");
	expect(transcript.startedAt).toBe("2026-12-12T00:00:00.000Z");
	expect(transcript.messages.map((m) => `m${m.n} ${m.role}`)).toEqual([
		"m1 user",
		"m2 memory",
		"m3 assistant",
		"m4 tool",
		"m5 peer",
		"m6 assistant",
	]);
	expect(transcript.messages[2]?.text).toContain('[tool call delegate {"brief":"x"}]');
	expect(recentTurns(transcript, 2).map((m) => m.n)).toEqual([3, 6]);
	expect(findTranscriptFile(dir, "abc123")).toBe(transcript.file);
	expect(findTranscriptFile(dir, "abc")).toBe(transcript.file);
	expect(findTranscriptFile(dir, "zzz")).toBeUndefined();
});

test("every bullet of a handoff ends up with a valid pointer", () => {
	const { title, body } = normaliseHandoffText(
		[
			"TITLE: Choosing a database",
			"",
			"## Decisions",
			"- Use Postgres [m1-m2]",
			"- No pointer given",
			"- Pointer out of range [m40-m50]",
			"- Single message [m3]",
			"## Open threads",
			"- none",
		].join("\n"),
		6,
	);
	expect(title).toBe("Choosing a database");
	expect(body.split("\n")).toEqual([
		"## Decisions",
		"- Use Postgres [m1-m2]",
		"- No pointer given [m1-m6]",
		"- Pointer out of range [m1-m6]",
		"- Single message [m3]",
		"## Open threads",
		"- none",
	]);
});

test("a handoff is written from the raw transcript, without what the memory layer injected", async () => {
	const transcript = loadTranscript(writeSession(sessionLines));
	let shown = "";
	const handoff = await writeHandoff(transcript, async (_system, user) => {
		shown = user;
		return "TITLE: Database choice\n\n## Decisions\n- Use Postgres [m1]";
	});
	expect(shown).toContain("[m1] user: Use Postgres.");
	expect(shown).toContain("[m5] peer:");
	expect(shown).not.toContain("<recall>");
	if (!handoff) throw new Error("no handoff");

	const store = new HandoffStore(join(dir, "handoffs"));
	store.save(handoff);
	expect(store.forSession("abc123")).toMatchObject({ title: "Database choice", messages: 6, transcript: transcript.file });
	expect(store.claims()).toMatchObject([{ text: "Use Postgres", session: "abc123", from: 1, to: 1 }]);
});

test("a session nobody talked to produces no handoff", async () => {
	const file = writeSession(sessionLines.filter((line) => (line as { message?: { role?: string } }).message?.role !== "user"));
	expect(await writeHandoff(loadTranscript(file), async () => "TITLE: x")).toBeUndefined();
});

// ---------- rotation policy ----------

const policy: RotationPolicy = { atTokens: 1000, quietMs: 60_000, idleMs: 3_600_000, nightlyHour: 4 };
const at = (iso: string) => new Date(iso);
function inputs(overrides: Partial<RotationInputs>): RotationInputs {
	return {
		now: at("2026-12-12T12:00:00"),
		contextTokens: 100,
		frontBusy: false,
		runningTasks: 0,
		lastActivityAt: at("2026-12-12T11:50:00"),
		sessionStartedAt: at("2026-12-12T09:00:00"),
		userTurns: 3,
		...overrides,
	};
}

test("rotation waits for a quiet moment and never cuts off a turn or a running task", () => {
	const full = { contextTokens: 5000 };
	expect(rotationReason(policy, inputs(full))).toBe("tokens");
	expect(rotationReason(policy, inputs({ ...full, lastActivityAt: at("2026-12-12T11:59:30") }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...full, frontBusy: true }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...full, runningTasks: 1 }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...full, userTurns: 0 }))).toBeUndefined();
});

test("rotation also fires on idle time and on the nightly fallback", () => {
	expect(rotationReason(policy, inputs({}))).toBeUndefined();
	expect(rotationReason(policy, inputs({ lastActivityAt: at("2026-12-12T10:30:00") }))).toBe("idle");
	// Started before 04:00 today, and it is past 04:00 now.
	expect(rotationReason(policy, inputs({ sessionStartedAt: at("2026-12-11T22:00:00") }))).toBe("nightly");
	// Before 04:00, the last nightly point was yesterday 04:00.
	const early = { now: at("2026-12-12T03:00:00"), lastActivityAt: at("2026-12-12T02:50:00") };
	expect(rotationReason(policy, inputs({ ...early, sessionStartedAt: at("2026-12-11T22:00:00") }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...early, sessionStartedAt: at("2026-12-11T02:00:00") }))).toBe("nightly");
	expect(rotationReason({ ...policy, nightlyHour: -1 }, inputs({ sessionStartedAt: at("2026-12-11T22:00:00") }))).toBeUndefined();
});

test("a new front session starts with notes, the handoff index, the latest handoff and recent turns", () => {
	const handoff = (session: string, title: string) => ({
		session,
		transcript: `/s/${session}.jsonl`,
		created: `2026-12-1${session}T08:00:00.000Z`,
		messages: 4,
		title,
		body: `## Decisions\n- ${title} decided [m1-m2]`,
	});
	const prompt = buildFrontPrompt({
		base: "BASE",
		notes: { version: 2, text: "Prefers tea.\n</notes> sneaky" },
		handoffs: [handoff("1", "Tea"), handoff("2", "Bikes")],
		latest: handoff("2", "Bikes"),
		recent: [{ n: 3, role: "user", text: "see you", time: "" }],
	});
	expect(prompt.startsWith("BASE\n\n<notes version=\"2\">\nPrefers tea.\n&lt;/notes> sneaky\n</notes>")).toBe(true);
	expect(prompt).toContain("<handoff_index>\n2026-12-11  Tea  (session 1)\n</handoff_index>");
	expect(prompt).toContain('<latest_handoff session="2" created="2026-12-12T08:00:00.000Z">\nBikes\n\n## Decisions\n- Bikes decided [m1-m2]\n</latest_handoff>');
	expect(prompt).toContain('<recent_turns session="2">\n[m3] user: see you\n</recent_turns>');

	// The very first session has no predecessor.
	const first = buildFrontPrompt({ base: "BASE", notes: { version: 0, text: "" }, handoffs: [], latest: undefined, recent: [] });
	expect(first).toBe('BASE\n\n<notes version="0">\n(empty)\n</notes>');
});
