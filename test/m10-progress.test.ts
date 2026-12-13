// M10: a task says where it stands, with the progress tool, in one line the ledger keeps
// and nobody is woken for.

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderServerMessage, type TaskEntryView, type TaskView } from "../src/channel.ts";
import type { Config } from "../src/config.ts";
import { type Daemon, startDaemon } from "../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../src/front-prompt.ts";
import { HANDOFF_WRITER_PROMPT } from "../src/handoff.ts";
import { Ledger, MAX_PROGRESS_CHARS, progressLine } from "../src/ledger.ts";
import { conversationOf, type FakeLlm, type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "./support/fake-llm.ts";
import { channelToken, testConfig, waitFor } from "./support/harness.ts";

setDefaultTimeout(45_000);

let llm: FakeLlm;
let dataDir: string;
let daemon: Daemon | undefined;

beforeEach(() => {
	llm = startFakeLlm();
	dataDir = mkdtempSync(join(tmpdir(), "cutiepi-test-"));
	daemon = undefined;
});

afterEach(async () => {
	await daemon?.stop();
	await llm.stop();
	rmSync(dataDir, { recursive: true, force: true });
});

async function start(limits: Partial<Config["limits"]> = {}) {
	daemon = await startDaemon(testConfig(dataDir, llm, limits));
	return daemon;
}
const base = () => `http://127.0.0.1:${(daemon as Daemon).port}`;

async function api(path: string, options: { method?: string; json?: unknown } = {}) {
	const response = await fetch(`${base()}/api/v1${path}`, {
		method: options.method ?? (options.json === undefined ? "GET" : "POST"),
		headers: { authorization: `Bearer ${channelToken(dataDir)}`, ...(options.json === undefined ? {} : { "content-type": "application/json" }) },
		...(options.json === undefined ? {} : { body: JSON.stringify(options.json) }),
	});
	return { status: response.status, body: (await response.json()) as Record<string, any> };
}
const conversation = async (taskId: string) => (await api(`/tasks/${taskId}/messages`)).body as { entries: TaskEntryView[]; task: Record<string, any> };

const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
const frontRequests = () => llm.requests.filter(isFront);
const call = (name: string, args: Record<string, unknown>, extra: Partial<FakeReply> = {}): FakeReply => ({ toolCalls: [{ name, args }], ...extra });
const taskOf = (request: RecordedRequest) => /<task id="(t\d+)">/.exec(conversationOf(request)[0]?.[1] ?? "")?.[1] ?? "?";
const toolResults = (request: RecordedRequest) => conversationOf(request).filter(([role]) => role === "tool").length;
const workerRequests = (taskId: string) => llm.requests.filter((r) => !isFront(r) && taskOf(r) === taskId);

interface Turn {
	last: { role: string; text: string };
	request: RecordedRequest;
	taskId: string;
	step: number;
}

/**
 * The front delegates each user message, except one that starts with "MESSAGE t<n>:", which it
 * writes to that task with the message tool. Background sessions follow `worker`.
 */
function script(worker: (turn: Turn) => FakeReply | undefined, front?: (last: { role: string; text: string }) => FakeReply | undefined) {
	llm.setResponder((request) => {
		const last = lastMessageOf(request);
		if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) return { text: "TITLE: Talk\n\n## Decisions\n- Talked [m1-m2]" };
		if (isFront(request)) {
			const own = front?.(last);
			if (own) return own;
			const toTask = /^MESSAGE (t\d+): ([\s\S]*)$/.exec(last.role === "user" ? last.text : "");
			if (toTask) return call("message", { taskId: toTask[1], text: toTask[2] });
			if (last.text.includes('type="question"')) return { text: "FRONT: the task has a question." };
			if (last.text.includes("<peer_message")) return { text: "FRONT: a task finished." };
			if (last.role === "tool") return { text: "FRONT: done." };
			return call("delegate", { brief: `Brief: ${last.text}` });
		}
		const reply = worker({ last, request, taskId: taskOf(request), step: toolResults(request) });
		if (!reply) throw new Error(`no scripted reply for the worker: ${JSON.stringify(last)}`);
		return reply;
	});
}

async function delegate(text: string): Promise<string> {
	const before = (daemon as Daemon).ledger.list().length;
	await api("/messages", { json: { text } });
	await waitFor(() => (daemon as Daemon).ledger.list().length > before, "a task to start");
	return (daemon as Daemon).ledger.list()[before]?.id as string;
}
const statusOf = (taskId: string) => (daemon as Daemon).ledger.get(taskId)?.status;

test("a task's progress note shows in tasks, in /tasks and in the API, wakes nobody, and is cleared when the task closes", async () => {
	const long = `Reading   the\ninvoices,\tone by one: ${"x".repeat(400)}`;
	script(({ step }) => {
		if (step === 0) return call("progress", { note: long });
		if (step === 1) return call("bash", { command: "sleep 0.8" });
		return call("report", { summary: "All read." });
	});
	const d = await start();
	const taskId = await delegate("Read the invoices.");
	await waitFor(() => d.ledger.get(taskId)?.progress !== undefined, "the progress note");
	// The front session finishes the turn in which it delegated; the task sleeps meanwhile.
	await waitFor(() => !d.frontBusy, "the front session to rest");
	const frontBefore = frontRequests().length;

	const progress = d.ledger.get(taskId)?.progress as { text: string; at: string };
	expect(progress.text).toBe(progressLine(long));
	expect(progress.text).toHaveLength(MAX_PROGRESS_CHARS);
	expect(progress.text.startsWith("Reading the invoices, one by one: xxx")).toBe(true);
	expect(progress.text).not.toMatch(/\s{2}|\n|\t/);
	expect(Number.isNaN(Date.parse(progress.at))).toBe(false);

	expect(d.supervisor.describeTasks(d.frontSessionId)).toContain(`Progress (${progress.at}): ${progress.text}`);
	const tasks = (await api("/tasks")).body.tasks as TaskView[];
	expect(tasks.find((task) => task.id === taskId)?.progress).toEqual(progress);
	expect((await api(`/tasks/${taskId}`)).body.task.progress).toEqual(progress);
	expect((await conversation(taskId)).task.progress).toEqual(progress);
	expect(renderServerMessage({ type: "tasks", tasks })).toContain(`\n  now: ${progress.text}`);

	// The session saw its own note, and nothing more went anywhere.
	await waitFor(() => statusOf(taskId) === "done", "the task to finish");
	await waitFor(() => frontRequests().length > frontBefore, "the result to reach the front session");
	// The first request the front session made since the note is the one the result caused.
	const woken = frontRequests().slice(frontBefore);
	expect(lastMessageOf(woken[0] as RecordedRequest).text).toContain('type="result"');
	expect(frontRequests().some((r) => conversationOf(r).some(([, text]) => text.includes("Reading the invoices")))).toBe(false);

	expect(d.ledger.get(taskId)?.progress).toBeUndefined();
	expect(((await api("/tasks")).body.tasks as TaskView[]).find((task) => task.id === taskId)).not.toHaveProperty("progress");
	expect(d.supervisor.describeTasks(d.frontSessionId)).not.toContain("Progress");
});

test("progress is refused for a session with no running task, and the ledger keeps one short line", () => {
	expect(progressLine("  one\n two  ")).toBe("one two");
	expect(progressLine("y".repeat(500))).toBe(`${"y".repeat(MAX_PROGRESS_CHARS - 3)}...`);
	const ledger = new Ledger(join(dataDir, "ledger.json"));
	ledger.createTask({ id: "t1", requester: "front", assignee: "s1", brief: "b", resultPath: "/r" });
	expect(ledger.setProgress("t1", "Step 1 of 3")).toBe("Step 1 of 3");
	expect(ledger.get("t1")?.progress?.text).toBe("Step 1 of 3");
	ledger.finish("t1", { status: "done", summary: "ok" });
	expect(ledger.get("t1")?.progress).toBeUndefined();
	expect(ledger.setProgress("t1", "too late")).toBeUndefined();
	expect(ledger.get("t1")?.progress).toBeUndefined();
});

test("the progress tool refuses a caller with no running task", async () => {
	script(({ step }) => (step === 0 ? call("progress", { note: "   " }) : call("report", { summary: "ok" })));
	const d = await start();
	expect(() => d.supervisor.progress(d.frontSessionId, "Thinking.")).toThrow("only available while you are working on a delegated task");
	const taskId = await delegate("Do it.");
	await waitFor(() => statusOf(taskId) === "done", "the task to finish");
	// An empty note is refused too, and stores nothing.
	const wire = conversationOf(workerRequests(taskId)[1] as RecordedRequest);
	expect(wire.at(-1)?.[1]).toContain("The progress note is empty.");
	expect(() => d.supervisor.progress(d.ledger.get(taskId)?.assignee as string, "After the end.")).toThrow("only available");
});
