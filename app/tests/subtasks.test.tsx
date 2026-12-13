// Subtasks on the in-memory daemon (a parent task t5 with three subtasks t6, t7, t8; the
// harness's `subtaskControls` make one report, the parent stop one, the parent finish): the
// parent's page (the strip of chips, folded on a phone; the total tokens; the stop that names
// the subtasks; each subtask entry as a row that opens its page; a stopped subtask as stopped,
// not failed), a subtask's page (parent › subtask, back to the parent, `parent_not_running`),
// the activity page (no rows of their own; a marker and the list unfolded), the conversation
// (only the parent's line, with a count) and a daemon without subtasks.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1100, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("parent page: the strip lists the subtasks as chips, the header the tokens with them, the conversation their rows", async () => {
  const app = await open("./fixtures/AppParent.fixture.tsx", wide);
  await app.waitFor("id:subtask-strip");
  expect(app.texts()).toContain("3 个子任务");
  for (const id of ["t6", "t7", "t8"]) expect(app.shows(`id:subtask-chip-${id}`)).toBe(true);
  // Each chip says its state with an icon, named for screen readers.
  expect(app.shows("label:发票 1 到 6 月，正在做")).toBe(true);
  expect(app.shows("label:合同续约，等你回答")).toBe(true);
  // 3,120 of its own and 28,300 of its subtasks.
  expect(app.texts()).toContain("共 31,420 tokens（含子任务）");
  await app.waitFor("id:subtask-started-t6");
  expect(app.texts()).toContain("开了子任务：发票 1 到 6 月");
  expect(app.texts()).toContain("12,400 tokens");
  // The question a subtask put to its parent, as literal text.
  expect(app.texts()).toContain("子任务「合同续约」在问：");
  expect(app.texts()).toContain("自动续约的合同算不算“1 月要续约”？ <b>不是标签</b>");
  // The parent waits for its subtasks.
  await app.waitFor("text:等 3 个子任务的结果");
  // Folding leaves one line with the count.
  await app.press("id:subtask-strip-toggle");
  await app.waitUntil(() => !app.shows("id:subtask-chip-t6"));
  expect(app.texts()).toContain("3 个子任务");
  await app.press("id:subtask-strip-toggle");
  await app.waitFor("id:subtask-chip-t6");
});

test("parent page: a row opens the subtask's page, which names its parent; back and the parent's name return to the parent", async () => {
  const app = await open("./fixtures/AppParent.fixture.tsx", wide);
  await app.waitFor("id:subtask-started-t7");
  await app.press("id:subtask-started-t7");
  await app.waitFor("text:收到。含税金额单独加总，运费不计入。");
  expect(app.texts()).toContain("发票 7 到 12 月");
  expect(app.shows("id:task-parent-open")).toBe(true);
  expect(app.texts()).toContain("整理 2025 年的发票和合同");
  expect(app.texts()).toContain("9,800 tokens");
  // A subtask has no strip of its own.
  expect(app.shows("id:subtask-strip")).toBe(false);
  await app.press("id:task-back");
  await app.waitFor("id:subtask-strip");
  expect(calls(app)).toContain('WS {"type":"follow_task","taskId":"t5"}');
  // A chip opens it too; the parent's name in its header goes back.
  await app.press("id:subtask-open-t8");
  await app.waitFor("text:合同续约");
  await app.waitFor("id:task-parent-open");
  await app.press("id:task-parent-open");
  await app.waitFor("id:subtask-strip");
});

test("parent page: stopping a subtask asks first; the parent's own stop names its running subtasks", async () => {
  const app = await open("./fixtures/AppParent.fixture.tsx", wide);
  await app.waitFor("id:subtask-stop-t7");
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(`${dialog.title ?? ""} ${dialog.message ?? ""}`);
    return answer;
  });
  await app.press("id:subtask-stop-t7");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toContain("停止子任务「发票 7 到 12 月」？");
  expect(asked[0]).toContain("父任务会收到它停下的结果");
  await app.wait(100);
  expect(calls(app)).not.toContain("POST /tasks/t7/cancel");
  answer = "停止";
  await app.press("id:subtask-stop-t7");
  await app.waitUntil(() => calls(app).includes("POST /tasks/t7/cancel"));
  // The parent gets the failed result like any other; the chip loses its stop.
  await app.waitFor("text:子任务「发票 7 到 12 月」没做成");
  await app.waitUntil(() => !app.shows("id:subtask-stop-t7"));
  // Two still run: the parent's stop says it stops them too.
  answer = "取消";
  await app.press("id:task-stop");
  await app.waitUntil(() => asked.length === 3);
  expect(asked[2]).toContain("还在做的 2 个子任务也会一起停下");
});

test("parent page: a subtask stopped at the person's request is stopped, not failed; a result shows its first line", async () => {
  const app = await open("./fixtures/AppParent.fixture.tsx", wide);
  await app.waitFor("id:subtask-chip-t7");
  await app.press("id:ctl-sub-stop");
  await app.waitFor("text:按你的话停下了子任务「发票 7 到 12 月」：你说下半年不用算了");
  await app.waitFor("text:子任务「发票 7 到 12 月」停下了");
  expect(app.texts()).not.toContain("子任务「发票 7 到 12 月」没做成");
  expect(app.shows("label:发票 7 到 12 月，停下了")).toBe(true);
  expect(app.shows("label:发票 7 到 12 月，没做成")).toBe(false);
  await app.press("id:ctl-sub-done");
  await app.waitFor("text:子任务「发票 1 到 6 月」做完了");
  expect(app.texts()).toContain("上半年合计 1,204,300 元。");
  expect(has(app, "明细在 result.md")).toBe(false);
  // The stopped subtask's own page says so in its result card.
  await app.press("id:subtask-open-t7");
  await app.waitFor("text:按你的话被父任务停下了");
  expect(app.shows("label:停下了")).toBe(true);
});

test("subtask page: once its parent has finished, the daemon refuses a message and the composer says to write to the parent", async () => {
  const app = await open("./fixtures/AppSubtask.fixture.tsx", wide);
  await app.waitFor("text:收到。含税金额单独加总，运费不计入。");
  await app.press("id:ctl-sub-stop");
  await app.press("id:ctl-parent-done");
  await app.waitFor("text:按你的话被父任务停下了");
  await app.type("label:Prompt", "还有一件事");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => calls(app).includes('POST /tasks/t7/messages {"text":"还有一件事"}'));
  await app.waitFor("id:task-parent-ended");
  expect(app.texts()).toContain("父任务已经结束");
  expect(has(app, "请写给父任务")).toBe(true);
  // The composer is gone meanwhile.
  expect(app.shows("label:Prompt")).toBe(false);
  await app.press("id:task-parent-ended-open");
  await app.waitFor("id:subtask-strip");
  expect(app.texts()).toContain("整理 2025 年的发票和合同");
});

test("activity: subtasks have no rows of their own; the parent's marker, unfolded to its subtasks, each opening its page", async () => {
  const app = await open("./fixtures/AppSubtasks.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.press("活动");
  await app.waitFor("id:task-t5");
  for (const id of ["t6", "t7", "t8"]) expect(app.shows(`id:task-${id}`)).toBe(false);
  expect(app.shows("id:subtask-marker-t5")).toBe(true);
  expect(app.shows("label:3 个子任务")).toBe(true);
  // 正在做 counts the parent once.
  expect(app.shows("id:subtask-row-t6")).toBe(false);
  await app.press("id:task-t5");
  await app.waitFor("id:subtask-row-t6");
  expect(app.shows("id:task-page")).toBe(false);
  expect(app.texts()).toContain("在等回答");
  expect(app.texts()).toContain("12,400 tokens");
  await app.press("id:subtask-row-t8");
  await app.waitFor("id:task-page");
  await app.waitFor("text:合同续约");
  // Back from a subtask returns to its parent.
  await app.press("id:task-back");
  await app.waitFor("id:subtask-strip");
  await app.press("活动");
  await app.waitFor("id:task-t5");
  await app.press("id:task-t5");
  await app.waitFor("text:打开");
  await app.press("text:打开");
  await app.waitFor("id:subtask-strip");
});

test("conversation: only the parent's line, with a small count; a subtask's question does not wait on the person", async () => {
  const app = await open("./fixtures/AppSubtasks.fixture.tsx", wide);
  await app.waitFor("text:整理 2025 年的发票和合同 · 3 个子任务");
  expect(app.texts()).toContain("整理 2025 年的发票和合同 · 3 个子任务");
  for (const id of ["t6", "t7", "t8"]) {
    expect(app.shows(`id:taskline-${id}`)).toBe(false);
    expect(app.shows(`id:question-${id}`)).toBe(false);
  }
  expect(has(app, "自动续约")).toBe(false);
  // Only the hotel task waits for the person.
  await app.waitFor("text:1 件事在等你");
  await app.press("整理 2025 年的发票和合同 · 3 个子任务");
  await app.waitFor("id:subtask-strip");
});

test("phone: the strip starts folded as one line with the state icons, and unfolds", async () => {
  const app = await open("./fixtures/AppParent.fixture.tsx", phone);
  await app.waitFor("id:subtask-strip-toggle");
  expect(app.shows("id:subtask-chip-t6")).toBe(false);
  expect(app.texts()).toContain("3 个子任务");
  expect(app.shows("label:合同续约，等你回答")).toBe(false);
  const strip = app.layout("id:subtask-strip");
  expect((strip?.height ?? 999) < 60).toBe(true);
  // No room for the token line in the bar.
  expect(app.shows("id:task-tokens")).toBe(false);
  await app.press("id:subtask-strip-toggle");
  await app.waitFor("id:subtask-chip-t6");
  // No hover on a phone: the stop control is there.
  expect(app.shows("id:subtask-stop-t6")).toBe(true);
  for (const id of ["subtask-chip-t6", "subtask-chip-t8"]) {
    const box = app.layout(`id:${id}`);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  }
});

test("a daemon without subtasks: no strip, no marker, no token line, the tasks as before", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:比较酒店");
  expect(has(app, "子任务")).toBe(false);
  await app.press("比较酒店");
  await app.waitFor("id:task-page");
  await app.waitFor("text:第 7 轮：再看几家。");
  expect(app.shows("id:subtask-strip")).toBe(false);
  expect(app.shows("id:task-tokens")).toBe(false);
  expect(app.shows("id:task-parent")).toBe(false);
  await app.press("id:task-back");
  await app.press("活动");
  await app.waitFor("id:task-t4");
  expect(app.shows("id:subtask-marker-t4")).toBe(false);
  await app.press("id:task-t4");
  await app.waitFor("id:task-page");
});

test("English: the strip, the rows and the header", async () => {
  const app = await open("./fixtures/AppParent.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("id:subtask-strip");
  expect(app.texts()).toContain("3 subtasks");
  expect(app.texts()).toContain("31,420 tokens in all, with subtasks");
  await app.waitFor("text:Started a subtask: 发票 1 到 6 月");
  expect(app.texts()).toContain("Subtask “合同续约” asks:");
  expect(app.texts()).toContain("Waiting for 3 subtasks' results");
});
