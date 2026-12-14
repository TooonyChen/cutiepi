// The app's screens on the in-memory daemon.

import { expect, open, test } from "nsh/test";
import { shortBrief } from "../data/format";

const diskBrief = "每周一早上看一下电脑磁盘还剩多少空间，不到 20 GB 就提醒用户清理。";

// The app follows the system's language; these tests read the Chinese text, so the system is Chinese.
const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1100, platform: "web" as const, ...zh };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";

test("conversation: history with day separators, an error row, and a message that gets its reply", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  expect(app.texts()).toContain("今天");
  expect(app.texts()).toContain("下周带爸妈去大阪，帮我留意机票。");
  expect(app.texts()).toContain("模型没有回应，稍后再试。");
  await app.type("label:Prompt", "明天几点出发");
  await app.submit("label:Prompt");
  await app.waitFor("text:明天几点出发");
  expect(calls(app)).toContain('WS {"type":"user_message","text":"明天几点出发"');
  await app.waitUntil(() => app.texts().join(" ").includes("收到：明天几点出发"));
  // The echo settled the bubble: it shows once.
  expect(app.texts().filter((t) => t === "明天几点出发")).toHaveLength(1);
});

test("conversation status follows ready snapshots, not the last user message in history", async () => {
  const app = await open("./fixtures/ChatReadyStatus.fixture.tsx", { ...wide, locale: "en-US" });
  const historical = "Previously accepted message, still in the history.";
  await app.waitFor("text:Replying");
  await app.waitFor(`text:${historical}`);
  await app.press("Reconnect to idle daemon");
  await app.waitFor("text:Idle");
  expect(app.shows("text:Replying")).toBe(false);
  expect(app.texts().filter((text) => text === historical)).toHaveLength(1);

  await app.press("Reconnect to busy daemon");
  await app.waitFor("text:Replying");
  expect(app.texts().filter((text) => text === historical)).toHaveLength(1);
  expect(app.texts()).toContain("Fixture sends: 0");
});

test("conversation: a lost HTTP response keeps the draft through reconnect without replacing newly typed text", async () => {
  const app = await open("./fixtures/ChatReconnect.fixture.tsx", { ...wide, width: 390, height: 844, locale: "en-US" });
  await app.waitFor("text:Connection: open; POSTs: 0; error: none");
  await app.press("Disconnect fixture");
  await app.type("label:Prompt", "A longer draft I don't want to retype.");
  await app.submit("label:Prompt");
  await app.waitFor("text:Connection: reconnecting; POSTs: 1; error: none");
  await app.type("label:Prompt", "Something new I am writing");
  await app.press("Reconnect fixture");
  await app.waitFor("text:Connection: open; POSTs: 1; error: none");
  await app.press("Lose HTTP response");
  await app.waitFor("text:Connection: open; POSTs: 1; error: connection reset");

  expect(app.texts()).toContain("A longer draft I don't want to retype.");
  expect(app.value("label:Prompt")).toBe("Something new I am writing");
  const notice = "Delivery not confirmed. Check the conversation before sending again.";
  expect(app.texts()).toContain(notice);
  await app.clear("label:Prompt");
  await app.press("Restore draft");
  expect(app.value("label:Prompt")).toBe("A longer draft I don't want to retype.");
  expect(app.texts()).not.toContain(notice);
});

test("conversation: tasks as status lines, a waiting task's question card, and stopping it", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:整理待办");
  await app.waitFor("text:要订带早餐的房间吗？");
  // A task's state is its line's icon, named for screen readers.
  expect(app.shows("label:等你回答")).toBe(true);
  expect(app.shows("label:做完了")).toBe(true);
  expect(app.texts()).toContain("1 件事在等你");
  expect(app.texts()).toContain("1 个等你");
  // The status line opens the task's page (tests/task.test.tsx); back returns here.
  await app.press("整理待办");
  await app.waitFor("id:task-page");
  await app.waitFor("text:整理好了，一共 3 件事。");
  await app.press("id:task-back");
  await app.waitFor("text:要订带早餐的房间吗？");
  // Stop the waiting task from the card's other options.
  await app.press("其他做法");
  await app.press("停止任务");
  await app.press("label:停止任务");
  await app.waitUntil(() => calls(app).includes("POST /tasks/t2/cancel"));
  await app.waitFor("label:没做成");
});

test("conversation: the live question card does not reuse saved text while the new detail arrives", async () => {
  const app = await open("./fixtures/AppTaskPendingQuestion.fixture.tsx", wide);
  await app.waitFor("id:task-page");
  await app.press("id:task-back");
  await app.press("id:ctl-original-question-id");
  await app.waitFor("text:要订带早餐的房间吗？");
  await app.press("id:ctl-new-question-id");
  await app.waitUntil(() => !app.texts().includes("要订带早餐的房间吗？"));
  expect(app.shows("id:question-t2")).toBe(true);
  await app.press("id:ctl-deliver-question");
  await app.waitFor("text:需要无烟房吗？");
  expect(app.texts()).not.toContain("要订带早餐的房间吗？");
});

test("conversation: the browser block takes over and hands back", async () => {
  const app = await open("./fixtures/AppBrowser.fixture.tsx", wide);
  await app.waitFor("text:cutiepi 在操作");
  // A task holds the browser, but what waits for the person comes first in the header.
  expect(app.texts()).toContain("1 件事在等你");
  expect(app.texts()).not.toContain("正在用浏览器");
  expect(app.texts()).toContain("任务 t2 的浏览器");
  await app.press("接管");
  await app.waitFor("text:你在操作，cutiepi 已暂停");
  expect(calls(app)).toContain("POST /browser/takeover");
  expect(app.texts()).toContain("你在操作浏览器");
  await app.press("完成，交还");
  await app.waitFor("text:cutiepi 在操作");
  expect(calls(app)).toContain("POST /browser/handback");
});

test("activity: a schedule added or removed elsewhere updates the open list without reconnecting", async () => {
  const app = await open("./fixtures/AppActivitySchedulesElsewhere.fixture.tsx", wide);
  await app.waitFor("text:没有在留意的事。");
  await app.press("id:ctl-remote-add-schedule");
  await app.waitFor("id:task-morning-review");
  await app.press("id:task-morning-review");
  await app.waitFor("text:时区：Pacific/Auckland");
  expect(app.texts().some((text) => text.startsWith("下次："))).toBe(true);
  await app.press("id:ctl-remote-remove-schedule");
  await app.waitFor("text:没有在留意的事。");
  expect(app.shows("id:task-morning-review")).toBe(false);
  expect(calls(app)).not.toContain("POST /triggers");
  expect(calls(app)).not.toContain("DELETE /triggers");
});

test("activity: running, watching and finished; stop, run now and delete", async () => {
  const app = await open("./fixtures/AppActivity.fixture.tsx", wide);
  await app.waitFor("text:每天 08:00");
  expect(app.texts()).toContain("正在做");
  expect(app.texts()).toContain("在留意");
  expect(app.texts()).toContain("已完成");
  expect(app.texts()).toContain("每周一 09:00");
  expect(app.texts()).toContain("整理待办");
  // A titled trigger by its title (in the sidebar and under 在留意), an untitled one by
  // the start of its brief, and the task a trigger started by that trigger's title.
  expect(app.texts().filter((t) => t === "大阪机票降价")).toHaveLength(3);
  expect(app.texts()).toContain(shortBrief(diskBrief, 28));
  await app.press("id:task-osaka-flights");
  expect(app.texts()).toContain("时区：Asia/Shanghai");
  expect(app.texts().some((t) => t === "下次：2026-12-15 00:00 UTC" || (t.startsWith("下次：") && t.includes("08:00")))).toBe(true);
  await app.press("立即运行");
  await app.waitFor("text:已经开始");
  expect(calls(app)).toContain("POST /triggers/osaka-flights/fire");
  app.onDialog(() => "删除");
  await app.press("删除");
  await app.waitUntil(() => calls(app).includes("DELETE /triggers/osaka-flights"));
  await app.waitUntil(() => !app.texts().includes("每天 08:00"));
  // With the trigger gone its task goes back to its own brief.
  expect(app.texts()).not.toContain("大阪机票降价");
  expect(app.texts()).toContain("查机票");
  // A task's row opens its page, where 停止 asks first.
  await app.press("id:task-t2");
  await app.waitFor("id:task-page");
  app.onDialog(() => "停止");
  await app.press("id:task-stop");
  await app.waitUntil(() => calls(app).includes("POST /tasks/t2/cancel"));
});

test("activity: another device's answer stays on an expanded task after an old details reply", async () => {
  const app = await open("./fixtures/AppActivityTaskDetailRace.fixture.tsx", wide);
  await app.waitFor("id:task-t2");
  await app.press("id:task-t2");
  await app.waitUntil(() => calls(app).includes("Held task details t2"));
  await app.press("id:ctl-remote-task-answer");
  await app.waitFor("text:回答：不需要早餐。");
  await app.press("id:ctl-release-task-detail");
  await app.waitUntil(() => calls(app).includes("Released task details t2"));
  expect(app.texts()).toContain("回答：不需要早餐。");
});

test("memory: search shows candidates, then the raw messages behind one; notes and summaries", async () => {
  const app = await open("./fixtures/AppMemory.fixture.tsx", wide);
  await app.waitFor("text:长期笔记");
  expect(app.texts()).toContain("第 7 版");
  expect(app.texts()).toContain("去大阪的行程");
  await app.type("label:搜索记忆", "护照");
  await app.waitFor("text:找到的内容", { timeout: 5000 });
  expect(app.texts()).toContain("护照 2027 年 3 月到期");
  await app.press("对话摘要 m1 到 m2");
  await app.waitFor("text:我护照明年 3 月就到期了。");
});

test("memory: failures offer a localized manual retry; an empty result is still distinct", async () => {
  for (const [locale, search, error, nothing] of [
    ["en-US", "Search memory", "Couldn’t search memory", "Nothing related found"],
    ["zh-CN", "搜索记忆", "无法搜索记忆", "没找到相关的内容"],
  ] as const) {
    const app = await open("./fixtures/MemorySearchError.fixture.tsx", { ...wide, locale });
    await app.type(`label:${search}`, "passport");
    await app.waitFor("id:memory-search-error");
    expect(app.texts()).toContain(error);
    expect(app.shows("id:memory-no-results")).toBe(false);
    expect(app.texts().join(" ")).not.toContain("fixture-private-provider-diagnostic");
    expect(app.value(`label:${search}`)).toBe("passport");

    await app.press("id:memory-search-retry");
    await app.waitFor("text:护照 2027 年 3 月到期");
    expect(app.shows("id:memory-search-error")).toBe(false);
    expect(app.value(`label:${search}`)).toBe("passport");
    await app.clear(`label:${search}`);
    await app.type(`label:${search}`, "月球");
    await app.waitFor("id:memory-no-results");
    expect(app.texts()).toContain(nothing);
    expect(app.shows("id:memory-search-error")).toBe(false);
  }
});

test("conversation: a task shows after the reply that handed it off, its card after the relayed question", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:要订带早餐的房间吗？");
  const texts = app.texts();
  const where = (text: string) => texts.indexOf(text);
  const order = ["帮我订酒店。", "好，我交给后台去做了。", "订酒店", "后台的任务想问你：要订带早餐的房间吗？", "要订带早餐的房间吗？", "模型没有回应，稍后再试。"];
  for (const text of order) expect(where(text)).toBeGreaterThan(-1);
  const positions = order.map(where);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  // Yesterday's finished task follows yesterday's reply, not the message before it.
  expect(where("整理待办")).toBeGreaterThan(where("好，每天早上查一次上海到大阪的票价，比现在低才告诉你。"));
});

test("composer: no model control and no empty slots, and it is no taller than one line needs", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  expect(app.shows("label:Choose model")).toBe(false);
  expect(app.shows("label:Add attachments and sources")).toBe(false);
  expect(app.shows("label:Start dictation")).toBe(false);
  expect(app.shows("id:prompt-send")).toBe(true);

  const bars = await open("./fixtures/BarePrompt.fixture.tsx", { width: 800, height: 600, platform: "web" });
  await bars.waitUntil(() => bars.texts().some((t) => /^bare height: [1-9]/.test(t)) && bars.texts().some((t) => /^full height: [1-9]/.test(t)));
  const height = (name: string) => Number(bars.texts().find((t) => t.startsWith(`${name} height: `))?.split(": ")[1]);
  expect(bars.shows("label:Choose model")).toBe(true);
  // One row: the field (36) inside the padding and border, against the full bar's two rows.
  expect(height("bare")).toBeLessThanOrEqual(66);
  expect(height("bare")).toBeLessThan(height("full"));
});

test("header: a refused tidy says why in Chinese, by the daemon's code", async () => {
  const app = await open("./fixtures/AppTidyRefused.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  const shown: Array<{ title: string; message: string }> = [];
  app.onDialog((dialog) => {
    shown.push({ title: dialog.title ?? "", message: dialog.message ?? "" });
    return dialog.title === "整理上下文？" ? "整理" : "好";
  });
  await app.press("label:更多");
  await app.press("id:menu-tidy");
  await app.waitUntil(() => shown.length >= 2);
  expect(shown[1]).toEqual({ title: "现在不能整理", message: "有个任务正在启动，稍等再试。" });
});

test("sidebar and conversation: a titled trigger by its title, an untitled one by its brief", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:在留意");
  await app.waitFor("text:大阪机票降价");
  expect(app.texts()).toContain(shortBrief(diskBrief));
  // The task the titled trigger started is named after it.
  expect(app.texts().filter((t) => t === "大阪机票降价")).toHaveLength(2);
});

test("header: the more menu tidies the context after a confirmation", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  const asked: string[] = [];
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return dialog.title === "整理上下文？" ? "整理" : "好";
  });
  await app.press("label:更多");
  await app.press("id:menu-tidy");
  await app.waitUntil(() => calls(app).includes("POST /session/new"));
  expect(asked[0]).toBe("整理上下文？");
  // The conversation on screen stays.
  expect(app.texts()).toContain("下周带爸妈去大阪，帮我留意机票。");
});

test("phone: no window chrome, and the menu opens the sidebar as a drawer", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", { width: 390, height: 844, ...zh });
  await app.waitFor("text:昨天");
  expect(app.shows("label:账户菜单")).toBe(false);
  await app.press("label:菜单");
  await app.waitFor("label:账户菜单");
  await app.press("记忆");
  await app.waitFor("text:长期笔记");
  expect(app.shows("label:账户菜单")).toBe(false);
});

test("memory: the raw messages are a card with a close button; the search field clears; nothing found is an empty state", async () => {
  const app = await open("./fixtures/AppMemory.fixture.tsx", wide);
  await app.waitFor("text:长期笔记");
  await app.type("label:搜索记忆", "护照");
  await app.waitFor("text:找到的内容", { timeout: 5000 });
  await app.press("对话摘要 m1 到 m2");
  await app.waitFor("id:raw-messages");
  await app.waitFor("text:我护照明年 3 月就到期了。");
  await app.press("id:raw-close");
  await app.waitUntil(() => !app.shows("id:raw-messages"));
  await app.press("id:memory-search-clear");
  await app.waitUntil(() => app.value("label:搜索记忆") === "" && !app.shows("text:找到的内容"));
  expect(app.shows("id:memory-search-clear")).toBe(false);
  await app.type("label:搜索记忆", "月球");
  await app.waitFor("id:memory-no-results", { timeout: 5000 });
  expect(app.texts()).toContain("没找到相关的内容");
});

test("browser: the full-window view is a dialog that Escape closes", async () => {
  const app = await open("./fixtures/AppBrowser.fixture.tsx", wide);
  await app.waitFor("text:cutiepi 在操作");
  await app.press("label:全屏");
  await app.waitFor("id:browser-full");
  await app.waitFor("label:退出全屏");
  expect(app.texts()).toContain("任务 t2 的浏览器");
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:browser-full"));
  await app.waitFor("label:全屏");
});

test("activity: what 立即运行 came to is a toast that goes away", async () => {
  const app = await open("./fixtures/AppActivity.fixture.tsx", wide);
  await app.waitFor("text:每天 08:00");
  await app.press("id:task-osaka-flights");
  await app.press("立即运行");
  await app.waitFor("text:已经开始");
  await app.waitUntil(() => !app.shows("text:已经开始"), { timeout: 8000 });
});

test("conversation: a socket write lost on close offers the draft instead of sending again", async () => {
  const app = await open("./fixtures/ChatReconnect.fixture.tsx", { ...wide, width: 390, height: 844, locale: "en-US" });
  const text = "This chat text was in flight when the connection closed";
  const notice = "Delivery not confirmed. Check the conversation before sending again.";
  await app.waitFor("text:Connection: open; POSTs: 0; error: none");
  await app.press("Lose next socket write");
  await app.type("label:Prompt", text);
  await app.submit("label:Prompt");
  expect(app.value("label:Prompt")).toBe("");
  expect(app.texts()).toContain(text);
  expect(app.texts()).not.toContain(notice);
  await app.press("Disconnect fixture");
  await app.waitFor(`text:${notice}`);
  await app.press("Reconnect fixture");
  await app.waitFor("text:Connection: open; POSTs: 0; error: none");
  expect(app.texts()).toContain(notice);
  await app.press("Restore draft");
  expect(app.value("label:Prompt")).toBe(text);
});
