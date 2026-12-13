// Unit tests for the memory modules. The index test runs the real zg binary.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { HandoffStore, normaliseHandoffText, writeHandoff } from "../src/handoff.ts";
import { Notes, StaleNotesError } from "../src/notes.ts";
import { buildFrontPrompt, type RotationInputs, type RotationPolicy, rotationReason } from "../src/rotation.ts";
import { contentWords, createZgIndex, parseZgOutput, renderClaimsView, renderMessagesView } from "../src/history-index.ts";
import { findTranscriptFile, loadTranscript, recentTurns } from "../src/transcript.ts";

// Searching runs the real zg binary, which loads an embedding model: seconds, not milliseconds.
setDefaultTimeout(60_000);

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

test("the search model is a setting, and only models that run on this machine are accepted", () => {
	const env = { OPENAI_BASE_URL: "http://localhost/v1", OPENAI_API_KEY: "k", CUTIEPI_MODEL: "m" };
	expect(loadConfig(env).searchModel).toBe("local/multilingual-e5-small");
	expect(loadConfig({ ...env, CUTIEPI_SEARCH_MODEL: "local/qwen3-embedding-0.6b" }).searchModel).toBe("local/qwen3-embedding-0.6b");
	expect(() => loadConfig({ ...env, CUTIEPI_SEARCH_MODEL: "qwen/text-embedding-v4" })).toThrow("must be one of zg's local models");
	expect(() => loadConfig({ ...env, CUTIEPI_SEARCH_MODEL: "local/x --allow-remote" })).toThrow("must be one of zg's local models");
});

test("content words drop punctuation, one-letter words and words every conversation has", () => {
	expect(contentWords("Which tea did I order?")).toEqual(["tea", "order"]);
	expect(contentWords("好的，谢谢！")).toEqual([]);
	expect(contentWords("妈妈生日是哪天")).toEqual(["妈妈", "生日"]);
});

test("the search views put every claim and every message under its own heading", () => {
	const claim = { text: "Uses Postgres", session: "s1", from: 1, to: 2, created: "2026-01-01T00:00:00.000Z", title: "Database" };
	expect(renderClaimsView("Database  choice", [claim, { ...claim, text: "# not a heading" }])).toBe(
		"# Database choice\n\n## c1\n\nUses Postgres\n\n## c2\n\n\\# not a heading\n",
	);
	const view = renderMessagesView({
		sessionId: "s1",
		file: "",
		startedAt: "",
		messages: [
			{ n: 1, role: "user", text: "look:\n```\n## inside\n---", time: "" },
			{ n: 2, role: "memory", text: "<recall>old</recall>", time: "" },
			{ n: 3, role: "assistant", text: "ok", time: "" },
		],
	});
	// Nothing in a message can open a heading or a code block, and injected memory is left out.
	expect(view).toBe("# Session s1\n\n## m1 user\n\nlook:\n\\```\n\\## inside\n\\---\n\n## m3 assistant\n\nok\n");
});

test("zg output is read into path, heading and score", () => {
	const trace = (bm25: number, final: number) =>
		`trace: ${JSON.stringify({ recall: [{ path: "fts", score: bm25 }, { path: "vector", score: 0.7 }], ranking: { score: final } })}`;
	const output = [
		"#1 claims/abc.md:5-7",
		"heading: c2",
		"heading_level: 2",
		"  5: ## c2",
		"score: 1.0000",
		trace(3.5, 1),
		"",
		"#2 messages/abc.md:1-1",
		"heading: Session abc",
		trace(0.2, 0.4),
	].join("\n");
	expect(parseZgOutput(output, "exact")).toEqual([
		{ path: "claims/abc.md", heading: "c2", score: 3.5 },
		{ path: "messages/abc.md", heading: "Session abc", score: 0.2 },
	]);
	expect(parseZgOutput(output, "hybrid").map((hit) => hit.score)).toEqual([1, 0.4]);
	expect(parseZgOutput("No matches.\n", "exact")).toEqual([]);
});

test("the index finds claims and raw messages with zg and maps them back to pointers", async () => {
	const sessionsDir = join(dir, "sessions");
	mkdirSync(sessionsDir);
	const line = (entry: object) => `${JSON.stringify(entry)}\n`;
	const transcript = (id: string, texts: string[]) =>
		writeFileSync(
			join(sessionsDir, `2026-01-01T00-00-00_${id}.jsonl`),
			line({ type: "session", id, timestamp: "2026-01-01T00:00:00Z" }) +
				texts.map((text) => line({ type: "message", timestamp: "t", message: { role: "user", content: text } })).join(""),
		);
	transcript("aaaa", ["Let's use Postgres for the ledger.", "The staging database listens on port 5433."]);
	transcript("bbbb", ["妈妈的生日是十月十二号，要提前订蛋糕。"]);
	const handoffs = new HandoffStore(join(dir, "handoffs"));
	const save = (session: string, title: string, body: string) =>
		handoffs.save({ session, transcript: "", created: "2026-01-02T00:00:00.000Z", messages: 2, title, body });
	save("aaaa", "Database", "- The ledger will be stored in Postgres. [m1]\n- The staging database listens on port 5433. [m2]");
	save("bbbb", "家里的事", "- 妈妈的生日是十月十二号。 [m1]");
	const index = createZgIndex({ dir: join(dir, "search"), sessionsDir, handoffs });

	// exact: ranked by shared words, as claims with their pointers.
	const exact = await index.search("staging port", { mode: "exact", kind: "claim", limit: 5, upToDate: true });
	const best = exact.toSorted((a, b) => b.score - a.score)[0];
	expect(best).toMatchObject({ kind: "claim", claim: { session: "aaaa", from: 2, to: 2, text: "The staging database listens on port 5433." } });
	// Words that occur nowhere can still come back from zg, with scores far below a real match.
	expect(best?.score).toBeGreaterThan(1);
	expect((await index.search("zebra crossing", { mode: "exact", limit: 5, upToDate: true })).every((hit) => hit.score < 0.5)).toBe(true);
	expect(await index.search("?!", { mode: "exact", limit: 5, upToDate: true })).toEqual([]);

	// Chinese is cut into words by zg, so a two-character word inside a sentence matches.
	const chinese = await index.search("生日", { mode: "exact", kind: "message", limit: 5, upToDate: true });
	expect(chinese).toHaveLength(1);
	expect(chinese[0]).toMatchObject({ kind: "message", session: "bbbb", message: { n: 1 } });

	// hybrid: claims and messages together, and a session can be left out.
	const hybrid = await index.search("which port does staging use", { mode: "hybrid", limit: 3, upToDate: true });
	expect(hybrid.slice(0, 2).map((hit) => (hit.kind === "claim" ? `claim m${hit.claim.from}` : `message m${hit.message.n}`)).sort()).toEqual([
		"claim m2",
		"message m2",
	]);
	const without = await index.search("which port does staging use", { mode: "hybrid", limit: 5, excludeSessions: ["aaaa"], upToDate: true });
	expect(without.length).toBeGreaterThan(0);
	expect(without.every((hit) => (hit.kind === "claim" ? hit.claim.session : hit.session) === "bbbb")).toBe(true);

	// A search that must not wait uses the index as it is: the new file is not in it yet.
	await Bun.sleep(20);
	transcript("dddd", ["The piano tuner comes on Monday."]);
	const stale = await index.search("piano tuner", { mode: "exact", kind: "message", limit: 5, upToDate: false });
	expect(stale.some((hit) => hit.kind === "message" && hit.session === "dddd")).toBe(false);

	// Another model: the index is rebuilt with it on the next update, and search still works.
	const other = createZgIndex({ dir: join(dir, "search"), sessionsDir, handoffs, embedding: "local/bekko-256-int8" });
	expect(readFileSync(join(dir, "search", "embedding-model"), "utf8").trim()).toBe("local/multilingual-e5-small");
	const rebuilt = await other.search("which port does staging use", { mode: "hybrid", limit: 3, upToDate: true });
	expect(readFileSync(join(dir, "search", "embedding-model"), "utf8").trim()).toBe("local/bekko-256-int8");
	expect(readFileSync(join(dir, "search", ".zvec-grep", "manifest.json"), "utf8")).toContain("bekko-256-int8");
	expect(rebuilt.some((hit) => hit.kind === "claim" && hit.claim.from === 2)).toBe(true);

	// A message added later is found after the next search brings the views up to date.
	await Bun.sleep(20);
	transcript("cccc", ["The bike repair is booked for Friday."]);
	const later = await index.search("bike repair", { mode: "exact", kind: "message", limit: 5, upToDate: true });
	expect(later[0]).toMatchObject({ kind: "message", session: "cccc", message: { n: 1 } });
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

const policy: RotationPolicy = { atTokens: 1000, hardAtTokens: 9000, quietMs: 60_000, idleMs: 3_600_000, nightlyHour: 4 };
const at = (iso: string) => new Date(iso);
function inputs(overrides: Partial<RotationInputs>): RotationInputs {
	return {
		now: at("2026-12-12T12:00:00"),
		contextTokens: 100,
		frontBusy: false,
		lastActivityAt: at("2026-12-12T11:50:00"),
		sessionStartedAt: at("2026-12-12T09:00:00"),
		userTurns: 3,
		...overrides,
	};
}

test("rotation waits for a quiet moment and never cuts off a turn; the hard ceiling waits only for the turn", () => {
	const full = { contextTokens: 5000 };
	expect(rotationReason(policy, inputs(full))).toBe("tokens");
	expect(rotationReason(policy, inputs({ ...full, lastActivityAt: at("2026-12-12T11:59:30") }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...full, frontBusy: true }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...full, userTurns: 0 }))).toBeUndefined();

	// At the ceiling the quiet period is not waited for, a turn and an empty session still are.
	const brimming = { contextTokens: 9000, lastActivityAt: at("2026-12-12T11:59:59") };
	expect(rotationReason(policy, inputs(brimming))).toBe("ceiling");
	expect(rotationReason(policy, inputs({ ...brimming, frontBusy: true }))).toBeUndefined();
	expect(rotationReason(policy, inputs({ ...brimming, userTurns: 0 }))).toBeUndefined();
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
