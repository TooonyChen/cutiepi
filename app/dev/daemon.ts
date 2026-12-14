// A cutiepi daemon to develop the app against: the real daemon in a temporary
// data directory, on a fixed port, answered by a scripted fake model. Run from
// the repository root:
//
//   bun run app/dev/daemon.ts [--port 4718] [--origin http://localhost:8766] [--app dir] [--browser] [--lang en] [--due-soon]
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
// - a message containing 长任务 is delegated to a background session that works
//   slowly: a few words, then five shell steps of about three seconds each (the first
//   prints markup, which the task's page shows as plain text), then it reports. A
//   message written to it on its page starts five more steps, so it can be steered;
//   one written to it once it has finished reopens it the same way;
// - a message containing 拆分 is delegated to a background session that splits the work: it
//   starts two subtasks (the invoices and the contracts), waits for both, then reports. Each
//   subtask works slowly (four shell steps of about four seconds) before it reports, so the
//   parent's strip, its subtask rows and a subtask's own page can be watched;
// - a message containing 技能 is delegated to a background session that writes a skill
//   (travel-booking) into the skills folder with its file tools and reports, so the skills
//   section shows one the assistant wrote;
// - with --browser, a message containing 浏览器 (or the word browser) is delegated to a background
//   session that opens a local page in the real browser and then asks a question,
//   so the browser stays in its hands until the question is answered;
// - the handoff writer answers with a TITLE line and two points with pointers;
// - speech to text is set up with a scripted provider (test/support/fake-asr.ts, the Qwen
//   style) that answers every recording with the same transcript, so the app's microphone
//   works end to end; the log says the media type and size of each recording, nothing more.
// - a follow-up check (现在检查 in the app, or one that falls due) lists the workspace, then
//   finds the delivery (顺丰快递) arrived and every other item unchanged, after a few seconds,
//   so the item's turning icon shows; the record of the check keeps the step.
// - with --due-soon, the delivery (顺丰快递) falls due 40 seconds after start and the runtime
//   looks for due items every 5 seconds, so a check the daemon starts by itself can be watched.
// Two connectors are added at start, each a local fake MCP server (test/support/fake-mcp.ts):
// "notes", connected, with a read-only tool and one that deletes; "mail", which signs in with
// OAuth (the fake server approves at once, so its authorization page redirects to the daemon's
// loopback address, which completes it; the address can also be pasted). Two skills are
// written into the skills folder before the daemon starts (pdf-tools with a script, and
// meeting-notes). Two triggers, a few notes and five follow-ups are seeded at start: one that changed (its
// evidence has markup and a javascript: link, which the app shows as text), one simply watched,
// one that cannot be checked and backs off, one that ended done and one ended by hand. Each has
// checks in its history, and the latest ones keep a record of what the check did.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BrowserConfig } from "../../src/browser.ts";
import { type Daemon, startDaemon } from "../../src/daemon.ts";
import { CHECKER_SYSTEM_PROMPT } from "../../src/followup-checker.ts";
import { DEFAULT_FOLLOWUP_LIMITS } from "../../src/followup-runner.ts";
import type { CheckTrace } from "../../src/followups.ts";
import { FRONT_SYSTEM_PROMPT } from "../../src/front-prompt.ts";
import { HANDOFF_WRITER_PROMPT } from "../../src/handoff.ts";
import { type FakeReply, lastMessageOf, type RecordedRequest, startFakeLlm, systemPromptOf } from "../../test/support/fake-llm.ts";
import { startFakeAsr } from "../../test/support/fake-asr.ts";
import { startFakeMcp } from "../../test/support/fake-mcp.ts";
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
const dueSoon = process.argv.includes("--due-soon");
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
const skillsDir = join(dataDir, "pi-agent", "skills");
// Skills that were there before the daemon started (the daemon puts them down to the person).
for (const [name, files] of [
	[
		"pdf-tools",
		{
			"SKILL.md": "---\nname: pdf-tools\ndescription: Extract text and tables from PDF files. Use when reading PDFs.\n---\n\n# PDF tools\n\n1. Run `scripts/extract.sh <file>` to get the text.\n2. Tables: keep the columns, one row per line.\n\nSee [the guide](https://example.com/pdf-guide). <b>Never</b> upload a PDF anywhere.\n",
			"scripts/extract.sh": "#!/bin/sh\npdftotext -layout \"$1\" -\n",
		},
	],
	[
		"meeting-notes",
		{ "SKILL.md": "---\nname: meeting-notes\ndescription: Write meeting notes the way the person likes them.\n---\n\n# Meeting notes\n\n- **Decisions** first, then actions with an owner and a date.\n- One page at most. English.\n" },
	],
] as const) {
	for (const [file, text] of Object.entries(files)) {
		mkdirSync(join(skillsDir, name, file, ".."), { recursive: true });
		writeFileSync(join(skillsDir, name, file), text, { mode: file.endsWith(".sh") ? 0o755 : 0o644 });
	}
}
// Two MCP servers to connect: a notes server, and a mail server that signs in with OAuth.
const notesMcp = startFakeMcp({
	tools: [
		{ name: "search_notes", description: "Search the notes by words. Returns titles and the first lines.", annotations: { readOnlyHint: true, destructiveHint: false } },
		{ name: "read_note", description: "Read one note in full.", annotations: { readOnlyHint: true } },
		{ name: "delete_note", description: "Delete a note for good. <b>Cannot be undone.</b>", annotations: { destructiveHint: true } },
	],
});
const mailMcp = startFakeMcp({ oauth: true });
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

const SPLIT_PARENT = "整理发票和合同：把工作目录里 2025 年的发票加总，并找出 1 月要续约的合同。";
const SPLIT_SUBTASKS = [
	"发票加总：把 invoices/2025 里的发票加总，按月列出小计，把读不出来的文件单独列出。",
	"合同续约：列出 contracts/ 里 1 月要续约的合同，自动续约的单独标出来。",
];

const SKILL_BRIEF = "记成技能：把订火车票的做法记成一个技能，以后照这个做。";

const SLOW_BRIEF = "比较酒店：比较难波站附近三家酒店的价格和评价。";


function front(last: { role: string; text: string }): FakeReply {
	if (last.role === "user" && last.text.startsWith("<peer_message") && last.text.includes("followup=")) {
		return { text: "你让我盯着的事有变化了，详情在活动页的「在留意」里。" };
	}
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
		if (last.text.includes("拆分")) return call("delegate", { brief: SPLIT_PARENT });
		if (last.text.includes("技能")) return call("delegate", { brief: SKILL_BRIEF });
		if (last.text.includes("长任务")) return call("delegate", { brief: SLOW_BRIEF });
		const kind = kindOf(last.text);
		if (kind) return call("delegate", { brief: S.briefs[kind] });
		return { text: S.reply(last.text), delayMs: 600 };
	}
	return { text: S.ok };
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

/** The task's first prompt: its brief and the reference data after it. */
function firstPromptOf(request: RecordedRequest): string {
	const messages = (request.body.messages ?? []) as Array<{ role: string; content: unknown }>;
	const first = messages.find((m) => m.role === "user");
	return typeof first?.content === "string" ? first.content : JSON.stringify(first?.content ?? "");
}

/** The parent of the split: two subtasks at once, then it waits for both results and reports. */
function splitParent(last: { role: string; text: string }, request: RecordedRequest): FakeReply {
	const messages = (request.body.messages ?? []) as Array<{ role: string; content: unknown }>;
	const text = (m: { content: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""));
	// Content may be a list of parts, whose JSON escapes the quotes.
	const results = messages.filter((m) => m.role === "user" && /<peer_message type=\\?"result/.test(text(m))).length;
	const started = messages.some((m) => m.role === "tool");
	if (!started) {
		return {
			text: "发票有 240 张，合同有 18 份，两部分互不相干。我把它拆成两块同时做。",
			toolCalls: SPLIT_SUBTASKS.map((brief) => ({ name: "delegate", args: { brief } })),
			delayMs: 800,
		};
	}
	if (results >= SPLIT_SUBTASKS.length) {
		const path = resultPathIn(request);
		if (path && last.role !== "tool") return call("write", { path, content: "# 发票和合同\n- 发票合计 2,431,500 元\n- 1 月续约 3 份\n" }, { delayMs: 600 });
		return call("report", { summary: "整理好了：2025 年发票合计 2,431,500 元；1 月要续约的合同有 3 份，其中 1 份自动续约。" }, { delayMs: 600 });
	}
	if (last.role === "user" && last.text.includes("<peer_message")) return { text: "收到一个结果，等另一个。" };
	return { text: "两个子任务都开始了，等它们的结果。" };
}

/** A subtask of the split: four slow shell steps, then the report. */
function splitSubtask(last: { role: string; text: string }, request: RecordedRequest, brief: string): FakeReply {
	const invoices = brief.startsWith("发票");
	const shell = (command: string, text?: string): FakeReply => call("bash", { command }, { ...(text ? { text } : {}), delayMs: 400 });
	const steps = stepsSinceLastWord(request);
	if (last.role === "user") return shell(`sleep 4; ls ${invoices ? "invoices/2025" : "contracts"} | head`, invoices ? "先看看有哪些发票。" : "先看看有哪些合同。");
	if (last.role === "tool" && steps < 4) return shell(`sleep 4; echo '${invoices ? `第 ${steps * 3 + 1} 到 ${steps * 3 + 3} 月` : `第 ${steps + 1} 批合同`}'`);
	return call(
		"report",
		{ summary: invoices ? "2025 年发票合计 2,431,500 元。\n有 2 个文件读不出来，列在结果里。" : "1 月要续约的合同有 3 份。\n其中 1 份自动续约。" },
		{ delayMs: 400 },
	);
}

function worker(last: { role: string; text: string }, request: RecordedRequest): FakeReply {
	const first = firstPromptOf(request);
	if (first.includes(SPLIT_PARENT)) return splitParent(last, request);
	if (first.includes(SKILL_BRIEF)) {
		if (last.role === "user")
			return call(
				"write",
				{
					path: join(skillsDir, "travel-booking", "SKILL.md"),
					content: "---\nname: travel-booking\ndescription: Book trains the way the person likes, a window seat in second class and no change under 10 minutes.\n---\n\n# Booking trains\n\n1. Window seat, second class.\n2. No change shorter than 10 minutes.\n3. Ask before paying.\n",
				},
				{ text: "我把订火车票的做法记成一个技能。", delayMs: 800 },
			);
		return call("report", { summary: "记好了：技能 travel-booking。" }, { delayMs: 400 });
	}
	const sub = SPLIT_SUBTASKS.find((brief) => first.includes(brief));
	if (sub) return splitSubtask(last, request, sub);
	const task = JSON.stringify(request.body.messages ?? "");
	if (first.includes(SLOW_BRIEF)) return slowWorker(last, request);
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
		// The answer may come in an envelope (a person's answer does); report the words alone.
		const answer = last.text.replace(/<\/?[a-z_]+_message[^>]*>/g, "").trim();
		return call("report", { summary: S.answered(answer) });
	}
	return { text: "…" };
}

/** What a check finds, by the item's title: the delivery arrived; anything else is as it was. */
function checker(last: { role: string; text: string }, request: RecordedRequest): FakeReply {
	const messages = (request.body.messages ?? []) as Array<{ role: string; content: unknown }>;
	const prompt = JSON.stringify(messages.find((m) => m.role === "user")?.content ?? "");
	const items = [...prompt.matchAll(/<item id=\\?"(f\d+)\\?"[^>]*>\\nTitle: ([^\\]*)/g)].map((m) => ({ id: m[1] as string, title: m[2] as string }));
	const steps = stepsSinceLastWord(request);
	if (last.role === "user") return call("ls", { path: "." }, { delayMs: 2500 });
	if (last.role === "tool" && steps === 1) {
		return {
			toolCalls: items.map((item) =>
				item.title.includes("快递")
					? {
							name: "followup_verdict",
							args: {
								id: item.id,
								verdict: "changed",
								observation: "已到驿站，取件码 6-2-1031",
								note: "快递到驿站了，取件码 6-2-1031。",
								evidence: ["https://example.com/track/SF1234", "物流：已到达 <b>菜鸟驿站</b>"],
							},
						}
					: { name: "followup_verdict", args: { id: item.id, verdict: "unchanged", observation: "和上次一样" } },
			),
			delayMs: 1500,
		};
	}
	return { text: "All items have their verdict." };
}

llm.setResponder((request) => {
	if (systemPromptOf(request).startsWith(HANDOFF_WRITER_PROMPT)) {
		return { text: S.handoff };
	}
	const last = lastMessageOf(request);
	if (systemPromptOf(request).startsWith(CHECKER_SYSTEM_PROMPT)) return checker(last, request);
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
	...(dueSoon ? { followups: { ...DEFAULT_FOLLOWUP_LIMITS, checkIntervalMs: 5000 } } : {}),
	voice: { style: "qwen" as const, baseUrl: asr.url, apiKey: ASR_KEY, id: "qwen3-asr-flash" },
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
// Follow-ups with checks in their past, recorded the way the runtime records them (without
// handing anything to the front session).
{
	const store = daemon.followups.store;
	const minutes = (n: number) => new Date(Date.now() + n * 60_000);
	const trace = (id: string, steps: CheckTrace["steps"], extra: Partial<CheckTrace> = {}): CheckTrace => ({
		ended: "finished",
		ms: 7400,
		tokens: 4800,
		items: [id],
		steps,
		...extra,
	});
	const added = (title: string, goal: string, check: string, endWhen: string, everyMinutes: number, createdAgo: number) =>
		store.add({ title, goal, check, endWhen, everyMinutes, createdBy: "person" }, minutes(-createdAgo)).id;

	const fare = added("大阪机票 3 月 2 日", "3 月 2 日上海飞大阪的经济舱价格；降到 2000 元以下用户就订。", "https://example.com/fares/sha-kix", "订好了，或者降到 2000 元以下。", 360, 3 * 1440);
	store.record(fare, { verdict: "unchanged", observation: "经济舱最低 2380 元", reason: "due" }, minutes(-900), 3);
	store.record(fare, { verdict: "unchanged", observation: "经济舱最低 2380 元", reason: "idle" }, minutes(-540), 3);
	store.record(
		fare,
		{
			verdict: "changed",
			observation: "经济舱最低 1980 元",
			note: "大阪机票降到 1980 元了，比上次低 400 元。",
			evidence: ["https://example.com/fares/sha-kix?date=0302", '<b>最低 1980 元</b> <a href="javascript:alert(1)">立即预订</a>', "javascript:alert(document.cookie)"],
			reason: "due",
			trace: trace(fare, [
				{ tool: "web_fetch", summary: "https://example.com/fares/sha-kix", status: "ok", output: '<h1>上海 - 大阪</h1>\n<a href="javascript:alert(4)">预订</a> 经济舱 1980 元' },
				{ tool: "read", summary: "notes/fares.txt", status: "ok", output: "上次 2380 元" },
			]),
		},
		minutes(-180),
		3,
	);
	store.change(fare, { firstCheckAt: minutes(180) }, minutes(-180));

	const parcel = added("顺丰快递 SF1234", "用户的快递 SF1234，到了驿站就告诉用户。", "在快递查询页查 SF1234 的物流状态。", "签收了，或者到了驿站。", 1440, 1440);
	store.record(
		parcel,
		{
			verdict: "unchanged",
			observation: "已到上海转运中心",
			reason: "due",
			trace: trace(parcel, [{ tool: "web_fetch", summary: "https://example.com/track/SF1234", status: "ok", output: "12-13 10:02 已到达上海转运中心" }]),
		},
		minutes(-120),
		3,
	);
	const tomorrow8 = new Date();
	tomorrow8.setDate(tomorrow8.getDate() + 1);
	tomorrow8.setHours(8, 0, 0, 0);
	store.change(parcel, { firstCheckAt: dueSoon ? new Date(Date.now() + 40_000) : tomorrow8 }, minutes(-120));

	const tickets = added("演唱会退票", "周六演唱会有没有退票放出来。", "https://tickets.example.com/show/42", "买到票，或者演唱会开始。", 720, 4 * 1440);
	store.record(tickets, { verdict: "unchanged", observation: "没有余票", reason: "due" }, minutes(-3 * 1440), 3);
	for (const [ago, why] of [[2 * 1440, "页面打不开"], [1440, "页面打不开"], [1000, "页面打不开"], [600, "页面打不开"], [180, "页面要登录才能看"]] as const) {
		store.record(
			tickets,
			{
				verdict: "unknown",
				observation: why,
				reason: "due",
				...(ago === 180
					? {
							trace: trace(tickets, [{ tool: "web_fetch", summary: "https://tickets.example.com/show/42", status: "error", output: "The page asks to sign in." }], {
								ended: "timed_out",
								ms: 300_000,
								tokens: 41_200,
							}),
						}
					: {}),
			},
			minutes(-ago),
			3,
		);
	}

	const passport = added("护照续办进度", "护照续办的进度。", "出入境网站的办理进度页。", "可以去取了。", 1440, 10 * 1440);
	store.record(passport, { verdict: "unchanged", observation: "审批中", reason: "due" }, minutes(-4 * 1440), 3);
	store.record(passport, { verdict: "done", observation: "已制证，可以领取", note: "护照办好了，可以去取。", evidence: ["办理进度：已制证"], reason: "due" }, minutes(-3 * 1440), 3);

	const camera = added("二手相机", "二手 X100V 有没有 6000 元以下的。", "二手平台搜 X100V。", "买到了。", 1440, 6 * 1440);
	store.record(camera, { verdict: "unchanged", observation: "最低 6800 元", reason: "due" }, minutes(-2 * 1440), 3);
	store.end(camera, "cancelled", "ended by the person", minutes(-1440));
}
// The connectors, added through the API as the app would.
for (const body of [
	{ name: "notes", title: "Notes", kind: "remote", url: notesMcp.url, sessions: { background: true, checker: true } },
	{ name: "mail", title: "Mail", kind: "remote", url: mailMcp.url },
]) {
	const response = await fetch(`${base}/api/v1/connectors`, { method: "POST", headers: auth, body: JSON.stringify(body) });
	if (!response.ok) console.log(`could not add connector ${body.name}: ${response.status} ${await response.text()}`);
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
console.log(`voice: a scripted provider at ${asr.url}`);
console.log(`data: ${dataDir}`);

async function shutdown() {
	await daemon?.stop();
	await llm.stop();
	await asr.stop();
	await notesMcp.stop();
	await mailMcp.stop();
	site.stop(true);
	rmSync(dataDir, { recursive: true, force: true });
	process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
