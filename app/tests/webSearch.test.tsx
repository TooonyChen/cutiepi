// Settings > Models: the endpoint's own web search. The switch in the endpoint area with what it
// means, saved at once; 测试搜索 with the form's unsaved values, waiting without blocking the form,
// and each outcome in the app's words; background tasks and follow-up checks following it, with a
// switch of their own only with an endpoint of their own; a daemon from before endpoint search;
// English; a phone.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("switch: off by default, with what it means and the fallback; switching saves at once", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-webSearch");
  expect(app.texts()).toContain("使用接口自带的联网搜索");
  expect(has(app, "你的搜索词会发给接口的提供方，由它来搜索。")).toBe(true);
  expect(has(app, "接口的搜索用不了时，如果设置了搜索 API，就改用它。")).toBe(true);
  await app.press("id:model-main-webSearch");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"webSearch":"endpoint"}}}'));
  await app.waitFor("text:已保存");
  await app.press("id:model-main-webSearch");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"webSearch":"off"}}}'));
});

test("测试搜索: the form's unsaved values, a pending state that leaves the form usable, then each outcome", async () => {
  const app = await open("./fixtures/AppModelsSearch.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:正在测试，可能要半分钟…");
  expect(calls(app)).toContain('POST /settings/models/search-test {"which":"main","id":"searching-model","baseUrl":"https://llm.example.test/v1"}');
  // While it waits, the rest of the form still takes input and 测试连接 still works.
  await app.type("id:model-main-apiKey", "made-up-key-0005");
  expect(app.value("id:model-main-apiKey")).toBe("made-up-key-0005");
  await app.press("id:model-main-test");
  await app.waitFor("text:搜索了（1 次搜索，7,172 tokens，6.4 秒）");
  expect(app.shows("text:正在测试，可能要半分钟…")).toBe(false);
  // The typed key goes with the next test, unsaved.
  await app.press("id:model-main-search-test");
  await app.waitUntil(() => calls(app).includes('"which":"main","id":"searching-model","baseUrl":"https://llm.example.test/v1","apiKey":"<typed>"}'));
  // An endpoint that refuses: why, in its own words after the app's.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://down.example.test/v1");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:测试没成功：the endpoint answered with an error (HTTP 400): Unrecognized request argument supplied: web_search_options");
  // A value the daemon refuses is named under its field, not as the test's outcome.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "not an address");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  expect(app.shows("id:model-main-search-outcome")).toBe(false);
  // A test saves nothing.
  expect(calls(app)).not.toContain("PATCH");
});

test("测试搜索: no count (the answer's first line as literal text, or that it was empty) and no search", async () => {
  for (const [model, expected] of [
    ["unsure-model", "没法确认它搜索了。回答的开头："],
    ["empty-model", "没法确认它搜索了，回答是空的。"],
    ["example-large", "接口没有搜索。"],
  ] as const) {
    const app = await open("./fixtures/AppModelsSearch.fixture.tsx", { ...wide, storage: { "test.model": model } });
    await app.waitFor("id:model-main-search-test");
    await app.press("id:model-main-search-test");
    await app.waitFor(`text:${expected}`);
    if (model === "unsure-model") {
      expect(app.texts()).toContain("<b>Today</b> [the news](javascript:alert(1)) **bold**");
      expect(has(app, "second line")).toBe(false);
      expect(app.shows("label:the news")).toBe(false);
    } else expect(app.shows("id:model-main-search-answer")).toBe(false);
  }
});

test("background and checks: they follow the endpoint's switch; one with its own endpoint has its own, and back to following", async () => {
  const app = await open("./fixtures/AppModelsOwnEndpoint.fixture.tsx", wide);
  await app.waitFor("id:model-main-webSearch");
  // Background tasks have no endpoint of their own: no switch of their own.
  expect(app.shows("id:model-background-webSearch")).toBe(false);
  // Checks on another endpoint: their own switch, following the one before until set.
  await app.waitFor("id:model-checker-webSearch");
  expect(has(app, "现在跟后台任务一样。")).toBe(true);
  await app.press("id:model-checker-webSearch");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"checker":{"webSearch":"endpoint"}}}'));
  await app.waitFor("id:model-checker-webSearch-follow");
  await app.press("id:model-checker-webSearch-follow");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"checker":{"webSearch":null}}}'));
  await app.waitUntil(() => !app.shows("id:model-checker-webSearch-follow"));
  // Its test asks for the checker.
  await app.press("id:model-checker-search-test");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/search-test {"which":"checker","id":"cheap-model","baseUrl":"https://cheap.example.test/v1"}'));
});

test("old daemon: without `webSearch` there is neither the switch nor the test", async () => {
  const app = await open("./fixtures/AppModelsNoWebSearch.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await app.wait(200);
  expect(app.shows("id:model-main-webSearch")).toBe(false);
  expect(app.shows("id:model-main-search-test")).toBe(false);
  expect(app.texts()).not.toContain("使用接口自带的联网搜索");
});

test("English: the switch, its text and the outcomes", async () => {
  const app = await open("./fixtures/AppModelsSearch.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("text:Use the endpoint's own web search");
  expect(has(app, "Your search queries are sent to the endpoint's provider, which runs the search.")).toBe(true);
  expect(has(app, "When the endpoint's search is not available, the search API is used if one is configured.")).toBe(true);
  expect(app.texts()).toContain("Test search");
  await app.press("id:model-main-search-test");
  await app.waitFor("text:Searched (1 search, 7,172 tokens, 6.4 s)");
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
