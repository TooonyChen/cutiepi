// Follow-ups on the in-memory daemon: where they show (the activity page's 在留意 and the
// sidebar), their states as icons and their times in words, a follow-up's page with its
// history and evidence as plain text, 现在检查 and each refusal, 结束跟进 and 删除 asking first,
// the list kept live, a daemon from before follow-ups, the empty state, English and a phone.

import { expect, open, test } from "nsh/test";
import { MARKUP_EVIDENCE, MARKUP_OBSERVATION, MARKUP_STEP_OUTPUT } from "./fixtures/fakeDaemon";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1100, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const count = (app: { texts(): string[] }, text: string) => app.texts().filter((t) => t === text).length;
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("rows: 在留意 holds scheduled work and things being watched apart, each follow-up with its state as an icon", async () => {
  const app = await open("./fixtures/AppFollowups.fixture.tsx", wide);
  await app.waitFor("text:盯着的事");
  expect(app.texts()).toContain("按时做的事");
  // The triggers stay as they were, under their own heading.
  expect(app.texts()).toContain("每天 08:00");
  // The section counts both kinds: two triggers and three active follow-ups.
  expect(app.texts()).toContain("5");
  // Each active follow-up in the list and in the sidebar; how it stands is its icon, named for screen readers.
  for (const title of ["大阪机票 3 月 2 日", "顺丰快递 SF1234", "演唱会退票"]) expect(count(app, title)).toBe(2);
  expect(app.shows("id:followup-state-f1")).toBe(true);
  expect(app.count("label:大阪机票 3 月 2 日，最近有变化")).toBe(2);
  expect(app.count("label:顺丰快递 SF1234，正在盯着")).toBe(2);
  expect(app.count("label:演唱会退票，没法检查")).toBe(2);
  for (const word of ["最近有变化", "正在盯着", "没法检查"]) expect(app.texts()).not.toContain(word);
  // When it was looked at and when it is next, in words, and the last thing seen, as text.
  expect(app.texts()).toContain("2 小时前看过，明天 08:00 再看");
  expect(has(app, "3 小时前看过，")).toBe(true);
  expect(app.texts()).toContain("已到上海转运中心");
  expect(app.texts()).toContain(MARKUP_OBSERVATION);
  // One that keeps coming back unknown says it is looked at less often.
  expect(has(app, "查不到，改为每 2 天看一次，")).toBe(true);
  // A trigger in the sidebar says it runs on a schedule.
  expect(app.shows("label:大阪机票降价，按时做的事")).toBe(true);
  // The ended one is folded at the end, and never in the sidebar.
  expect(app.texts()).not.toContain("护照续办进度");
  await app.press("id:followups-ended-toggle");
  await app.waitFor("text:护照续办进度");
  expect(count(app, "护照续办进度")).toBe(1);
  expect(app.shows("label:护照续办进度，已结束，条件达成")).toBe(true);
  expect(has(app, "结束，3 天前看过")).toBe(true);
  await app.press("id:followups-ended-toggle");
  await app.waitUntil(() => !app.texts().includes("护照续办进度"));
});

test("detail: what is watched, how, until when, the last thing seen, and the checks newest first", async () => {
  const app = await open("./fixtures/AppFollowups.fixture.tsx", wide);
  await app.waitFor("text:盯着的事");
  await app.press("id:followup-f2");
  await app.waitFor("id:followup-page");
  expect(app.texts()).toContain("顺丰快递 SF1234");
  expect(app.shows("label:正在盯着")).toBe(true);
  expect(app.texts()).toContain("用户的快递 SF1234，到了驿站就告诉用户。");
  expect(app.texts()).toContain("在快递查询页查 SF1234 的物流状态。");
  expect(app.texts()).toContain("签收了，或者到了驿站。");
  expect(app.texts()).toContain("每天");
  expect(app.texts()).toContain("2 小时前看到的");
  expect(app.texts()).toContain("2 小时前看过，明天 08:00 再看");
  expect(app.shows("label:没有变化")).toBe(true);
  // An active item can be ended, not deleted.
  expect(app.shows("id:followup-end")).toBe(true);
  expect(app.shows("id:followup-delete")).toBe(false);
  await app.press("id:followup-back");
  await app.waitFor("text:盯着的事");
  expect(app.shows("id:followup-page")).toBe(false);
  // One that cannot be checked: its unknown checks with why.
  await app.press("id:followup-f3");
  await app.waitFor("id:followup-page");
  expect(app.shows("label:没法检查")).toBe(true);
  expect(app.count("label:没看出来")).toBe(5);
  expect(app.texts()).toContain("页面要登录才能看");
  const texts = app.texts();
  expect(texts.indexOf("页面要登录才能看")).toBeLessThan(texts.indexOf("页面打不开"));
});

test("detail: a check's record shows what it did in three levels, its output as text, with time and tokens; a back-off in words", async () => {
  const app = await open("./fixtures/AppFollowupCannot.fixture.tsx", wide);
  await app.waitFor("id:followup-page");
  await app.waitFor("id:followup-backoff");
  expect(app.texts()).toContain("查不到，改为每 2 天看一次");
  // The when line does not say it twice.
  expect(app.texts().filter((t) => t.includes("查不到")).length).toBe(1);
  // The newest check's record: one folded line, nothing of what the tool was given.
  await app.waitFor("id:check-0-trace");
  expect(app.texts()).toContain("运行了 1 条命令，1 条出错");
  expect(app.texts()).toContain("用了 5 分钟 · 41,200 tokens · 到时间停了 · 这次一起查了另外 1 件 · 另有 4 步没有记下");
  // Only the item's own 怎么看 names the address; the step's input stays folded.
  expect(app.texts().filter((t) => t.includes("tickets.example.com/show/42"))).toHaveLength(1);
  // Opened: the tools' names; a step opened: its input and output in code blocks.
  await app.press("运行了 1 条命令，1 条出错");
  await app.waitFor("text:web_fetch");
  await app.press("id:step-row-check6-1");
  await app.waitFor("id:step-output-6001");
  expect(app.texts()).toContain("网址");
  expect(app.texts()).toContain("The page asks to sign in.");
  // Older checks whose record is not kept show none.
  expect(app.shows("id:check-3-trace")).toBe(false);
});

test("detail: a changed check's record, its step output shown as written", async () => {
  const app = await open("./fixtures/AppFollowupChanged.fixture.tsx", wide);
  await app.waitFor("id:check-0-trace");
  expect(app.texts()).toContain("运行了 2 条命令");
  expect(app.texts()).toContain("用了 8 秒 · 5,120 tokens");
  // The second check says it keeps a record, but the daemon has none any more (404): nothing shows.
  await app.wait(300);
  expect(app.shows("id:check-1-trace")).toBe(false);
  await app.press("运行了 2 条命令");
  await app.press("id:step-row-check3-1");
  await app.waitFor("id:step-output-3001");
  expect(app.texts()).toContain(MARKUP_STEP_OUTPUT);
  expect(app.shows("label:打开 javascript:alert(4)")).toBe(false);
  expect(app.count("id:evidence-link")).toBe(1);
});

test("old daemon: without check numbers or records the page shows no steps and nothing breaks", async () => {
  const app = await open("./fixtures/AppFollowupNoTraces.fixture.tsx", wide);
  await app.waitFor("text:大阪机票降到 1980 元了，比上次低 400 元。");
  await app.wait(300);
  expect(app.shows("id:check-0-trace")).toBe(false);
  expect(app.shows("id:followup-notification-unconfirmed")).toBe(false);
  expect(has(app, "运行了")).toBe(false);
  expect(has(app, "tokens")).toBe(false);
  await app.press("id:followup-back");
  await app.waitFor("text:盯着的事");
  // No back-off without the field: the item that cannot be checked says when it was looked at.
  expect(has(app, "查不到")).toBe(false);
  expect(app.count("label:演唱会退票，没法检查")).toBe(2);
});

test("detail: a changed check's sentence, observation and evidence are literal text, and only an https address is a link", async () => {
  const app = await open("./fixtures/AppFollowupChanged.fixture.tsx", wide);
  await app.waitFor("id:followup-page");
  await app.waitFor("text:大阪机票降到 1980 元了，比上次低 400 元。");
  expect(app.shows("label:最近有变化")).toBe(true);
  expect(app.shows("label:有变化")).toBe(true);
  expect(app.count("label:没有变化")).toBe(2);
  // Newest first: the change comes before the two quiet checks.
  const texts = app.texts();
  expect(texts.indexOf("大阪机票降到 1980 元了，比上次低 400 元。")).toBeLessThan(texts.indexOf("经济舱最低 2380 元"));
  // Markup from the page is shown as it was written, never run or rendered.
  expect(count(app, MARKUP_OBSERVATION)).toBe(2);
  for (const line of MARKUP_EVIDENCE) expect(app.texts()).toContain(line);
  expect(has(app, "最低 1980 元 立即预订")).toBe(false);
  // One link, for the https address; none for javascript: in any form.
  expect(app.count("id:evidence-link")).toBe(1);
  expect(app.shows("label:打开 https://example.com/fares/sha-kix?date=0302")).toBe(true);
  expect(app.shows("label:打开 javascript:alert(document.cookie)")).toBe(false);
  expect(app.shows("label:打开 javascript:alert(1)")).toBe(false);
  expect(app.shows("label:打开 javascript:alert(2)")).toBe(false);
  // Nothing was fetched for it: the app asked the daemon only.
  expect(calls(app)).not.toContain("example.com");
});

for (const language of ["en", "zh"] as const) {
  test(`snooze displays the returned end and leaves the later scheduled check alone (${language})`, async () => {
    const app = await open("./fixtures/AppFollowup.fixture.tsx", language === "en" ? { ...wide, storage: english } : phone);
    await app.waitFor("text:已到上海转运中心");
    const scheduled = app.texts().find((t) => t.includes(language === "en" ? "08:00" : "明天 08:00"));
    expect(scheduled).toBeDefined();
    expect(app.shows(language === "en" ? "text:Snooze for 1 hour" : "text:暂停自动检查 1 小时")).toBe(true);
    await app.press("id:followup-snooze");
    await app.waitFor("id:followup-snoozed-until");
    expect(has(app, language === "en" ? "Automatic checks paused until" : "自动检查暂停至")).toBe(true);
    expect(app.texts()).toContain(scheduled!);
    expect(calls(app)).toContain("POST /followups/f2/snooze");
    expect(calls(app)).not.toContain("POST /followups/f2/check");
    await app.press("id:followup-check");
    await app.waitUntil(() => calls(app).includes("POST /followups/f2/check"));
    expect(app.shows("id:followup-snoozed-until")).toBe(true);
  });
}

test("check now: it starts, the item turns in the page, the list and the sidebar, and stops once the check is recorded", async () => {
  const app = await open("./fixtures/AppFollowup.fixture.tsx", wide);
  await app.waitFor("id:followup-page");
  await app.waitFor("text:已到上海转运中心");
  expect(app.shows("label:正在检查")).toBe(false);
  await app.press("id:followup-check");
  await app.waitFor("text:开始检查了，看完会更新在这里。");
  expect(calls(app)).toContain("POST /followups/f2/check");
  await app.waitFor("label:正在检查");
  // The sidebar's row turns too.
  expect(app.shows("label:顺丰快递 SF1234，正在检查")).toBe(true);
  await app.press("id:followup-back");
  await app.waitFor("text:盯着的事");
  expect(app.count("label:顺丰快递 SF1234，正在检查")).toBe(2);
  await app.press("id:followup-f2");
  await app.waitFor("id:followup-page");
  // The check ends: the daemon's followups_changed brings it, and the item stops turning.
  await app.press("id:ctl-fu-done");
  await app.waitFor("text:快递到驿站了。");
  await app.waitUntil(() => !app.shows("label:正在检查"));
  expect(app.shows("label:最近有变化")).toBe(true);
  expect(app.texts()).toContain("已到驿站，取件码 6-2-1031");
  expect(has(app, " · 有人让现在看")).toBe(true);
  // Its record shows what it did.
  await app.waitFor("id:check-0-trace");
  expect(app.texts()).toContain("运行了 1 条命令");
  expect(app.shows("label:打开 https://example.com/track/SF1234")).toBe(true);
});

test("check now: each refusal by its code, in the app's words, and nothing turns", async () => {
  const app = await open("./fixtures/AppFollowup.fixture.tsx", wide);
  await app.waitFor("id:followup-page");
  await app.waitFor("text:已到上海转运中心");
  const words: Record<string, string> = {
    checking: "已经在检查了，等这次看完再试。",
    not_active: "这件事已经结束了，不再检查。",
    no_model: "还没有设置模型，没法检查。",
    unknown_followup: "找不到这件事了，可能已经删除。",
    brand_new_code: "没有开始检查：The daemon refused it (brand_new_code).",
  };
  for (const [code, text] of Object.entries(words)) {
    await app.press(`id:ctl-refuse-${code}`);
    await app.press("id:followup-check");
    await app.waitFor(`text:${text}`);
    expect(app.shows("id:followup-refusal")).toBe(true);
    expect(app.shows("label:正在检查")).toBe(false);
  }
  // The daemon's own English never shows for a code the app knows.
  expect(has(app, "A check is running right now")).toBe(false);
});

test("end and delete: each asks first, a no changes nothing, and 删除 is offered once it has ended", async () => {
  const app = await open("./fixtures/AppFollowup.fixture.tsx", wide);
  await app.waitFor("id:followup-page");
  await app.waitFor("text:已到上海转运中心");
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return answer;
  });
  await app.press("id:followup-end");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("结束跟进「顺丰快递 SF1234」？");
  // Long enough for the question to have closed before the next one.
  await app.wait(600);
  expect(calls(app)).not.toContain("POST /followups/f2/end");
  answer = "结束跟进";
  await app.press("id:followup-end");
  await app.waitUntil(() => calls(app).includes("POST /followups/f2/end"));
  await app.waitFor("text:已结束跟进");
  await app.waitFor("label:已结束");
  expect(app.shows("id:followup-check")).toBe(false);
  expect(app.shows("id:followup-snooze")).toBe(false);
  expect(app.shows("id:followup-end")).toBe(false);
  expect(app.texts()).toContain("ended by the person");
  // It left the sidebar, which shows only what is being watched.
  expect(app.shows("label:顺丰快递 SF1234，正在盯着")).toBe(false);
  expect(asked).toHaveLength(2);
  await app.wait(600);
  answer = "取消";
  await app.press("id:followup-delete");
  await app.waitUntil(() => asked.length === 3);
  expect(asked[2]).toBe("删除「顺丰快递 SF1234」？");
  await app.wait(600);
  expect(calls(app)).not.toContain("DELETE /followups/f2");
  answer = "删除";
  await app.press("id:followup-delete");
  await app.waitUntil(() => calls(app).includes("DELETE /followups/f2"));
  // Each answer did only what it said: one end, one delete.
  expect(calls(app).split("POST /followups/f2/end").length).toBe(2);
  // Back on the activity page, without it.
  await app.waitFor("text:已删除");
  await app.waitFor("text:盯着的事");
  expect(app.shows("id:followup-page")).toBe(false);
  expect(app.texts()).not.toContain("顺丰快递 SF1234");
});

test("live: one the assistant adds shows at once, and one deleted elsewhere goes, from the list and its open page", async () => {
  const app = await open("./fixtures/AppFollowups.fixture.tsx", wide);
  await app.waitFor("text:盯着的事");
  await app.press("id:ctl-fu-add");
  await app.waitFor("text:东京酒店价格");
  expect(count(app, "东京酒店价格")).toBe(2);
  expect(has(app, "还没看过，")).toBe(true);
  expect(app.texts()).toContain("还没看到什么");
  expect(app.texts()).toContain("6");
  await app.press("id:ctl-fu-gone");
  await app.waitUntil(() => !app.texts().includes("顺丰快递 SF1234"));
  // The page of one deleted elsewhere says so.
  const page = await open("./fixtures/AppFollowup.fixture.tsx", wide);
  await page.waitFor("text:已到上海转运中心");
  await page.press("id:ctl-fu-gone");
  await page.waitFor("id:followup-not-found");
  expect(page.texts()).toContain("找不到这件事");
  await page.press("id:followup-back");
  await page.waitFor("text:盯着的事");
});

test("old daemon: without follow-ups (404) the activity page and the sidebar are as before, and a page opened anyway says so", async () => {
  const app = await open("./fixtures/AppFollowupsOld.fixture.tsx", wide);
  await app.waitFor("text:每天 08:00");
  await app.wait(300);
  for (const text of ["按时做的事", "盯着的事", "大阪机票 3 月 2 日", "顺丰快递 SF1234"]) expect(app.texts()).not.toContain(text);
  expect(app.shows("id:watching-groups")).toBe(false);
  expect(app.shows("id:followups-empty")).toBe(false);
  // 在留意 counts the two triggers, and a trigger's row is named by its label alone, as before.
  expect(app.texts()).toContain("2");
  expect(app.shows("label:大阪机票降价，按时做的事")).toBe(false);
  expect(app.count("label:大阪机票降价")).toBeGreaterThan(0);
  // Its triggers still work.
  await app.press("id:task-osaka-flights");
  await app.press("立即运行");
  await app.waitFor("text:已经开始");
  const direct = await open("./fixtures/AppFollowupOldDirect.fixture.tsx", wide);
  await direct.waitFor("id:followup-too-old");
  expect(direct.texts()).toContain("这个 cutiepi 版本太旧，没有跟进");
  await direct.press("id:followup-back");
  await direct.waitFor("text:每天 08:00");
});

test("empty: with no follow-up yet, one line says to ask cutiepi; scheduled work still shows", async () => {
  const app = await open("./fixtures/AppFollowupsEmpty.fixture.tsx", wide);
  await app.waitFor("text:盯着的事");
  expect(app.texts()).toContain("跟 cutiepi 说一声，比如：盯着大阪机票，降到 2000 以下告诉我");
  expect(app.texts()).toContain("每天 08:00");
  expect(app.shows("id:followups-ended-toggle")).toBe(false);
});

test("sidebar: a follow-up's row opens its page, and a trigger's row the activity page", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:顺丰快递 SF1234");
  await app.press("label:顺丰快递 SF1234，正在盯着");
  await app.waitFor("id:followup-page");
  await app.waitFor("text:用户的快递 SF1234，到了驿站就告诉用户。");
  await app.press("label:大阪机票降价，按时做的事");
  await app.waitFor("text:盯着的事");
  expect(app.shows("id:followup-page")).toBe(false);
});

test("reload: an address that names a follow-up opens its page", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", {
    ...wide,
    modules: { nsh: { "UrlScheme.url": "http://127.0.0.1:4718/#followup=f1" } },
  });
  await app.waitFor("id:followup-page");
  await app.waitFor("text:大阪机票降到 1980 元了，比上次低 400 元。");
});

test("English: the groups, the times, the states, the page and a refusal", async () => {
  const app = await open("./fixtures/AppFollowups.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("text:Keeping an eye on");
  expect(app.texts()).toContain("On a schedule");
  expect(app.texts()).toContain("Checked 2 hours ago, again tomorrow at 08:00");
  expect(app.shows("label:大阪机票 3 月 2 日, Changed recently")).toBe(true);
  expect(app.shows("label:演唱会退票, Cannot be checked")).toBe(true);
  expect(app.texts()).toContain("1 ended");
  expect(has(app, "Cannot be checked, now looked at only every 2 days, again ")).toBe(true);
  await app.press("id:followup-f1");
  await app.waitFor("id:followup-page");
  expect(app.texts()).toContain("What is watched");
  expect(app.texts()).toContain("Recent checks");
  expect(app.texts()).toContain("Every 6 hours");
  expect(app.shows("label:Changed")).toBe(true);
  expect(app.shows("label:Open https://example.com/fares/sha-kix?date=0302")).toBe(true);
  await app.press("id:ctl-refuse-no_model");
  await app.press("id:followup-check");
  await app.waitFor("text:No model is set up, so nothing can be checked.");
  expect(app.texts()).toContain("Check now");
  expect(app.texts()).toContain("Stop following");
});

test("phone: the rows fit, a follow-up's page fills the screen, and the drawer's row opens it", async () => {
  const app = await open("./fixtures/AppFollowups.fixture.tsx", phone);
  await app.waitFor("text:盯着的事");
  const row = app.layout("id:followup-f2");
  expect(row).not.toBe(null);
  expect((row?.x ?? 0) + (row?.width ?? 0)).toBeLessThanOrEqual(390);
  await app.press("id:followup-f2");
  await app.waitFor("id:followup-page");
  const page = app.layout("id:followup-page");
  expect(page?.width).toBe(390);
  expect(page?.x).toBe(0);
  expect(app.shows("id:followup-check")).toBe(true);
  expect(app.shows("id:followup-end")).toBe(true);
  await app.press("id:followup-back");
  await app.waitFor("text:盯着的事");
  // From the conversation, the drawer's row is the only one of its name.
  await app.press("label:菜单");
  await app.press("对话");
  await app.waitFor("id:chat-composer");
  await app.press("label:菜单");
  await app.press("label:演唱会退票，没法检查");
  await app.waitFor("text:页面要登录才能看");
  expect(app.layout("id:followup-page")?.width).toBe(390);
});

test("checking: a check the daemon starts turns the item in the list, the sidebar and its page, and stops when the daemon says", async () => {
  const app = await open("./fixtures/AppFollowups.fixture.tsx", wide);
  await app.waitFor("text:盯着的事");
  expect(app.shows("label:大阪机票 3 月 2 日，正在检查")).toBe(false);
  await app.press("id:ctl-fu-due");
  await app.waitUntil(() => app.count("label:大阪机票 3 月 2 日，正在检查") === 2);
  await app.press("id:followup-f1");
  await app.waitFor("id:followup-page");
  expect(app.shows("label:正在检查")).toBe(true);
  // One check runs at a time: 现在检查 waits with its spinner, and the daemon would refuse it.
  await app.press("id:ctl-fu-due-done");
  await app.waitUntil(() => !app.shows("label:正在检查"));
  await app.press("id:followup-back");
  await app.waitFor("text:盯着的事");
  expect(app.shows("label:大阪机票 3 月 2 日，正在检查")).toBe(false);
});

test("checking: after 现在检查 the app's own turn is only an acknowledgement when the daemon reports checks", async () => {
  const app = await open("./fixtures/AppFollowup.fixture.tsx", wide);
  await app.waitFor("text:已到上海转运中心");
  // Accepted, but the check never gets a place: the daemon never says it runs.
  await app.press("id:ctl-fu-never");
  await app.press("id:followup-check");
  await app.waitFor("text:开始检查了，看完会更新在这里。");
  await app.waitFor("label:正在检查");
  await app.waitUntil(() => !app.shows("label:正在检查"), { timeout: 8000 });
});

test("checking: a daemon from before the flag keeps the app's own turn until the check is recorded", async () => {
  const app = await open("./fixtures/AppFollowupsNoChecking.fixture.tsx", wide);
  await app.waitFor("text:已到上海转运中心");
  await app.press("id:followup-check");
  await app.waitFor("label:正在检查");
  await app.wait(6000);
  expect(app.shows("label:正在检查")).toBe(true);
  await app.press("id:ctl-fu-done");
  await app.waitUntil(() => !app.shows("label:正在检查"));
  expect(app.texts()).toContain("快递到驿站了。");
});

for (const language of ["en", "zh"] as const) {
  test("an uncertain follow-up notification is local to its Activity check (" + language + ")", async () => {
    const app = await open("./fixtures/AppFollowupChanged.fixture.tsx", language === "en" ? { ...wide, storage: english } : phone);
    await app.waitFor("id:followup-notification-unconfirmed");
    expect(app.count("id:followup-notification-unconfirmed")).toBe(1);
    expect(app.texts()).toContain(language === "en" ? "Couldn’t confirm that a notification was sent." : "无法确认是否已发送通知。");
    expect(app.texts()).toContain("大阪机票降到 1980 元了，比上次低 400 元。");
    expect(calls(app)).not.toContain("POST /followups/");
  });
}
