// A cutiepi daemon to develop the app against: the real daemon in a temporary
// data directory, on a fixed port, answered by a scripted fake model. Run from
// the repository root:
//
//   bun run app/dev/daemon.ts [--port 4718] [--origin http://localhost:8766] [--app dir] [--browser] [--lang en]
//
// --app serves a web build of the app from the daemon itself, the way
// CUTIEPI_APP_DIR does (nsh package . --target web writes app/.nsh/out/cutiepi).
// --browser needs DEV_CAMOUFOX (the Camoufox executable) and DEV_VOXL (the voxl
// binary) in the environment. --lang en makes everything the script says,
// seeds and serves English (for English screenshots); Chinese is the default.
//
// What the script does:
// - a plain message gets a short Markdown reply after a moment;
// - a message containing 任务 (or the word task) is delegated, and the background
//   session reports;
// - a message containing 提问 (or the word ask) is delegated, and the background session asks a
//   question and waits for the answer (answer it in the app to finish the task);
// - with --browser, a message containing 浏览器 (or the word browser) is delegated to a background
//   session that opens a local page in the real browser and then asks a question,
//   so the browser stays in its hands until the question is answered;
// - the handoff writer answers with a TITLE line and two points with pointers.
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
const en = flag("lang") === "en";

// Everything the script says, seeds and serves, in the language of --lang.
const S = en
	? {
			loginPage: "<h1>Sign in</h1><p>Username</p><input><p>Password</p><input type=password><p><button>Sign in</button></p>",
			briefs: {
				browser: "Check X mentions: open the X notifications page and see whether anyone mentioned the user.",
				ask: "Book a hotel: find a hotel near Namba station in Osaka for three nights, at most 120 USD a night.",
				plain: "Sort the to-dos: turn today's to-dos into one list.",
			},
			reply: (text: string) => `Sure. About "${(text.split(/[.!?]/)[0] ?? text).slice(0, 60)}", here is what I think:

- **Short answer**: yes, it can be done today.
- If you like, I'll keep the details in my notes.

Anything else to add?`,
			relayQuestion: (q: string) => `A background task has a question for you: ${q}`,
			failed: "That did not work out. The reason is on the activity page.",
			done: "Done. The details are on the activity page.",
			delivered: "Got it, I passed that on to the task.",
			delegated: "OK, I've handed this to a background task and will tell you when it's done.",
			ok: "OK.",
			hotelQuestion: "Should I book a room with breakfast?",
			loginQuestion: "Log in to X now?",
			list: "# List\n- Reply to Mia\n- Pay the electricity bill\n",
			summary: "All sorted: 3 things in total.",
			answered: (a: string) => `Done as you answered: ${a.slice(0, 40)}`,
			handoff:
				"TITLE: Passport and check-up\n\n## Facts and preferences\n- The passport expires in March 2027; renewal planned for February [m1-m2]\n- Taking my parents to Osaka next week, leaving December 20 [m3-m4]",
			triggers: [
				["osaka-flights", { kind: "cron", schedule: "0 8 * * *", title: "Osaka fare drops", brief: "Every morning, check the fare from Shanghai to Osaka on December 20 and tell the user only when it is lower than now." }],
				["disk-space", { kind: "cron", schedule: "0 9 * * 1", brief: "Every Monday morning, check the server's free disk space and remind the user to clean up when it is under 20 GB." }],
			] as const,
			notes: ["Lives in Shanghai. Vegetarian: no meat or fish.", "Write every report in English. Keep answers short, conclusion first."],
		}
	: {
			loginPage: "<h1>登录</h1><p>用户名</p><input><p>密码</p><input type=password><p><button>登录</button></p>",
			briefs: {
				browser: "查看 X 的提及通知：打开 X 的通知页，看看有没有人 @ 用户。",
				ask: "订酒店：在大阪难波站附近找三晚的酒店，每晚不超过 800 元。",
				plain: "整理待办：把今天的待办整理成一张清单。",
			},
			reply: (text: string) => `好的。关于「${text.slice(0, 24)}」，我的看法：

- **先说结论**：可以做，今天就能安排。
- 需要的话，我会把细节记到笔记里。

有其他要补充的吗？`,
			relayQuestion: (q: string) => `后台的任务想问你：${q}`,
			failed: "这件事没做成，原因记在活动页里了。",
			done: "做完了，详情在活动页里。",
			delivered: "收到，已经转告后台。",
			delegated: "好，我交给后台去做了，做完告诉你。",
			ok: "好。",
			hotelQuestion: "要订带早餐的房间吗？",
			loginQuestion: "要现在登录 X 吗？",
			list: "# 清单\n- 回复 Mia\n- 交电费\n",
			summary: "整理好了，一共 3 件事。",
			answered: (a: string) => `按你的回答办了：${a.slice(0, 40)}`,
			handoff:
				"TITLE: 护照和体检\n\n## Facts and preferences\n- 护照 2027 年 3 月到期，打算 2 月去续办 [m1-m2]\n- 下周带爸妈去大阪，12 月 20 日出发 [m3-m4]",
			triggers: [
				// Briefs as a model writes them. One has a title; the other shows the app's fallback.
				["osaka-flights", { kind: "cron", schedule: "0 8 * * *", title: "大阪机票降价", brief: "每天早上查一次上海到大阪 12 月 20 日的机票价格，比现在低才告诉用户。" }],
				["disk-space", { kind: "cron", schedule: "0 9 * * 1", brief: "每周一早上检查一次服务器的磁盘空间，少于 20 GB 就提醒用户清理。" }],
			] as const,
			notes: ["住在上海。吃素，不吃肉和鱼。", "所有报告用英文写。回答要短，先说结论。"],
		};

/** Which kind of task a message asks for, in either language. */
function kindOf(text: string): "browser" | "ask" | "plain" | undefined {
	if (withBrowser && (text.includes("浏览器") || /\bbrowser\b/i.test(text))) return "browser";
	if (text.includes("提问") || /\bask\b/i.test(text)) return "ask";
	if (text.includes("任务") || /\btask\b/i.test(text)) return "plain";
	return undefined;
}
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
const dataDir = mkdtempSync(join(tmpdir(), "cutiepi-dev-"));
let daemon: Daemon | undefined;

// A page for the browser task to open.
const site = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: () =>
		new Response(
			`<!doctype html><meta charset=utf-8><title>Example login</title><body style='font:16px sans-serif;padding:40px'>${S.loginPage}`,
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


function front(last: { role: string; text: string }): FakeReply {
	if (last.role === "user" && last.text.startsWith("<peer_message")) {
		if (last.text.includes('type="question"')) {
			const q = last.text.match(/<peer_message[^>]*>\s*([\s\S]*?)\s*<\/peer_message>/)?.[1] ?? "";
			return { text: S.relayQuestion(q.split("\n")[0] ?? "") };
		}
		if (last.text.includes('status="failed"')) return { text: S.failed };
		return { text: S.done };
	}
	if (last.role === "tool") {
		if (last.text.includes("delivered")) return { text: S.delivered };
		return { text: S.delegated };
	}
	if (last.role === "user") {
		const question = waitingQuestion();
		if (question) return call("reply", { questionId: question, text: last.text });
		const kind = kindOf(last.text);
		if (kind) return call("delegate", { brief: S.briefs[kind] });
		return { text: S.reply(last.text), delayMs: 600 };
	}
	return { text: S.ok };
}

function worker(last: { role: string; text: string }, request: RecordedRequest): FakeReply {
	const task = JSON.stringify(request.body.messages ?? "");
	const kind = task.includes(S.briefs.browser.slice(0, 12)) ? "browser" : task.includes(S.briefs.ask.slice(0, 12)) ? "ask" : "plain";
	if (last.role === "user") {
		if (kind === "browser") return call("mcp__browser__browser_navigate", { url: `http://127.0.0.1:${site.port}/` }, { delayMs: 800 });
		if (kind === "ask") return call("ask", { question: S.hotelQuestion }, { delayMs: 800 });
		const path = resultPathIn(request);
		return path
			? call("write", { path, content: S.list }, { delayMs: 1500 })
			: call("report", { summary: S.summary }, { delayMs: 1500 });
	}
	if (last.role === "tool") {
		// The page the browser opened: ask before going on, so the browser stays held.
		if (kind === "browser" && last.text.includes("Example login")) return call("ask", { question: S.loginQuestion });
		if (kind === "plain") return call("report", { summary: S.summary });
		// Anything else is the user's answer to the question.
		return call("report", { summary: S.answered(last.text) });
	}
	return { text: "…" };
}

llm.setResponder((request) => {
	if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) {
		return { text: S.handoff };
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
	...(browser ? { browser } : {}),
};

daemon = await startDaemon(config, (line) => console.log(`[daemon] ${line}`));
const token = channelToken(dataDir);
const base = `http://127.0.0.1:${daemon.port}`;
const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };

for (const [name, body] of S.triggers) {
	const response = await fetch(`${base}/api/v1/triggers/${name}`, { method: "PUT", headers: auth, body: JSON.stringify(body) });
	if (!response.ok) console.log(`could not seed trigger ${name}: ${response.status} ${await response.text()}`);
}
let notes = daemon.notes.read();
for (const line of S.notes) {
	notes = daemon.notes.edit(notes.version, { action: "append", text: line });
}

console.log("");
console.log(`cutiepi dev daemon at ${base}`);
console.log(`token: ${token}`);
console.log(`allowed origins: ${origins.join(", ")}`);
console.log(`app: ${appDir ? `served at ${base}/ from ${resolve(appDir)}` : "not served (start with --app dir)"}`);
console.log(`browser: ${browser ? `on, live view on port ${browser.viewPort}` : "off (start with --browser)"}`);
console.log(`data: ${dataDir}`);

async function shutdown() {
	await daemon?.stop();
	await llm.stop();
	site.stop(true);
	rmSync(dataDir, { recursive: true, force: true });
	process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
