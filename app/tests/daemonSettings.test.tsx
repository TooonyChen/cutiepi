// The daemon's settings in the settings window (模型, 渠道, 通知, 关于), the not-ready
// conversation and the settings event, on the in-memory daemon of fixtures/fakeDaemon.ts.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const tree = (app: { accessibility(): unknown; texts(): string[] }) => JSON.stringify(app.accessibility()) + app.texts().join("\n");

// 模型's purposes, pickers and endpoint are tested in tests/models.test.tsx.

test("模型: the search model is one of zg's local models; with none listed, the current one only", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:search-model");
  await app.waitFor("text:local/multilingual-e5-small");
  await app.press("id:search-model");
  await app.waitFor("text:local/all-minilm-l6-v2");
  await app.press("text:local/all-minilm-l6-v2");
  await app.waitUntil(() => calls(app).includes('{"search":{"model":"local/all-minilm-l6-v2"}}'));
  const unlisted = await open("./fixtures/AppNoZg.fixture.tsx", wide);
  await unlisted.waitFor("text:local/multilingual-e5-small");
  await unlisted.press("id:search-model");
  await unlisted.wait(300);
  expect(unlisted.count("text:local/multilingual-e5-small")).toBeGreaterThan(0);
  expect(unlisted.shows("text:local/all-minilm-l6-v2")).toBe(false);
});

test("渠道: the bot's state, a refused token by its field, and binding a chat from the waiting list", async () => {
  const app = await open("./fixtures/AppChannels.fixture.tsx", wide);
  await app.waitFor("text:在运行：@example_cutiepi_bot");
  expect(app.value("id:telegram-token")).toBe("");
  expect(tree(app)).not.toContain("fake-telegram-token");
  await app.waitFor("text:Ada");
  expect(app.texts()).toContain("Grace");
  // A token that is not BotFather's is refused, under the token.
  await app.type("id:telegram-token", "not-a-token");
  await app.press("id:telegram-save");
  await app.waitFor("text:这不像 BotFather 给的令牌（数字、冒号，再跟一串字母）。");
  expect(tree(app)).not.toContain("not-a-token");
  // Binding a chat: the waiting list goes, the bound chat shows with its name, and can be unbound.
  await app.press("id:bind-4242");
  await app.waitUntil(() => calls(app).includes('{"telegram":{"chatId":4242}}'));
  await app.waitFor("text:Ada (4242)");
  expect(app.shows("id:bind-777")).toBe(false);
  await app.press("id:telegram-unbind");
  await app.waitUntil(() => calls(app).includes('{"telegram":{"chatId":null}}'));
  await app.waitFor("text:还没有对话发来消息。");
});

test("渠道: a new token is sent once and never shown; removing it asks first", async () => {
  const app = await open("./fixtures/AppChannels.fixture.tsx", wide);
  await app.waitFor("id:telegram-token");
  await app.type("id:telegram-token", "654321:made-up-token-for-the-test-only");
  await app.press("id:telegram-save");
  await app.waitUntil(() => calls(app).includes('{"telegram":{"token":"<typed>"}}'));
  await app.waitUntil(() => app.value("id:telegram-token") === "");
  expect(tree(app)).not.toContain("made-up-token");
  let answer = "取消";
  app.onDialog(() => answer);
  await app.press("id:telegram-remove");
  await app.wait(200);
  expect(calls(app)).not.toContain('"token":null');
  answer = "移除令牌";
  await app.press("id:telegram-remove");
  await app.waitUntil(() => calls(app).includes('{"telegram":{"token":null}}'));
  await app.waitFor("text:没有开启");
  await app.waitFor("text:先填机器人令牌。");
});

test("the settings event: a change made elsewhere shows at once", async () => {
  const app = await open("./fixtures/AppSettingsElsewhere.fixture.tsx", wide);
  await app.waitFor("id:bind-4242");
  // Another client binds Ada; the daemon says the settings changed.
  await app.waitFor("text:Ada (4242)", { timeout: 5000 });
  expect(app.shows("id:bind-4242")).toBe(false);
  await app.press("id:settings-section-notifications");
  await app.waitUntil(() => app.value("id:quiet-from") === "22:30");
  expect(app.value("id:quiet-to")).toBe("07:00");
});

test("通知: quiet hours are switched on and off, and a wrong time is refused by its field", async () => {
  const app = await open("./fixtures/AppNotifications.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:quiet-from") === "23:00");
  expect(app.value("id:quiet-to")).toBe("08:00");
  await app.clear("id:quiet-to");
  await app.type("id:quiet-to", "25:00");
  await app.press("id:quiet-save");
  await app.waitFor("text:要写成 23:00、08:00 这样的时间。");
  await app.clear("id:quiet-to");
  await app.type("id:quiet-to", "07:30");
  await app.press("id:quiet-save");
  await app.waitUntil(() => calls(app).includes('{"quietHours":"23:00-07:30"}'));
  await app.press("label:免打扰时段");
  await app.waitUntil(() => !app.shows("id:quiet-from"));
  await app.press("id:quiet-save");
  await app.waitUntil(() => calls(app).includes('{"quietHours":"off"}'));
});

test("通知: saves a named zone separately, refuses an offset, and restores the daemon clock on clear", async () => {
  const app = await open("./fixtures/AppNotifications.fixture.tsx", wide);
  await app.waitFor("id:quiet-timezone");
  expect(app.value("id:quiet-timezone")).toBe("");
  await app.type("id:quiet-timezone", "+13:00");
  await app.press("id:quiet-save");
  await app.waitFor("text:请输入 Pacific/Auckland 或 UTC 这样的 IANA 时区名称。");
  await app.clear("id:quiet-timezone");
  await app.type("id:quiet-timezone", "Pacific/Auckland");
  await app.press("id:quiet-save");
  await app.waitUntil(() => calls(app).includes('{"quietHoursTimezone":"Pacific/Auckland"}'));
  await app.press("id:settings-section-connection");
  await app.press("id:settings-section-notifications");
  await app.waitUntil(() => app.value("id:quiet-timezone") === "Pacific/Auckland");
  expect(app.value("id:quiet-from")).toBe("23:00");
  await app.clear("id:quiet-timezone");
  await app.press("id:quiet-save");
  await app.waitUntil(() => calls(app).includes('{"quietHoursTimezone":null}'));
});

for (const unsaved of ["+13:00", "UTC"]) {
  test(`通知: turning quiet hours off ignores a hidden unsaved zone (${unsaved}) and restores the saved zone`, async () => {
    const app = await open("./fixtures/AppNotifications.fixture.tsx", wide);
    await app.waitFor("id:quiet-timezone");
    await app.type("id:quiet-timezone", "Pacific/Auckland");
    await app.press("id:quiet-save");
    await app.waitUntil(() => calls(app).includes('PATCH /settings {"quietHoursTimezone":"Pacific/Auckland"}'));

    await app.clear("id:quiet-timezone");
    await app.type("id:quiet-timezone", unsaved);
    if (unsaved === "+13:00") {
      await app.press("id:quiet-save");
      await app.waitFor("text:请输入 Pacific/Auckland 或 UTC 这样的 IANA 时区名称。");
    }
    await app.press("label:免打扰时段");
    await app.waitUntil(() => !app.shows("id:quiet-timezone"));
    await app.press("id:quiet-save");
    await app.waitUntil(() => calls(app).includes('PATCH /settings {"quietHours":"off"}'));
    expect(calls(app)).not.toContain('PATCH /settings {"quietHours":"off","quietHoursTimezone":');

    await app.press("label:免打扰时段");
    await app.waitFor("id:quiet-timezone");
    expect(app.value("id:quiet-timezone")).toBe("Pacific/Auckland");
    expect(app.texts()).not.toContain("请输入 Pacific/Auckland 或 UTC 这样的 IANA 时区名称。");
    await app.press("id:quiet-save");
    await app.waitUntil(() => calls(app).includes('PATCH /settings {"quietHours":"23:00-08:00"}'));
  });
}

test("通知: turning quiet hours off again before saving leaves a hidden timezone edit non-saveable", async () => {
  const app = await open("./fixtures/AppNotifications.fixture.tsx", wide);
  await app.waitFor("id:quiet-timezone");
  await app.press("label:免打扰时段");
  await app.press("id:quiet-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"quietHours":"off"}') && !app.enabled("id:quiet-save"));

  await app.press("label:免打扰时段");
  await app.waitFor("id:quiet-timezone");
  await app.type("id:quiet-timezone", "UTC");
  expect(app.enabled("id:quiet-save")).toBe(true);
  await app.press("label:免打扰时段");
  expect(app.shows("id:quiet-timezone")).toBe(false);
  expect(app.enabled("id:quiet-save")).toBe(false);
  expect(calls(app)).not.toContain("quietHoursTimezone");
});

test("通知: legacy server keeps the daemon-clock control and never receives a zone field", async () => {
  const app = await open("./fixtures/AppLegacyNotifications.fixture.tsx", wide);
  await app.waitFor("id:quiet-from");
  expect(app.shows("id:quiet-timezone")).toBe(false);
  await app.clear("id:quiet-to");
  await app.type("id:quiet-to", "06:30");
  await app.press("id:quiet-save");
  await app.waitUntil(() => calls(app).includes('{"quietHours":"23:00-06:30"}'));
});

test("not ready: no model, the conversation says so in its own words and leads to 设置 > 模型", async () => {
  const app = await open("./fixtures/AppNoModel.fixture.tsx", wide);
  await app.waitFor("id:not-ready");
  expect(app.texts()).toContain("还没有配置模型");
  // The daemon's own answer is shown in the app's language.
  expect(app.texts()).toContain("还没有配置模型，所以没人回答。在 设置 > 模型 里选一个，下一条消息就能收到回复。");
  expect(app.texts().join("\n")).not.toContain("No model is configured");
  expect(app.texts()).toContain("还没有模型");
  await app.press("id:not-ready-open");
  await app.waitFor("id:settings-window");
  await app.waitFor("id:model-main-baseUrl");
  // Filling the endpoint in, then naming the model, makes the conversation ready.
  await app.type("id:model-main-baseUrl", "https://llm.example.test/v1");
  await app.type("id:model-main-apiKey", "made-up-key-0002");
  await app.press("id:model-main-save");
  await app.waitFor("text:已保存");
  await app.press("id:model-main-pick");
  await app.waitFor("text:手动填写…");
  await app.press("text:手动填写…");
  await app.type("id:model-main-manual-input", "example-large");
  await app.press("id:model-main-manual-save");
  await app.waitUntil(() => calls(app).includes('"id":"example-large"'));
  await app.press("id:settings-close");
  await app.waitUntil(() => !app.shows("id:not-ready"));
  expect(tree(app)).not.toContain("made-up-key-0002");
});

test("not ready on a phone: the jump opens 模型 itself, not the list of sections", async () => {
  const app = await open("./fixtures/AppNoModel.fixture.tsx", phone);
  await app.waitFor("id:not-ready");
  await app.press("id:not-ready-open");
  await app.waitFor("id:model-main-baseUrl");
  expect(app.shows("id:settings-back")).toBe(true);
});

test("an old daemon without settings: a plain line in each of its sections", async () => {
  const app = await open("./fixtures/AppOldDaemon.fixture.tsx", wide);
  await app.waitFor("text:这个版本的 cutiepi 还不能在应用里设置，升级后再来这里。");
  await app.press("id:settings-section-channels");
  await app.waitFor("text:这个版本的 cutiepi 还不能在应用里设置，升级后再来这里。");
  await app.press("id:settings-section-notifications");
  await app.waitFor("text:这个版本的 cutiepi 还不能在应用里设置，升级后再来这里。");
});

test("关于: the repository is named and opens", async () => {
  const app = await open("./fixtures/AppAbout.fixture.tsx", wide);
  await app.waitFor("id:settings-repository");
  expect(app.texts()).toContain("github.com/TooonyChen/cutiepi");
  await app.press("id:settings-repository");
  await app.waitUntil(() => app.openedUrls().includes("https://github.com/TooonyChen/cutiepi"));
});

test("English: 模型 and 渠道 in English, refusals too", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("text:Background tasks");
  expect(app.texts()).toContain("Test connection");
  expect(app.texts()).toContain("Fetch models");
  expect(app.texts()).toContain("Default");
  await app.press("id:model-main-advanced-toggle");
  await app.waitUntil(() => app.value("id:model-main-maxTokens") === "8192");
  expect(app.texts()).toContain("Context window");
  await app.clear("id:model-main-maxTokens");
  await app.type("id:model-main-maxTokens", "8");
  await app.press("id:model-main-limits-save");
  await app.waitFor("text:A whole number, at least 16.");
  await app.press("id:model-main-test");
  await app.waitFor("text:Connected in 840 ms.");
  await app.press("id:settings-section-channels");
  await app.waitFor("text:Running as @example_cutiepi_bot");
  expect(app.texts()).toContain("Bind");
  await app.press("id:settings-section-notifications");
  await app.waitFor("text:Quiet hours");
});

test("toasts: what a save or a test came to is a toast that goes away; a refused field stays under it", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await app.press("id:model-main-pick");
  await app.waitFor("text:手动填写…");
  await app.press("text:手动填写…");
  await app.clear("id:model-main-manual-input");
  await app.type("id:model-main-manual-input", "broken-model");
  await app.press("id:model-main-manual-save");
  await app.waitFor("text:已保存");
  // A toast: gone after a few seconds, unlike the inline text it replaced.
  await app.waitUntil(() => !app.shows("text:已保存"), { timeout: 8000 });
  await app.press("id:model-main-test");
  await app.waitFor("text:没连上：the endpoint refused the API key (HTTP 401)");
  await app.waitUntil(() => !app.shows("text:没连上：the endpoint refused the API key (HTTP 401)"), { timeout: 8000 });
  // A refusal by field stays under its field.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "not an address");
  await app.press("id:model-main-test");
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  await app.wait(5000);
  expect(app.shows("text:要填 http 或 https 地址，里面不能有用户名和密码。")).toBe(true);
});
