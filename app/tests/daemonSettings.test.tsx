// The daemon's settings in the settings window (模型, 渠道, 通知, 关于), the not-ready
// conversation and the settings event, on the in-memory daemon of fixtures/fakeDaemon.ts.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const tree = (app: { accessibility(): unknown; texts(): string[] }) => JSON.stringify(app.accessibility()) + app.texts().join("\n");

test("模型: the saved model is shown, the key never; an empty key field keeps it", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-baseUrl");
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  expect(app.value("id:model-main-id")).toBe("example-large");
  expect(app.value("id:model-main-contextWindow")).toBe("128000");
  expect(app.value("id:model-main-apiKey")).toBe("");
  expect(tree(app)).not.toContain("fake-main-key");
  // Saving with the key field empty sends no key.
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "example-small");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes("PATCH /settings"));
  expect(calls(app)).toContain('{"models":{"main":{"id":"example-small"}}}');
  await app.waitFor("text:已保存");
  // A new key is sent once, then the field is empty again and the key is nowhere in the tree.
  await app.type("id:model-main-apiKey", "made-up-key-0001");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('"apiKey":"<typed>"'));
  await app.waitUntil(() => app.value("id:model-main-apiKey") === "");
  expect(tree(app)).not.toContain("made-up-key-0001");
});

test("模型: a refused value is shown under its own field, in the app's language", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "ftp://llm.example.test");
  await app.clear("id:model-main-contextWindow");
  await app.type("id:model-main-contextWindow", "512");
  await app.press("id:model-main-save");
  // The daemon names the first wrong field only.
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  expect(app.shows("text:要填一个整数，至少 1024。")).toBe(false);
  expect(app.texts().join("\n")).not.toContain("must be an http");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://llm.example.test/v2");
  await app.waitUntil(() => !app.shows("text:要填 http 或 https 地址，里面不能有用户名和密码。"));
  await app.press("id:model-main-save");
  await app.waitFor("text:要填一个整数，至少 1024。");
  // A number that is not a number is refused before anything is sent.
  await app.clear("id:model-main-maxTokens");
  await app.type("id:model-main-maxTokens", "lots");
  const before = calls(app);
  await app.press("id:model-main-save");
  await app.waitFor("text:要填一个整数，至少 16。");
  expect(calls(app)).toBe(before);
});

test("模型: 测试连接 tests what is typed and shows the result", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.press("id:model-main-test");
  await app.waitFor("text:连上了，用时 840 毫秒。");
  expect(calls(app)).toContain('POST /settings/models/test {"which":"main","baseUrl":"https://llm.example.test/v1","id":"example-large"}');
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "broken-model");
  await app.press("id:model-main-test");
  await app.waitFor("text:没连上：the endpoint refused the API key (HTTP 401)");
  // An invalid value is named by its field, as for a save.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "not an address");
  await app.press("id:model-main-test");
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  // Nothing was saved by a test.
  expect(calls(app)).not.toContain("PATCH");
});

test("模型: the background model runs on the main one until it has its own, which needs a name", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("text:跟主模型一样");
  expect(app.shows("id:model-background-id")).toBe(false);
  await app.press("单独设置");
  await app.waitFor("id:model-background-id");
  // Its endpoint and key fall back to the main model's.
  expect(app.value("id:model-background-baseUrl")).toBe("");
  expect(app.value("id:model-background-contextWindow")).toBe("128000");
  await app.press("id:model-background-save");
  await app.waitFor("text:单独设置的后台模型要填模型名。");
  await app.type("id:model-background-id", "example-small");
  await app.press("id:model-background-save");
  await app.waitUntil(() => calls(app).includes('"background":{"id":"example-small"'));
  await app.waitFor("text:已保存");
  // After the save the endpoint shown is the one it uses: the main model's.
  await app.waitUntil(() => app.value("id:model-background-baseUrl") === "https://llm.example.test/v1");
  await app.press("跟主模型一样");
  await app.press("id:model-background-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"background":null}}'));
});

test("模型: 获取模型 lists the endpoint's models with what is typed, and the name becomes a choice", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  // Typed and not saved: the list uses them.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://other.example.test/v1");
  await app.type("id:model-main-apiKey", "made-up-key-0003");
  await app.press("id:model-main-fetch");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/list {"which":"main","baseUrl":"https://other.example.test/v1","apiKey":"<typed>"}'));
  await app.waitFor("id:model-main-id-choice");
  await app.waitFor("text:找到 44 个模型。");
  expect(app.shows("id:model-main-id")).toBe(false);
  // The current name is in the list, so it stays chosen.
  expect(app.texts()).toContain("example-large");
  expect(app.shows("text:选择模型")).toBe(false);
  // The list is searchable.
  await app.press("id:model-main-id-choice");
  await app.waitFor("id:model-main-id-search");
  await app.type("id:model-main-id-search", "reason");
  await app.waitFor("text:example-reasoner");
  expect(app.shows("text:example-extra-01")).toBe(false);
  await app.press("text:example-reasoner");
  await app.press("id:model-main-save");
  await app.waitUntil(() =>
    calls(app).includes(
      '{"models":{"main":{"efforts":["low","medium","high","xhigh","max","ultra"],"baseUrl":"https://other.example.test/v1","id":"example-reasoner","apiKey":"<typed>","contextWindow":1000000,"maxTokens":128000}}}',
    ),
  );
  await app.waitFor("text:已保存");
  expect(tree(app)).not.toContain("made-up-key-0003");
});

test("模型: a failed fetch says why by the button and keeps the text field; typing the name stays possible", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://down.example.test/v1");
  await app.press("id:model-main-fetch");
  await app.waitFor("text:没取到模型列表：could not reach the endpoint: Unable to connect");
  expect(app.shows("id:model-main-id")).toBe(true);
  expect(app.shows("id:model-main-id-choice")).toBe(false);
  // An invalid endpoint is named under its own field, as for a save.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "not an address");
  await app.press("id:model-main-fetch");
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  // With a list, 手动填写 goes back to the text field, which keeps the name.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://llm.example.test/v1");
  await app.press("id:model-main-fetch");
  await app.waitFor("id:model-main-id-choice");
  await app.press("手动填写");
  await app.waitFor("id:model-main-id");
  expect(app.value("id:model-main-id")).toBe("example-large");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "unlisted-model");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('"id":"unlisted-model"'));
  await app.waitFor("text:已保存");
  // Back to the list: a name that is not in it is not shown as chosen.
  await app.press("从列表选择");
  await app.waitFor("id:model-main-id-choice");
  await app.waitFor("text:选择模型");
});

const effortChoices = async (app: Awaited<ReturnType<typeof open>>, which = "main") => {
  await app.press(`id:model-${which}-effort`);
  await app.waitFor("text:默认", { timeout: 2000 });
  await app.wait(200);
  return app.texts();
};

test("模型: 思考强度 offers 默认 and the fallback list for a model nothing is known about; tested, saved and cleared", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-effort");
  expect(app.texts()).toContain("思考强度");
  expect(app.texts()).toContain("默认");
  const offered = await effortChoices(app);
  for (const effort of ["minimal", "low", "medium", "high", "xhigh", "max"]) expect(offered).toContain(effort);
  await app.press("text:high");
  await app.waitUntil(() => !app.shows("text:xhigh"));
  await app.press("id:model-main-test");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/test {"which":"main","baseUrl":"https://llm.example.test/v1","id":"example-large","effort":"high"}'));
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"effort":"high"}}}'));
  await app.waitFor("text:已保存");
  // 默认 clears it.
  await effortChoices(app);
  await app.press("text:默认");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"effort":null}}}'));
  // A background model of its own has the choice too.
  await app.press("单独设置");
  await app.waitFor("id:model-background-effort");
  await app.waitFor("id:model-background-fetch");
});

test("模型: the efforts are the chosen model's own, in the endpoint's order, in English; one it lacks falls back to 默认", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.press("id:model-main-fetch");
  await app.waitFor("id:model-main-id-choice");
  await app.press("id:model-main-id-choice");
  await app.press("text:example-reasoner");
  let offered = await effortChoices(app);
  expect(offered.slice(offered.lastIndexOf("默认"), offered.lastIndexOf("默认") + 7)).toEqual(["默认", "low", "medium", "high", "xhigh", "max", "ultra"]);
  expect(offered).not.toContain("minimal");
  await app.press("text:ultra");
  await app.waitUntil(() => app.texts().includes("ultra") && !app.shows("text:xhigh"));
  // example-large has no ultra: back to 默认.
  await app.press("id:model-main-id-choice");
  await app.press("text:example-large");
  await app.waitUntil(() => !app.texts().includes("ultra"));
  offered = await effortChoices(app);
  expect(offered).not.toContain("ultra");
  expect(offered).not.toContain("xhigh");
  await app.press("text:medium");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"effort":"medium","efforts":["low","medium","high"],"contextWindow":200000,"maxTokens":32000}}}'));
  // A level the previous list did not have comes first when the endpoint lists it first.
  await app.press("id:model-main-id-choice");
  await app.press("text:example-vision");
  offered = await effortChoices(app);
  expect(offered.slice(offered.lastIndexOf("默认"), offered.lastIndexOf("默认") + 4)).toEqual(["默认", "none", "low", "high"]);
});

test("模型: a model without thinking levels disables the choice and saves no effort; limits come from the endpoint unless typed", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.press("id:model-main-fetch");
  await app.waitFor("id:model-main-id-choice");
  await app.press("id:model-main-id-choice");
  await app.press("text:example-reasoner");
  await app.waitUntil(() => app.value("id:model-main-contextWindow") === "1000000");
  expect(app.value("id:model-main-maxTokens")).toBe("128000");
  expect(app.shows("id:model-main-contextWindow-filled")).toBe(true);
  expect(app.texts()).toContain("已按接口给的值填入。");
  await effortChoices(app);
  await app.press("text:ultra");
  // A limit typed by hand is kept when another model is chosen; the other one follows the model.
  await app.clear("id:model-main-contextWindow");
  await app.type("id:model-main-contextWindow", "500000");
  await app.waitUntil(() => !app.shows("id:model-main-contextWindow-filled"));
  await app.press("id:model-main-id-choice");
  await app.press("text:example-small");
  await app.waitUntil(() => app.value("id:model-main-maxTokens") === "4096");
  expect(app.value("id:model-main-contextWindow")).toBe("500000");
  await app.waitFor("id:model-main-no-efforts");
  expect(app.texts()).toContain("接口说这个模型没有思考强度可选。");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"efforts":[],"id":"example-small","contextWindow":500000,"maxTokens":4096}}}'));
  await app.waitFor("text:已保存");
});

test("模型: a name typed by hand gets the fallback list; efforts the daemon kept are offered without fetching", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.press("id:model-main-fetch");
  await app.waitFor("id:model-main-id-choice");
  await app.press("id:model-main-id-choice");
  await app.press("text:example-reasoner");
  await effortChoices(app);
  await app.press("text:ultra");
  await app.press("手动填写");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "typed-model");
  // ultra is not in the fallback list, so the effort is the default again.
  await app.waitUntil(() => !app.texts().includes("ultra"));
  const offered = await effortChoices(app);
  expect(offered).toContain("minimal");
  expect(offered).not.toContain("ultra");
  await app.press("text:默认 >> nth=1");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('"id":"typed-model"'));
  expect(calls(app)).not.toContain('"efforts":["low"');

  const known = await open("./fixtures/AppModelsKnownEfforts.fixture.tsx", wide);
  await known.waitFor("id:model-main-effort");
  await known.waitUntil(() => known.texts().includes("ultra"));
  const kept = await effortChoices(known);
  expect(kept.slice(kept.lastIndexOf("默认"), kept.lastIndexOf("默认") + 5)).toEqual(["默认", "low", "high", "ultra", "persistent"]);
  expect(kept).not.toContain("minimal");
  expect(calls(known)).not.toContain("models/list");
});

test("模型: a daemon from before model lists and efforts shows neither, and the rest still works", async () => {
  const app = await open("./fixtures/AppModelsNoList.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  expect(app.shows("id:model-main-fetch")).toBe(false);
  expect(app.shows("id:model-main-effort")).toBe(false);
  expect(app.texts()).not.toContain("思考强度");
  await app.press("id:model-main-test");
  await app.waitFor("text:连上了，用时 840 毫秒。");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "example-small");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"id":"example-small"}}}'));
  await app.waitFor("text:已保存");
  expect(calls(app)).not.toContain("effort");
  // One that knows efforts but has no model list: the button goes once the daemon says so.
  const gone = await open("./fixtures/AppModelsListGone.fixture.tsx", wide);
  await gone.waitFor("id:model-main-fetch");
  await gone.press("id:model-main-fetch");
  await gone.waitUntil(() => !gone.shows("id:model-main-fetch"));
  expect(gone.shows("id:model-main-id")).toBe(true);
  expect(gone.shows("id:model-main-effort")).toBe(true);
});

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
  // Filling the model in makes the conversation ready.
  await app.type("id:model-main-baseUrl", "https://llm.example.test/v1");
  await app.type("id:model-main-id", "example-large");
  await app.type("id:model-main-apiKey", "made-up-key-0002");
  await app.press("id:model-main-save");
  await app.waitFor("text:已保存");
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
  await app.waitFor("text:Context window");
  expect(app.texts()).toContain("Runs on");
  expect(app.texts()).toContain("Same as main");
  expect(app.texts()).toContain("Test connection");
  expect(app.texts()).toContain("Fetch models");
  expect(app.texts()).toContain("Thinking effort");
  expect(app.texts()).toContain("Default");
  await app.waitUntil(() => app.value("id:model-main-maxTokens") === "8192");
  await app.clear("id:model-main-maxTokens");
  await app.type("id:model-main-maxTokens", "8");
  await app.press("id:model-main-save");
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
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "example-small");
  await app.press("id:model-main-save");
  await app.waitFor("text:已保存");
  // A toast: gone after a few seconds, unlike the inline text it replaced.
  await app.waitUntil(() => !app.shows("text:已保存"), { timeout: 8000 });
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "broken-model");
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
