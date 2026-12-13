// A cutiepi daemon to develop the app against: the real daemon in a temporary
// data directory, on a fixed port, answered by a scripted fake model. Run from
// the repository root:
//
//   bun run app/dev/daemon.ts [--port 4718] [--origin http://localhost:8766] [--app dir] [--browser]
//
// --app serves a web build of the app from the daemon itself, the way
// CUTIEPI_APP_DIR does (nsh package . --target web writes app/.nsh/out/cutiepi).
// --browser needs DEV_CAMOUFOX (the Camoufox executable) and DEV_VOXL (the voxl
// binary) in the environment.
//
// What the script does:
// - a plain message gets a short Markdown reply after a moment;
// - a message containing 任务 is delegated, and the background session reports;
// - a message containing 提问 is delegated, and the background session asks a
//   question and waits for the answer (answer it in the app to finish the task);
// - a message containing 长任务 is delegated to a background session that works
//   slowly: a few words, then five shell steps of about three seconds each (the first
//   prints markup, which the task's page shows as plain text), then it reports. A
//   message written to it on its page starts five more steps, so it can be steered;
//   one written to it once it has finished reopens it the same way;
// - with --browser, a message containing 浏览器 is delegated to a background
//   session that opens a local page in the real browser and then asks a question,
//   so the browser stays in its hands until the question is answered;
// - the handoff writer answers with a TITLE line and two points with pointers;
// - speech to text is set up with a scripted provider (test/support/fake-asr.ts, the Qwen
//   style) that answers every recording with the same transcript, so the app's microphone
//   works end to end; the log says the media type and size of each recording, nothing more.
// Two triggers and a few notes are seeded at start.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserConfig } from "../../src/browser.ts";
import { type Daemon, startDaemon } from "../../src/daemon.ts";
import { FRONT_SYSTEM_PROMPT } from "../../src/front-prompt.ts";
import { HANDOFF_WRITER_PROMPT } from "../../src/handoff.ts";
import { type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "../../test/support/fake-llm.ts";
import { startFakeAsr } from "../../test/support/fake-asr.ts";
import { channelToken, testConfig } from "../../test/support/harness.ts";

function flag(name: string): string | undefined {
	const i = process.argv.indexOf(`--${name}`);
	return i >= 0 ? process.argv[i + 1] : undefined;
}

const port = Number(flag("port") ?? "4718");
const origins = (flag("origin") ?? "http://localhost:8766,http://127.0.0.1:8766,http://localhost:5173")
	.split(",")
	.map((o) => o.trim())
	.filter(Boolean);
const withBrowser = process.argv.includes("--browser");
const appDir = flag("app");
const camoufox = process.env.DEV_CAMOUFOX;
const voxl = process.env.DEV_VOXL;
if (withBrowser && (!camoufox || !voxl)) {
	console.error("--browser needs DEV_CAMOUFOX and DEV_VOXL set to the Camoufox executable and the voxl binary");
	process.exit(1);
}

async function freePort(): Promise<number> {
	return new Promise((resolve) => {
		const server = createServer();
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			const p = typeof address === "object" && address ? address.port : 0;
			server.close(() => resolve(p));
		});
	});
}

const llm = startFakeLlm();
// What the fake endpoint says about its models, in the fields a real gateway uses.
llm.setModelList({
	object: "list",
	data: [
		{ id: "fake-chat", display_name: "Fake Chat", context_window: 200_000, max_output_tokens: 32_000, reasoning: true, reasoning_levels: ["low", "medium", "high", "ultra"] },
		{ id: "fake-chat-2", context_length: 128_000, max_output_tokens: 16_000, supported_reasoning_levels: [{ effort: "none" }, { effort: "low" }, { effort: "high" }] },
		{ id: "fake-small", max_input_tokens: 32_000, max_output_tokens: 4096, reasoning: false, reasoning_levels: [] },
	],
});
// The speech to text provider: one fixed transcript for every recording.
const ASR_KEY = "dev-asr-key";
const asr = startFakeAsr();
asr.requiredKey = ASR_KEY;
asr.reply = { text: "明天下午三点开会，提醒我带电脑。", language: "zh" };
let asrSeen = 0;
setInterval(() => {
	for (const request of asr.requests.slice(asrSeen)) {
		console.log(`[asr] ${request.path}: ${request.audioType ?? "?"}, ${request.audio?.length ?? 0} bytes${request.problems.length ? `, problems: ${request.problems.join("; ")}` : ""}`);
	}
	asrSeen = asr.requests.length;
}, 500);
const dataDir = mkdtempSync(join(tmpdir(), "cutiepi-dev-"));
let daemon: Daemon | undefined;

// A page for the browser task to open.
const site = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: () =>
		new Response(
			"<!doctype html><meta charset=utf-8><title>Example login</title><body style='font:16px sans-serif;padding:40px'><h1>登录</h1><p>用户名</p><input><p>密码</p><input type=password><p><button>登录</button></p>",
			{ headers: { "content-type": "text/html; charset=utf-8" } },
		),
});

const isFront = (request: RecordedRequest) => systemPromptOf(request).startsWith(FRONT_SYSTEM_PROMPT);
const call = (name: string, args: Record<string, unknown>, extra: Partial<FakeReply> = {}): FakeReply => ({
	toolCalls: [{ name, args }],
	...extra,
});

function resultPathIn(request: RecordedRequest): string | undefined {
	const messages = (request.body.messages ?? []) as Array<{ role: string; content: unknown }>;
	const first = messages.find((m) => m.role === "user");
	const text = typeof first?.content === "string" ? first.content : JSON.stringify(first?.content ?? "");
	return text.match(/Write the full result to this file: ([^\s"\\]+)/)?.[1];
}

/** The open question a user message answers, if any. */
function waitingQuestion(): string | undefined {
	for (const task of daemon?.ledger.list() ?? []) {
		if (task.status !== "running") continue;
		const open = task.questions.find((q) => q.answer === undefined);
		if (open) return open.id;
	}
	return undefined;
}

function briefOf(text: string): string {
	if (text.includes("浏览器")) return "查看 X 的提及通知：打开 X 的通知页，看看有没有人 @ 用户。";
	if (text.includes("长任务")) return "比较酒店：比较难波站附近三家酒店的价格和评价。";
	if (text.includes("提问")) return "订酒店：在大阪难波站附近找三晚的酒店，每晚不超过 800 元。";
	return "整理待办：把今天的待办整理成一张清单。";
}

const REPLY = (text: string) => `好的。关于「${text.slice(0, 24)}」，我的看法：

- **先说结论**：可以做，今天就能安排。
- 需要的话，我会把细节记到笔记里。

有其他要补充的吗？`;

function front(last: { role: string; text: string }): FakeReply {
	if (last.role === "user" && last.text.startsWith("<peer_message")) {
		if (last.text.includes('type="question"')) {
			const q = last.text.match(/<peer_message[^>]*>\s*([\s\S]*?)\s*<\/peer_message>/)?.[1] ?? "";
			return { text: `后台的任务想问你：${q.split("\n")[0]}` };
		}
		if (last.text.includes('status="failed"')) return { text: "这件事没做成，原因记在活动页里了。" };
		return { text: "做完了，详情在活动页里。" };
	}
	if (last.role === "tool") {
		if (last.text.includes("delivered")) return { text: "收到，已经转告后台。" };
		return { text: "好，我交给后台去做了，做完告诉你。" };
	}
	if (last.role === "user") {
		const question = waitingQuestion();
		if (question) return call("reply", { questionId: question, text: last.text });
		if (last.text.includes("任务") || last.text.includes("提问") || last.text.includes("长任务") || (withBrowser && last.text.includes("浏览器"))) {
			return call("delegate", { brief: briefOf(last.text) });
		}
		return { text: REPLY(last.text), delayMs: 600 };
	}
	return { text: "好。" };
}

/** How many tool results the session got since the last message that was not one. */
function stepsSinceLastWord(request: RecordedRequest): number {
	const messages = (request.body.messages ?? []) as Array<{ role: string }>;
	let steps = 0;
	for (let i = messages.length - 1; i >= 0; i--) {
		const role = messages[i]?.role;
		if (role === "tool") steps++;
		else if (role === "user") break;
	}
	return steps;
}

const SLOW_STEP_MS = 3000;

/** The slow task: a word, then five shell steps, then the report; a message from the person starts five more. */
function slowWorker(last: { role: string; text: string }, request: RecordedRequest): FakeReply {
	const shell = (command: string, text?: string): FakeReply => call("bash", { command }, { ...(text ? { text } : {}), delayMs: 400 });
	const sleep = `sleep ${SLOW_STEP_MS / 1000}`;
	if (last.role === "user") {
		const messages = (request.body.messages ?? []) as Array<{ role: string }>;
		const first = messages.filter((m) => m.role === "user").length <= 1;
		if (first) return shell(`${sleep}; echo '<b>酒店 A</b> 每晚 <a href="https://example.com/a">720 元</a> **加粗**'`, "先看第一家酒店的页面。");
		// The person's own message (or the runtime's reminder): answer it in a few words and go on.
		const said = last.text.replace(/<runtime_notice>[\s\S]*?<\/runtime_notice>/g, "").trim().slice(0, 40);
		return shell(`${sleep}; echo '按新的要求再看一遍'`, said ? `收到：${said}` : "接着做。");
	}
	if (last.role === "tool") {
		const steps = stepsSinceLastWord(request);
		if (steps < 5) return shell(`${sleep}; echo '酒店 ${String.fromCharCode(65 + steps)}: 每晚 ${700 + steps * 30} 元'`);
		return call("report", { summary: "比较完了：酒店 A 最便宜，每晚 720 元，评价也最好。" }, { delayMs: 400 });
	}
	return { text: "…" };
}

function worker(last: { role: string; text: string }, request: RecordedRequest): FakeReply {
	const task = JSON.stringify(request.body.messages ?? "");
	if (task.includes("比较酒店")) return slowWorker(last, request);
	const kind = task.includes("查看 X") ? "browser" : task.includes("订酒店") ? "ask" : "plain";
	if (last.role === "user") {
		if (kind === "browser") return call("mcp__browser__browser_navigate", { url: `http://127.0.0.1:${site.port}/` }, { delayMs: 800 });
		if (kind === "ask") return call("ask", { question: "要订带早餐的房间吗？" }, { delayMs: 800 });
		const path = resultPathIn(request);
		return path
			? call("write", { path, content: "# 清单\n- 回复 Mia\n- 交电费\n" }, { delayMs: 1500 })
			: call("report", { summary: "整理好了，一共 3 件事。" }, { delayMs: 1500 });
	}
	if (last.role === "tool") {
		// The page the browser opened: ask before going on, so the browser stays held.
		if (kind === "browser" && last.text.includes("Example login")) return call("ask", { question: "要现在登录 X 吗？" });
		if (kind === "plain") return call("report", { summary: "整理好了，一共 3 件事。" });
		// Anything else is the user's answer to the question.
		// The answer may come in an envelope (a person's answer does); report the words alone.
		const answer = last.text.replace(/<\/?[a-z_]+_message[^>]*>/g, "").trim();
		return call("report", { summary: `按你的回答办了：${answer.slice(0, 40)}` });
	}
	return { text: "…" };
}

llm.setResponder((request) => {
	if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) {
		return {
			text: "TITLE: 护照和体检\n\n## Facts and preferences\n- 护照 2027 年 3 月到期，打算 2 月去续办 [m1-m2]\n- 下周带爸妈去大阪，12 月 20 日出发 [m3-m4]",
		};
	}
	const last = lastMessageOf(request);
	return isFront(request) ? front(last) : worker(last, request);
});

const browser: BrowserConfig | undefined =
	withBrowser && camoufox && voxl
	? {
			executable: camoufox,
			voxl,
			display: 97,
			viewAddr: "127.0.0.1",
			viewPort: await freePort(),
			waitMs: 60_000,
			takeoverMaxMs: 900_000,
		}
	: undefined;

const config = {
	...testConfig(dataDir, llm, { taskTimeoutMs: 3_600_000, askTimeoutMs: 3_600_000 }),
	port,
	allowedOrigins: origins,
	...(appDir ? { appDir: resolve(appDir) } : {}),
	voice: { style: "qwen" as const, baseUrl: asr.url, apiKey: ASR_KEY, id: "qwen3-asr-flash" },
	...(browser ? { browser } : {}),
};

daemon = await startDaemon(config, (line) => console.log(`[daemon] ${line}`));
const token = channelToken(dataDir);
const base = `http://127.0.0.1:${daemon.port}`;
const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };

for (const [name, body] of [
	// Briefs as a model writes them. One has a title; the other shows the app's fallback.
	["osaka-flights", { kind: "cron", schedule: "0 8 * * *", title: "大阪机票降价", brief: "每天早上查一次上海到大阪 12 月 20 日的机票价格，比现在低才告诉用户。" }],
	["disk-space", { kind: "cron", schedule: "0 9 * * 1", brief: "每周一早上检查一次服务器的磁盘空间，少于 20 GB 就提醒用户清理。" }],
] as const) {
	const response = await fetch(`${base}/api/v1/triggers/${name}`, { method: "PUT", headers: auth, body: JSON.stringify(body) });
	if (!response.ok) console.log(`could not seed trigger ${name}: ${response.status} ${await response.text()}`);
}
let notes = daemon.notes.read();
for (const line of ["住在上海。吃素，不吃肉和鱼。", "所有报告用英文写。回答要短，先说结论。"]) {
	notes = daemon.notes.edit(notes.version, { action: "append", text: line });
}

console.log("");
console.log(`cutiepi dev daemon at ${base}`);
console.log(`token: ${token}`);
console.log(`allowed origins: ${origins.join(", ")}`);
console.log(`app: ${appDir ? `served at ${base}/ from ${resolve(appDir)}` : "not served (start with --app dir)"}`);
console.log(`browser: ${browser ? `on, live view on port ${browser.viewPort}` : "off (start with --browser)"}`);
console.log(`voice: a scripted provider at ${asr.url}`);
console.log(`data: ${dataDir}`);

async function shutdown() {
	await daemon?.stop();
	await llm.stop();
	await asr.stop();
	site.stop(true);
	rmSync(dataDir, { recursive: true, force: true });
	process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
