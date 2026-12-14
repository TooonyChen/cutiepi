// A task's own page on the in-memory daemon: the ways in, its conversation (every kind of
// entry, steps folded into runs, live entries and the text being written, older pages),
// talking to the task (an answer, a steer, a reopening, each refusal), the connection coming
// back, leaving, a daemon from before task pages, English and a phone.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1100, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const count = (app: { texts(): string[] }, text: string) => app.texts().filter((t) => t === text).length;
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("ways in: the conversation's status line opens its task, and back returns to the conversation", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:整理待办");
  await app.press("整理待办");
  await app.waitFor("id:task-page");
  await app.waitFor("text:整理好了，一共 3 件事。");
  expect(app.texts()).toContain("整理待办");
  // Its state is an icon in the header, named for screen readers.
  expect(app.shows("label:做完了")).toBe(true);
  expect(calls(app)).toContain('WS {"type":"follow_task","taskId":"t1"}');
  // The main conversation is gone from the window meanwhile.
  expect(app.shows("text:下周带爸妈去大阪，帮我留意机票。")).toBe(false);
  await app.press("id:task-back");
  await app.waitFor("text:下周带爸妈去大阪，帮我留意机票。");
  expect(app.shows("id:task-page")).toBe(false);
  await app.waitUntil(() => calls(app).includes('WS {"type":"unfollow_task","taskId":"t1"}'));
});

test("ways in: a status line that opens a page points right, not down", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:比较酒店");
  // One right chevron for each of the four tasks' lines, none of them turning to open in place.
  expect(app.count("id:thinking-go")).toBe(4);
  const old = await open("./fixtures/AppTasksOld.fixture.tsx", wide);
  await old.waitFor("text:整理待办");
  await old.wait(300);
  expect(old.count("id:thinking-go")).toBe(0);
});

test("ways in: a task's row on the activity page opens it, and back returns to the activity page", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.press("活动");
  await app.waitFor("text:正在做");
  await app.press("id:task-t4");
  await app.waitFor("id:task-page");
  await app.waitFor("text:比较酒店");
  expect(calls(app)).toContain('WS {"type":"follow_task","taskId":"t4"}');
  await app.press("id:task-back");
  await app.waitFor("text:正在做");
  expect(app.texts()).toContain("已完成");
});

test("icons, not words: a task's state is an icon in the conversation, on the activity page and on its page", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:比较酒店");
  // The status lines say which task; how it stands is the icon, named for screen readers.
  for (const word of ["正在比较酒店", "订酒店：等你回答", "做完了：整理待办"]) expect(app.texts()).not.toContain(word);
  expect(app.shows("label:正在做")).toBe(true);
  expect(app.shows("label:等你回答")).toBe(true);
  await app.press("活动");
  await app.waitFor("text:正在做");
  // At work a turning ring, waiting a clock; the amount is how long, not a word.
  expect(app.texts()).not.toContain("进行中");
  expect(app.texts()).not.toContain("等你回答");
  expect(app.texts()).toContain("30 分钟");
  await app.press("id:task-t4");
  await app.waitFor("id:task-status");
  expect(app.shows("label:正在做")).toBe(true);
  // The run in progress turns beside its folded line.
  expect(app.count("id:run-working")).toBe(1);
});

test("ways in: the question card's task chip opens the waiting task, its question above the composer, which has the focus", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("id:task-question");
  expect(app.texts()).toContain("订酒店");
  expect(app.shows("label:等你回答")).toBe(true);
  // The question twice: where it was asked, and prominently above the composer.
  expect(count(app, "要订带早餐的房间吗？")).toBe(1);
  expect(app.texts()).toContain("它问：要订带早餐的房间吗？");
  // The composer has the focus: a key typed goes into it.
  await app.wait(200);
  await app.keyboard.press("y");
  expect(app.value("label:Prompt")).toBe("y");
});

test("live: only the authoritative current question gets an answer card, even when older history is visible", async () => {
  const app = await open("./fixtures/AppTaskPendingQuestion.fixture.tsx", wide);
  await app.waitFor("text:它问：要订带早餐的房间吗？");
  expect(app.shows("id:task-question")).toBe(false);
  await app.type("label:Prompt", "先检查已完成的步骤");
  await app.submit("label:Prompt");
  await app.waitFor("id:task-refusal");
  expect(app.value("label:Prompt")).toBe("先检查已完成的步骤");
  expect(calls(app)).not.toContain("POST /tasks/t2/");

  await app.press("id:ctl-deliver-question");
  await app.waitFor("id:task-question");
  expect(app.texts()).toContain("需要无烟房吗？");
  await app.clear("label:Prompt");
  await app.type("label:Prompt", "需要无烟房");
  await app.submit("label:Prompt");
  await app.waitUntil(() => calls(app).includes('POST /tasks/t2/questions/q2/answer {"text":"需要无烟房"}'));
  expect(calls(app)).not.toContain("/questions/q1/answer");
});

test("live: opening a task after a missed timeout trusts its thread over equal-timestamp list history", async () => {
  const app = await open("./fixtures/AppTaskPendingQuestion.fixture.tsx", wide);
  await app.waitFor("id:task-page");
  await app.press("id:task-back");
  await app.press("id:ctl-original-question-id");
  await app.waitFor("text:要订带早餐的房间吗？");
  await app.press("id:ctl-missed-timeout");
  await app.press("id:question-chip-t2");
  await app.waitFor("text:它问：要订带早餐的房间吗？");
  expect(app.shows("id:task-question")).toBe(false);
  await app.type("label:Prompt", "先看看已经完成的步骤");
  await app.submit("label:Prompt");
  await app.waitUntil(() => calls(app).includes('POST /tasks/t2/continue {"text":"先看看已经完成的步骤"}'));
  expect(calls(app)).not.toContain("/questions/q1/answer");
});

test("ways in: the main conversation's 回复 still answers through the assistant", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("回复");
  await app.type("label:Prompt", "要带早餐");
  await app.submit("label:Prompt");
  await app.waitUntil(() => calls(app).includes('WS {"type":"user_message","text":"要带早餐"'));
  expect(calls(app)).not.toContain("POST /tasks/t2/messages");
  expect(app.shows("id:task-page")).toBe(false);
});

test("entries: every kind the API documents, a reopened task's count, and an unknown kind as nothing", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.press("活动");
  await app.press("id:task-t3");
  await app.waitFor("text:任务说明：查机票：上海到大阪 12 月 20 日，记下最低价。");
  // The task a trigger started is named after the trigger.
  expect(app.texts()).toContain("大阪机票降价");
  expect(app.shows("label:重新打开过 1 次")).toBe(true);
  expect(app.texts()).toContain("它问：只看直飞吗？");
  expect(app.texts()).toContain("cutiepi 替你回答：只看直飞。");
  expect(app.texts()).toContain("运行了 1 条命令");
  expect(app.texts()).toContain("它交出去的任务说：比价任务说：最低 1460 元。");
  expect(has(app, "你重新打开了这个任务，今天 08:30")).toBe(true);
  expect(app.texts()).toContain("回程也查一下。");
  expect(app.texts()).toContain("没有得到回答：The task ended before anyone answered.");
  expect(count(app, "最低 1460 元，比昨天低 120 元。")).toBe(2);
  expect(has(app, "an entry of a kind the app does not know")).toBe(false);
  await app.press("id:task-back");
  // A waiting task: a notice as a quiet line, and its failed step counted in the fold.
  await app.press("对话");
  await app.press("id:question-chip-t2");
  await app.waitFor("text:模型请求失败了一次，已经重试。");
  expect(app.texts()).toContain("运行了 2 条命令，1 条出错");
  // What the session wrote is its Markdown.
  expect(has(app, "附近的酒店。")).toBe(true);
});

test("entries: the person's answer is on the right, saying they answered", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("id:task-question");
  await app.type("label:Prompt", "要，带早餐");
  await app.submit("label:Prompt");
  await app.waitFor("text:你回答了");
  expect(count(app, "要，带早餐")).toBe(1);
});

test("steps: a run folds into one line that opens, and each step opens to its output", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:整理待办");
  await app.press("整理待办");
  // Folded: one line that counts the commands, and nothing of any of them.
  await app.waitFor("text:运行了 3 条命令");
  for (const hidden of ["read", "bash", "write", "wc -l todo.md", "todo.md", "result.md"]) expect(app.texts()).not.toContain(hidden);
  // Opened once: each step is its icon, its tool's name and a chevron; still no command, path or address.
  await app.press("运行了 3 条命令");
  await app.waitFor("text:bash");
  expect(app.texts()).toContain("read");
  expect(app.texts()).toContain("write");
  for (const hidden of ["wc -l todo.md", "todo.md", "result.md", "3 todo.md"]) expect(app.texts()).not.toContain(hidden);
  // A row opened: the code blocks.
  await app.press("id:step-row-call_4");
  // Opened, a step is two code blocks: what it was called with, and what came back.
  await app.waitFor("id:step-output-4");
  expect(app.texts()).toContain("命令");
  expect(app.texts()).toContain("输出");
  expect(app.texts()).toContain("3 todo.md");
  // The output was cut by the daemon, and the page says so under it.
  expect(app.texts()).toContain("一共 5000 个字，这里只有开头");
  // Copy puts the exact text on the clipboard.
  await app.press("id:step-input-4-copy");
  expect(app.clipboard()).toBe("wc -l todo.md");
  await app.press("id:step-output-4-copy");
  expect(app.clipboard()).toBe("3 todo.md");
  // The button says so, in shadcn-nsh's own words.
  await app.waitFor("label:已拷贝");
  // A file tool's input is its path.
  await app.press("id:step-row-call_3");
  await app.waitFor("id:step-input-3");
  expect(app.texts()).toContain("路径");
  await app.press("运行了 3 条命令");
  await app.waitUntil(() => !app.shows("text:wc -l todo.md") && !app.shows("text:bash"));
});

test("steps: a run with a step in progress is one folded line in the running wording, with a turning icon", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  expect(app.count("id:run-working")).toBe(1);
  // Folded by default: no tool names and no commands; the line at the bottom names the tool.
  expect(app.texts().filter((t) => t === "bash")).toHaveLength(1);
  expect(app.texts()).not.toContain("curl -s https://example.com/hotel/70");
  expect(app.count("id:step-running")).toBe(0);
  // Opened: the tool names, the one in progress turning; a row opened: its command.
  await app.press("正在运行 10 条命令");
  await app.waitFor("id:step-row-call_78");
  expect(app.count("id:step-running")).toBe(1);
  expect(app.texts()).not.toContain("curl -s https://example.com/hotel/70");
  await app.press("id:step-row-call_78");
  await app.waitFor("text:curl -s https://example.com/hotel/70");
  expect(app.shows("label:正在做")).toBe(true);
  expect(app.shows("id:task-stop")).toBe(true);
});

test("steps: the run's line turns from Running to Ran when its last step ends, live; a failed last step ends it too", async () => {
  for (const [control, after] of [
    ["stepDone", "运行了 10 条命令"],
    ["stepFail", "运行了 10 条命令，1 条出错"],
  ] as const) {
    const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
    await app.waitFor("text:正在运行 10 条命令");
    await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
    await app.press(`id:ctl-${control}`);
    await app.waitFor(`text:${after}`);
    expect(app.shows("text:正在运行 10 条命令")).toBe(false);
    expect(app.count("id:run-working")).toBe(0);
  }
});

test("steps: Running and Ran, one and many, in both languages", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  await app.press("id:ctl-single");
  await app.waitFor("text:正在运行 1 条命令");
  expect(app.texts()).toContain("运行了 10 条命令");
  await app.press("id:ctl-stepDone");
  await app.waitFor("text:运行了 1 条命令");
  const en = await open("./fixtures/AppTaskDirect.fixture.tsx", { ...wide, storage: english });
  await en.waitFor("text:Running 10 commands");
  await en.waitUntil(() => calls(en).includes('WS {"type":"follow_task","taskId":"t4"}'));
  await en.press("id:ctl-single");
  await en.waitFor("text:Running 1 command");
  expect(en.texts()).toContain("Ran 10 commands");
  await en.press("id:ctl-stepDone");
  await en.waitFor("text:Ran 1 command");
});

test("tool output is plain text: markup, Markdown and links in it are shown as written and never followed", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("text:运行了 2 条命令，1 条出错");
  await app.press("运行了 2 条命令，1 条出错");
  await app.waitFor("text:browser_navigate");
  expect(app.texts()).not.toContain("https://example.com/hotels");
  await app.press("id:step-row-call_3");
  // In the output's code block, each line as written: no tags, Markdown or links made of it.
  await app.waitFor("id:step-output-3");
  expect(app.texts()).toContain("网址");
  expect(app.texts()).toContain('<b>酒店 A</b> 每晚 <a href="https://example.com/a">720 元</a>\n**加粗** [链接](https://example.com/b) <img src="https://example.com/x.png">');
  expect(app.texts()).not.toContain("酒店 A");
  expect(app.texts()).not.toContain("链接");
  // Copy gives the exact text that came back, markup and line break included.
  await app.press("id:step-output-3-copy");
  expect(app.clipboard()).toBe('<b>酒店 A</b> 每晚 <a href="https://example.com/a">720 元</a>\n**加粗** [链接](https://example.com/b) <img src="https://example.com/x.png">');
  await app.wait(200);
  expect(app.openedUrls()).toEqual([]);
  // A failed step keeps its icon, and its error output is in the block.
  expect(has(app, "出错")).toBe(true); // only the fold's count
  await app.press("id:step-row-call_4");
  await app.waitFor("id:step-output-4");
  expect(app.texts()).toContain("rate limited");
});

test("steps: a running step shows its command at once, and its output once it has one", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  // Opened while it runs: its command at once, and no output yet.
  await app.press("正在运行 10 条命令");
  await app.press("id:step-row-call_78");
  await app.waitFor("id:step-input-78");
  expect(app.texts()).toContain("curl -s https://example.com/hotel/70");
  expect(app.shows("id:step-output-78")).toBe(false);
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  // The step ends and the next starts in the same run; the open row shows its output as it arrives.
  await app.press("id:ctl-step");
  await app.waitFor("id:step-output-78");
  await app.waitFor("text:正在运行 11 条命令");
  expect(app.texts()).toContain("<script>alert(1)</script> & **not bold**");
});

test("live: the text being written shows as it comes, the finished entry replaces it, and steps arrive", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  await app.press("id:ctl-step");
  // The new step joins the run; folded, nothing of it shows but the tool's name at the bottom.
  await app.waitFor("text:正在运行 11 条命令");
  expect(app.texts().filter((t) => t === "browser_snapshot")).toHaveLength(1);
  expect(app.texts()).not.toContain("https://example.com/page/79");
  // The step that finished has its output as plain text.
  await app.press("正在运行 11 条命令");
  await app.press("id:step-row-call_78");
  await app.waitFor("text:<script>alert(1)</script> & **not bold**");
  await app.press("id:ctl-delta");
  await app.waitUntil(() => has(app, "我比较了三家，A 最便宜。"));
  // While it writes, the line that says what it does gives way to the text.
  expect(app.shows("id:task-headline")).toBe(false);
  await app.press("id:ctl-said");
  await app.waitUntil(() => app.shows("id:task-headline"));
  expect(app.texts().filter((t) => t.includes("我比较了三家，A 最便宜。"))).toHaveLength(1);
});

test("live: the task finishing shows its result, and the composer says writing reopens it", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  await app.press("id:ctl-finish");
  await app.waitFor("text:A 最便宜，每晚 700 元。");
  await app.waitFor("label:做完了");
  expect(app.shows("id:task-headline")).toBe(false);
  expect(app.shows("id:task-stop")).toBe(false);
  expect(app.shows("id:run-working")).toBe(false);
  expect(app.texts()).toContain("运行了 11 条命令");
  expect(app.shows("text:在这里写点什么，会重新打开这个任务")).toBe(true);
});

test("older pages: scrolling to the top loads the steps before the first page, back to the brief", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  // The first page holds the newest 50 entries; reaching the top asks for the ones before them.
  for (let i = 0; i < 6 && !app.shows("text:任务从这里开始"); i++) {
    await app.scroll("id:task-page", -20000);
    await app.wait(300);
  }
  await app.waitFor("text:任务从这里开始");
  expect(app.texts()).toContain("任务说明：比较酒店：比较难波站附近三家酒店的价格和评价。");
  expect(count(app, "第 1 轮：再看几家。")).toBe(1);
  expect(count(app, "第 7 轮：再看几家。")).toBe(1);
});

test("talking: an answer to the waiting question resolves its card and the task works again", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("id:task-question");
  expect(app.shows("text:回答它的问题")).toBe(true);
  await app.type("label:Prompt", "要带早餐");
  await app.submit("label:Prompt");
  await app.waitFor("text:已经回答了它的问题");
  expect(calls(app)).toContain('POST /tasks/t2/questions/q1/answer {"text":"要带早餐"}');
  await app.waitUntil(() => !app.shows("id:task-question"));
  await app.waitFor("label:正在做");
  expect(app.shows("text:回复任务")).toBe(true);
});

test("talking: a draft begun for an older question is never submitted to the new one", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("id:task-question");
  await app.type("label:Prompt", "这条是给早餐问题的");
  await app.press("id:ctl-next-question");
  await app.waitFor("text:它问：需要无烟房吗？");
  await app.submit("label:Prompt");
  await app.waitFor("id:task-refusal");
  expect(app.value("label:Prompt")).toBe("这条是给早餐问题的");
  expect(calls(app)).not.toContain("POST /tasks/t2/");
  await app.clear("label:Prompt");
  await app.type("label:Prompt", "需要无烟房");
  await app.submit("label:Prompt");
  await app.waitFor("text:已经回答了它的问题");
  expect(calls(app)).toContain('POST /tasks/t2/questions/q2/answer {"text":"需要无烟房"}');
});

test("talking: an older daemon does not send an answer as a generic message", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("id:task-question");
  await app.press("id:ctl-old-answer-api");
  await app.type("label:Prompt", "留在输入框里");
  await app.submit("label:Prompt");
  await app.waitFor("text:消息未发送。请升级守护进程后再在任务页安全发送。");
  expect(calls(app)).toContain("POST /tasks/t2/questions/q1/answer");
  expect(calls(app)).not.toContain("POST /tasks/t2/messages");
  expect(app.value("label:Prompt")).toBe("留在输入框里");
  expect(app.shows("id:task-question")).toBe(true);
});

test("talking: a message to a running task steers it and shows once", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  expect(app.shows("text:回复任务")).toBe(true);
  await app.type("label:Prompt", "只看评分 8 分以上的");
  await app.submit("label:Prompt");
  await app.waitFor("text:已转告任务，它做完手上这一步就会看到。");
  expect(calls(app)).toContain('POST /tasks/t4/continue {"text":"只看评分 8 分以上的"}');
  await app.wait(300);
  expect(count(app, "只看评分 8 分以上的")).toBe(1);
  expect(app.value("label:Prompt")).toBe("");
});

test("talking: a message to a finished task reopens it", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await app.waitFor("text:整理待办");
  await app.press("整理待办");
  await app.waitFor("text:整理好了，一共 3 件事。");
  expect(app.shows("id:task-stop")).toBe(false);
  expect(app.shows("text:在这里写点什么，会重新打开这个任务")).toBe(true);
  await app.type("label:Prompt", "再加一件：买牛奶");
  await app.submit("label:Prompt");
  await app.waitFor("text:任务重新打开了");
  await app.waitUntil(() => has(app, "你重新打开了这个任务，今天"));
  await app.waitFor("label:重新打开过 1 次");
  expect(app.shows("label:正在做")).toBe(true);
  expect(count(app, "再加一件：买牛奶")).toBe(1);
  await app.waitFor("id:task-stop");
});

test("talking: each refusal says why in the app's words, an unknown code keeps the daemon's reason, and the text stays", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  const cases: Array<[string, string]> = [
    ["unknown_task", "没有这个任务。"],
    ["task_not_live", "这个任务标着在做，但 cutiepi 里没有在跑它，联系不上。"],
    ["task_busy", "任务正在收尾，过一会儿再发。"],
    ["shutting_down", "cutiepi 正在关闭，消息没发出去。"],
    ["no_model", "还没有设置模型，没法重新打开任务。"],
    ["live_sessions_full", "同时在做的任务已经到上限了。等一个做完，或者停掉一个，再发。"],
    ["transcript_missing", "这个任务的记录文件没有了，没法重新打开。"],
    ["reopen_failed", "任务没能重新开始，稍后再试。"],
    ["brand_new_code", "没发出去：The daemon refused it (brand_new_code)."],
  ];
  for (const [code, text] of cases) {
    await app.press(`id:ctl-refuse-${code}`);
    await app.clear("label:Prompt");
    await app.type("label:Prompt", `试试 ${code}`);
    await app.submit("label:Prompt");
    await app.waitFor(`text:${text}`);
    // Not sent: the words are back in the composer, and no bubble stays.
    await app.waitUntil(() => app.value("label:Prompt") === `试试 ${code}`);
    expect(count(app, `试试 ${code}`)).toBe(0);
  }
});

test("reconnect: following again catches up on what was missed, with nothing twice", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  await app.press("id:ctl-delta");
  await app.waitUntil(() => has(app, "我比较了三家，A 最便宜。"));
  await app.press("id:ctl-drop");
  // The pieces of a reply cut off by the drop do not stay.
  await app.waitUntil(() => !has(app, "我比较了三家，A 最便宜。"));
  await app.waitUntil(() => calls(app).split('WS {"type":"follow_task","taskId":"t4"}').length === 3, { timeout: 5000 });
  await app.waitFor("text:断线时写的第二句。");
  expect(count(app, "断线时写的第一句。")).toBe(1);
  expect(count(app, "断线时写的第二句。")).toBe(1);
  expect(count(app, "第 7 轮：再看几家。")).toBe(1);
  expect(count(app, "正在运行 10 条命令")).toBe(1);
});

test("reconnect: a step completed offline updates in place without a new entry", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  // The fake daemon replays only its newest entry when following. Keep the step
  // before that entry, so this exercises HTTP catch-up rather than the replay.
  await app.press("id:ctl-said");
  await app.waitFor("text:我比较了三家，A 最便宜。");
  await app.press("id:ctl-dropAndCompleteStep");
  await app.waitUntil(() => calls(app).split('WS {"type":"follow_task","taskId":"t4"}').length === 3, { timeout: 5000 });
  await app.waitUntil(() => !app.shows("text:正在运行 10 条命令"));
  expect(app.count("id:run-working")).toBe(0);
  expect(app.texts()).toContain("运行了 10 条命令");
});

test("leaving: going to another page stops following the task", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.press("记忆");
  await app.waitFor("text:长期笔记");
  await app.waitUntil(() => calls(app).includes('WS {"type":"unfollow_task","taskId":"t4"}'));
  expect(app.shows("id:task-page")).toBe(false);
});

test("stop: 停止 asks first, and only a yes stops the task", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return answer;
  });
  await app.press("id:task-stop");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("停止这个任务？");
  await app.wait(200);
  expect(calls(app)).not.toContain("POST /tasks/t4/cancel");
  answer = "停止";
  await app.press("id:task-stop");
  await app.waitUntil(() => calls(app).includes("POST /tasks/t4/cancel"));
  await app.waitFor("label:没做成");
});

test("too old: a daemon without task pages keeps the status line in place and the rows as they were", async () => {
  const app = await open("./fixtures/AppTasksOld.fixture.tsx", wide);
  await app.waitFor("text:整理待办");
  // The app found out from a task it lists (a 404 on its conversation) before anything is pressed.
  await app.wait(300);
  await app.press("整理待办");
  await app.waitUntil(() => app.texts().some((t) => t.includes("结果：整理好了，一共 3 件事。")));
  expect(app.shows("id:task-page")).toBe(false);
  expect(calls(app)).not.toContain("follow_task");
  // The question card's chip is plain.
  await expect(app.press("id:question-chip-t2")).rejects.toThrow();
  expect(app.shows("id:task-page")).toBe(false);
  await app.press("活动");
  await app.press("id:task-t2");
  await app.waitFor("text:停止");
  expect(app.shows("id:task-page")).toBe(false);
});

test("too old: a task's page opened on a daemon without task pages says so", async () => {
  const app = await open("./fixtures/AppTaskOldDirect.fixture.tsx", wide);
  await app.waitFor("id:task-too-old");
  expect(app.texts()).toContain("这个 cutiepi 版本太旧，打不开任务");
  await app.press("id:task-back");
  await app.waitFor("text:下周带爸妈去大阪，帮我留意机票。");
  // The socket's refusal of follow_task is not a message of the conversation.
  expect(has(app, "unrecognised message")).toBe(false);
});

test("English: the task page in English", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("id:question-chip-t2");
  await app.press("id:question-chip-t2");
  await app.waitFor("id:task-question");
  expect(app.texts()).toContain("Back");
  expect(app.shows("label:Waiting for you")).toBe(true);
  expect(app.texts()).toContain("It asks: 要订带早餐的房间吗？");
  expect(app.texts()).toContain("Ran 2 commands, 1 failed");
  await app.press("Ran 2 commands, 1 failed");
  await app.press("id:step-row-call_4");
  await app.waitFor("id:step-output-4");
  expect(app.texts()).toContain("Command");
  expect(app.texts()).toContain("Output");
  expect(app.shows("label:Copy")).toBe(true);
  expect(app.shows("text:Answer its question")).toBe(true);
  await app.press("id:ctl-refuse-task_busy");
  await app.type("label:Prompt", "hello");
  await app.submit("label:Prompt");
  await app.waitFor("text:The task is just wrapping up. Send it again in a moment.");
  await app.press("id:task-back");
  await app.waitFor("text:整理待办");
  await app.press("整理待办");
  await app.waitFor("text:This is where the task began");
  expect(app.texts()).toContain("Ran 3 commands");
  expect(app.shows("text:Writing here reopens the task")).toBe(true);
});

test("phone: the task's page fills the screen, and back returns", async () => {
  const app = await open("./fixtures/AppTasks.fixture.tsx", phone);
  await app.waitFor("text:比较酒店");
  await app.press("比较酒店");
  await app.waitFor("text:正在运行 10 条命令");
  const page = app.layout("id:task-page");
  expect(page?.width).toBe(390);
  expect(page?.x).toBe(0);
  expect(app.shows("id:task-back")).toBe(true);
  expect(app.shows("id:task-stop")).toBe(true);
  await app.press("id:task-back");
  await app.waitFor("text:下周带爸妈去大阪，帮我留意机票。");
});

test("reload: an address that names a task opens its page", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", {
    ...wide,
    modules: { nsh: { "UrlScheme.url": "http://127.0.0.1:4718/#task=t3" } },
  });
  await app.waitFor("id:task-page");
  await app.waitFor("text:最低 1460 元，比昨天低 120 元。");
});

/** The toast and the composer do not overlap (the toast covers no control of the composer). */
function clear(app: { layout(selector: string): { x: number; y: number; width: number; height: number } | null }, composer: string, toast: string) {
  const c = app.layout(composer);
  const t = app.layout(toast);
  expect(c).not.toBe(null);
  expect(t).not.toBe(null);
  if (!c || !t) return;
  const apart = c.y + c.height <= t.y || t.y + t.height <= c.y || c.x + c.width <= t.x || t.x + t.width <= c.x;
  expect(apart).toBe(true);
}

test("toasts: the composer moves out of a toast's way, on a narrow desktop and on a phone", async () => {
  for (const size of [{ width: 1100, height: 900, platform: "web" as const, ...zh }, phone]) {
    const app = await open("./fixtures/AppTaskDirect.fixture.tsx", size);
    await app.waitFor("text:正在运行 10 条命令");
    const before = app.layout("id:task-composer");
    // The longest refusal text that the controls on a phone reach: it wraps there.
    await app.press("id:ctl-refuse-task_not_live");
    await app.type("label:Prompt", "试试");
    await app.submit("label:Prompt");
    await app.waitFor("id:task-refusal");
    await app.wait(400);
    clear(app, "id:task-composer", "id:task-refusal");
    // Once the toast has gone, the composer is back where it was.
    await app.waitUntil(() => !app.shows("id:task-refusal"), { timeout: 8000 });
    await app.waitUntil(() => app.layout("id:task-composer")?.y === before?.y, { timeout: 3000 });
  }
});

test("toasts: one still showing when the conversation opens does not cover its composer", async () => {
  // On a phone, where the toast sits at the bottom centre, right over a composer that did not move.
  const app = await open("./fixtures/AppTasks.fixture.tsx", phone);
  await app.waitFor("text:昨天");
  await app.press("label:菜单");
  await app.press("活动");
  await app.press("id:task-osaka-flights");
  await app.press("立即运行");
  await app.waitFor("text:已经开始");
  await app.press("label:菜单");
  await app.press("对话");
  await app.waitFor("id:chat-composer");
  await app.wait(400);
  expect(app.shows("text:已经开始")).toBe(true);
  clear(app, "id:chat-composer", "id:trigger-fire");
});

test("header: tasks at work say so, counted, once nothing waits for the person; English too", async () => {
  const app = await open("./fixtures/AppRunning.fixture.tsx", wide);
  await app.waitFor("text:2 个任务在进行");
  expect(app.texts()).not.toContain("空闲");
  await app.press("id:ctl-finish");
  await app.waitFor("text:1 个任务在进行");
  const en = await open("./fixtures/AppRunning.fixture.tsx", { ...wide, storage: english });
  await en.waitFor("text:2 tasks running");
  await en.press("id:ctl-finish");
  await en.waitFor("text:1 task running");
  // Something waiting for the person still comes first.
  const waiting = await open("./fixtures/AppTasks.fixture.tsx", wide);
  await waiting.waitFor("text:1 件事在等你");
  expect(waiting.texts()).not.toContain("1 个任务在进行");
});

test("live: blank streamed text shows no bubble and keeps the headline; a step ends text that never became an entry", async () => {
  const app = await open("./fixtures/AppTaskDirect.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await app.waitUntil(() => calls(app).includes('WS {"type":"follow_task","taskId":"t4"}'));
  await app.waitUntil(() => app.shows("id:task-headline"));
  await app.press("id:ctl-blankDelta");
  await app.wait(150);
  expect(app.shows("id:task-headline")).toBe(true);
  // Words that were being written when the session went on to its next step go with it.
  await app.press("id:ctl-delta");
  await app.waitUntil(() => has(app, "我比较了三家，A 最便宜。"));
  expect(app.shows("id:task-headline")).toBe(false);
  await app.press("id:ctl-step");
  await app.waitFor("text:正在运行 11 条命令");
  await app.waitUntil(() => app.shows("id:task-headline"));
  expect(has(app, "我比较了三家，A 最便宜。")).toBe(false);
});
