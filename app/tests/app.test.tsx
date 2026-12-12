// The app's screens on the in-memory daemon.

import { expect, open, test } from "nsh/test";

const wide = { width: 1440, height: 1100, platform: "web" as const };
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
  expect(calls(app)).toContain('WS {"type":"user_message","text":"明天几点出发"}');
  await app.waitUntil(() => app.texts().join(" ").includes("收到：明天几点出发"));
  // The echo settled the bubble: it shows once.
  expect(app.texts().filter((t) => t === "明天几点出发")).toHaveLength(1);
});

test("conversation: tasks as status lines, a waiting task's question card, and stopping it", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:做完了：整理待办");
  await app.waitFor("text:要订带早餐的房间吗？");
  expect(app.texts()).toContain("订酒店：等你回答");
  expect(app.texts()).toContain("1 件事在等你");
  expect(app.texts()).toContain("1 个等你");
  // The status line opens to the task's story.
  await app.press("做完了：整理待办");
  await app.waitUntil(() => app.texts().some((t) => t.includes("结果：整理好了，一共 3 件事。")));
  // Stop the waiting task from the card's other options.
  await app.press("其他做法");
  await app.press("停止任务");
  await app.press("label:停止任务");
  await app.waitUntil(() => calls(app).includes("POST /tasks/t2/cancel"));
  await app.waitFor("text:没做成：订酒店");
});

test("conversation: the browser block takes over and hands back", async () => {
  const app = await open("./fixtures/AppBrowser.fixture.tsx", wide);
  await app.waitFor("text:cutiepi 在操作");
  expect(app.texts()).toContain("正在用浏览器");
  expect(app.texts()).toContain("任务 t2 的浏览器");
  await app.press("接管");
  await app.waitFor("text:你在操作，cutiepi 已暂停");
  expect(calls(app)).toContain("POST /browser/takeover");
  expect(app.texts()).toContain("你在操作浏览器");
  await app.press("完成，交还");
  await app.waitFor("text:cutiepi 在操作");
  expect(calls(app)).toContain("POST /browser/handback");
});

test("activity: running, watching and finished; stop, run now and delete", async () => {
  const app = await open("./fixtures/AppActivity.fixture.tsx", wide);
  await app.waitFor("text:每天 08:00");
  expect(app.texts()).toContain("正在做");
  expect(app.texts()).toContain("在留意");
  expect(app.texts()).toContain("已完成");
  expect(app.texts()).toContain("每周一 09:00");
  expect(app.texts()).toContain("整理待办");
  await app.press("id:task-osaka-flights");
  await app.press("立即运行");
  await app.waitFor("text:已经开始");
  expect(calls(app)).toContain("POST /triggers/osaka-flights/fire");
  app.onDialog(() => "删除");
  await app.press("删除");
  await app.waitUntil(() => calls(app).includes("DELETE /triggers/osaka-flights"));
  await app.waitUntil(() => !app.texts().includes("每天 08:00"));
  await app.press("id:task-t2");
  await app.press("停止");
  await app.waitUntil(() => calls(app).includes("POST /tasks/t2/cancel"));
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
  const app = await open("./fixtures/AppChat.fixture.tsx", { width: 390, height: 844 });
  await app.waitFor("text:昨天");
  expect(app.shows("连接设置")).toBe(false);
  await app.press("label:菜单");
  await app.waitFor("text:连接设置");
  await app.press("记忆");
  await app.waitFor("text:长期笔记");
  expect(app.shows("连接设置")).toBe(false);
});
