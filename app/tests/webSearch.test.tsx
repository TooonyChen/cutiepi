// Settings > Models: the endpoint's own web search. The switch with what it means, saved with the
// model's other fields; 测试搜索 with the form's unsaved values, waiting without blocking the
// form, and each outcome in the app's words; the background model following the main model's
// choice unless it has its own; a daemon from before endpoint search; English; a phone.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("switch: off by default, with what it means and the fallback; saved with the model's other fields", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.waitFor("id:model-main-webSearch");
  expect(app.texts()).toContain("使用接口自带的联网搜索");
  expect(has(app, "你的搜索词会发给接口的提供方，由它来搜索。")).toBe(true);
  expect(has(app, "接口的搜索用不了时，如果设置了搜索 API，就改用它。")).toBe(true);
  // Switching alone sends nothing: the explicit 保存 sends it with the other fields.
  await app.press("id:model-main-webSearch");
  await app.wait(200);
  expect(calls(app)).not.toContain("PATCH");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "example-small");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"webSearch":"endpoint","id":"example-small"}}}'));
  await app.waitFor("text:已保存");
  // Switched off again, only the switch changes.
  await app.press("id:model-main-webSearch");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"webSearch":"off"}}}'));
});

test("测试搜索: the form's unsaved values, a pending state that leaves the form usable, then each outcome", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "searching-model");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:正在测试，可能要半分钟…");
  expect(calls(app)).toContain('POST /settings/models/search-test {"which":"main","baseUrl":"https://llm.example.test/v1","id":"searching-model"}');
  // While it waits, the rest of the form still takes input and 测试连接 still works.
  await app.clear("id:model-main-contextWindow");
  await app.type("id:model-main-contextWindow", "64000");
  expect(app.value("id:model-main-contextWindow")).toBe("64000");
  await app.press("id:model-main-test");
  await app.waitFor("text:搜索了（1 次搜索，7,172 tokens，6.4 秒）");
  expect(app.shows("text:正在测试，可能要半分钟…")).toBe(false);
  // No count from the endpoint: not confirmed, with the answer's first line as literal text.
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "unsure-model");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:没法确认它搜索了。回答的开头：");
  expect(app.texts()).toContain("<b>Today</b> [the news](javascript:alert(1)) **bold**");
  expect(has(app, "second line")).toBe(false);
  expect(app.shows("label:the news")).toBe(false);
  // No count and no text: said so, with no empty line.
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "empty-model");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:没法确认它搜索了，回答是空的。");
  expect(app.shows("id:model-main-search-answer")).toBe(false);
  // A count of 0: the endpoint did not search.
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "example-large");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:接口没有搜索。");
  // The endpoint refused: why, in its own words after the app's.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://down.example.test/v1");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:测试没成功：the endpoint answered with an error (HTTP 400): Unrecognized request argument supplied: web_search_options");
  // A value the daemon refuses is named under its field, as for a save.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "not an address");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  // Under the address field, not as the test's outcome.
  expect(app.shows("id:model-main-search-outcome")).toBe(false);
  // A test saves nothing.
  expect(calls(app)).not.toContain("PATCH");
});

test("background: the switch shows the main model's choice it follows; 改为跟主模型 and a choice of its own are saved", async () => {
  const app = await open("./fixtures/AppModelsBackground.fixture.tsx", wide);
  await app.waitFor("id:model-background-webSearch");
  expect(has(app, "后台模型没有单独设置时，跟主模型的选择一样（主模型现在：开）。")).toBe(true);
  // Follow the main model again: null is sent.
  await app.press("id:model-background-webSearch-follow");
  await app.waitFor("id:model-background-webSearch-will-follow");
  expect(app.texts()).toContain("保存后跟主模型的选择。");
  await app.press("id:model-background-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"background":{"webSearch":null}}}'));
  // A choice of its own: off, while the main model's is on.
  await app.waitFor("id:model-background-webSearch-follow");
  await app.press("id:model-background-webSearch");
  await app.press("id:model-background-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"background":{"webSearch":"off"}}}'));
  // Its test asks for the background model.
  await app.press("id:model-background-search-test");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/search-test {"which":"background"'));
  await app.waitFor("text:接口没有搜索。");
});

test("old daemon: without `webSearch` there is neither the switch nor the test, and a save sends no switch", async () => {
  const app = await open("./fixtures/AppModelsNoWebSearch.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.wait(200);
  expect(app.shows("id:model-main-webSearch")).toBe(false);
  expect(app.shows("id:model-main-search-test")).toBe(false);
  expect(app.texts()).not.toContain("使用接口自带的联网搜索");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "example-small");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"id":"example-small"}}}'));
  expect(calls(app)).not.toContain("webSearch");
});

test("English: the switch, its text and the outcomes", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", { ...wide, storage: english });
  await app.waitUntil(() => app.value("id:model-main-id") === "example-large");
  await app.waitFor("text:Use the endpoint's own web search");
  expect(has(app, "Your search queries are sent to the endpoint's provider, which runs the search.")).toBe(true);
  expect(has(app, "When the endpoint's search is not available, the search API is used if one is configured.")).toBe(true);
  expect(app.texts()).toContain("Test search");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:The endpoint did not search.");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "searching-model");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:Searched (1 search, 7,172 tokens, 6.4 s)");
  await app.clear("id:model-main-id");
  await app.type("id:model-main-id", "unsure-model");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:Could not confirm a search. The answer began:");
});

test("phone: the switch and the test sit under their text and fit the screen", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", phone);
  // On a phone the window lists its sections first.
  await app.press("id:settings-section-models");
  await app.waitFor("id:model-main-webSearch");
  for (const id of ["id:model-main-webSearch", "id:model-main-search-test"]) {
    const box = app.layout(id);
    expect(box).not.toBe(null);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  }
  await app.press("id:model-main-search-test");
  await app.waitFor("text:接口没有搜索。");
});
