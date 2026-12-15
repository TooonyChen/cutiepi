// 设置 > 模型 around three purposes (前台对话, 后台任务, 跟进检查) on the in-memory daemon: each
// purpose's model and thinking effort, chosen in a picker and saved at once; following the purpose
// before it, shown muted, and back to following (asking first when it holds settings of its own);
// a name typed by hand; one 高级 per purpose (another endpoint for one purpose above its limits); the endpoint area (address,
// write-only key, 获取模型, 测试连接); daemons from before the checker, `inherited`, efforts and
// model lists; English; a phone.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const tree = (app: { accessibility(): unknown; texts(): string[] }) => JSON.stringify(app.accessibility()) + app.texts().join("\n");
type App = Awaited<ReturnType<typeof open>>;

/** Opens a picker and waits for one of its rows. */
const openPicker = async (app: App, id: string, row: string) => {
  await app.press(`id:${id}`);
  await app.waitFor(`text:${row}`, { timeout: 3000 });
  await app.wait(150);
};
/** Presses the last view showing `text` (a picker's row, after the trigger showing the same words). */
const pressLast = async (app: App, text: string) => app.press(`text:${text} >> nth=${app.count(`text:${text}`) - 1}`);
/** The texts from the first occurrence of `from`, `n` of them (a picker's rows, in order). */
const rows = (app: App, from: string, n: number) => {
  const texts = app.texts();
  const at = texts.lastIndexOf(from);
  return texts.slice(at, at + n);
};

test("purposes: three rows, each its model and effort; what follows is shown with the purpose it follows", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-pick");
  for (const text of ["前台对话", "和你说话的助手用它。", "后台任务", "跟进检查", "接口"]) expect(app.texts()).toContain(text);
  expect(app.texts()).toContain("example-large");
  expect(app.texts()).toContain("example-large · 跟前台对话一样");
  expect(app.texts()).toContain("默认 · 跟前台对话一样");
  expect(app.texts()).toContain("example-large · 跟后台任务一样");
  expect(app.shows("label:后台任务：模型")).toBe(true);
  expect(app.shows("label:跟进检查：思考强度")).toBe(true);
  // A background model of its own: its own name shown plainly, what it follows still muted.
  const own = await open("./fixtures/AppModelsBackground.fixture.tsx", wide);
  await own.waitFor("id:model-background-pick");
  await own.waitUntil(() => own.texts().includes("example-small"));
  expect(own.texts()).toContain("example-small · 跟后台任务一样");
  expect(own.texts()).toContain("没有思考强度");
});

test("model: the endpoint's list is fetched on first opening, searchable, and a choice saves at once with what the endpoint said", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-pick");
  await openPicker(app, "model-main-pick", "example-reasoner");
  expect(calls(app)).toContain('POST /settings/models/list {"which":"main"}');
  await app.type("id:model-main-pick-search", "reason");
  await app.waitUntil(() => !app.shows("text:example-extra-01"));
  await app.press("text:example-reasoner");
  await app.waitUntil(() =>
    calls(app).includes('PATCH /settings {"models":{"main":{"id":"example-reasoner","efforts":["low","medium","high","xhigh","max","ultra"],"contextWindow":1000000,"maxTokens":128000}}}'),
  );
  await app.waitFor("text:已保存");
  // The efforts are the model's own, in the endpoint's order, in English.
  await openPicker(app, "model-main-effort", "ultra");
  expect(rows(app, "默认", 7)).toEqual(["默认", "low", "medium", "high", "xhigh", "max", "ultra"]);
  await app.press("text:ultra");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"effort":"ultra"}}}'));
  // A model without ultra: the effort goes back to the default with it.
  await openPicker(app, "model-main-pick", "example-large");
  await app.press("text:example-large");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"id":"example-large","efforts":["low","medium","high"],"contextWindow":200000,"maxTokens":32000,"effort":null}}}'));
  // Opened again, the list is not fetched twice.
  expect(calls(app).split("/settings/models/list").length).toBe(2);
});

test("effort: 默认 and the fallback list for a model nothing is known about; a model without levels disables it", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-effort");
  await openPicker(app, "model-main-effort", "xhigh");
  expect(rows(app, "默认", 7)).toEqual(["默认", "minimal", "low", "medium", "high", "xhigh", "max"]);
  await app.press("text:high");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"effort":"high"}}}'));
  await app.waitUntil(() => app.texts().includes("high"));
  await openPicker(app, "model-main-effort", "minimal");
  await pressLast(app, "默认");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"effort":null}}}'));
  // example-small has no levels: the efforts saved as [] and the picker disabled.
  await openPicker(app, "model-main-pick", "example-small");
  await app.press("text:example-small");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"id":"example-small","efforts":[],"contextWindow":64000,"maxTokens":4096}}}'));
  await app.waitFor("text:没有思考强度");
  await expect(app.press("id:model-main-effort")).rejects.toThrow();
  // Efforts the daemon kept for the model are offered without a fetch.
  const known = await open("./fixtures/AppModelsKnownEfforts.fixture.tsx", wide);
  await known.waitFor("id:model-main-effort");
  await openPicker(known, "model-main-effort", "persistent");
  expect(rows(known, "默认", 5)).toEqual(["默认", "low", "high", "ultra", "persistent"]);
  expect(calls(known)).not.toContain("models/list");
});

test("background: a model of its own, its effort or the conversation's, and back to following without asking when nothing else is its own", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-background-pick");
  await openPicker(app, "model-background-pick", "example-reasoner");
  expect(app.texts()).toContain("跟前台对话一样");
  // Its list is fetched for its own slot, which the daemon resolves to the endpoint it uses.
  expect(calls(app)).toContain('POST /settings/models/list {"which":"background"}');
  await app.press("text:example-reasoner");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"background":{"id":"example-reasoner"'));
  await app.waitUntil(() => app.texts().includes("example-reasoner"));
  // Its effort follows the conversation's until one is chosen here.
  await openPicker(app, "model-background-effort", "ultra");
  expect(rows(app, "跟前台对话一样", 7)).toEqual(["跟前台对话一样", "low", "medium", "high", "xhigh", "max", "ultra"]);
  await app.press("text:ultra");
  await app.waitUntil(() => calls(app).includes('{"models":{"background":{"effort":"ultra"}}}'));
  await openPicker(app, "model-background-effort", "low");
  await pressLast(app, "跟前台对话一样");
  await app.waitUntil(() => calls(app).includes('{"models":{"background":{"effort":null}}}'));
  // Only its name is its own now: following again asks nothing and sends null for the whole slot.
  let asked = 0;
  app.onDialog(() => {
    asked++;
    return "取消";
  });
  const named = await open("./fixtures/AppModelsBackgroundName.fixture.tsx", wide);
  await named.waitUntil(() => named.texts().includes("example-reasoner"));
  named.onDialog(() => {
    asked++;
    return "取消";
  });
  await openPicker(named, "model-background-pick", "跟前台对话一样");
  await pressLast(named, "跟前台对话一样");
  await named.waitUntil(() => calls(named).includes('PATCH /settings {"models":{"background":null}}'));
  expect(asked).toBe(0);
  await named.waitFor("text:example-large · 跟前台对话一样");
});

test("background: following again asks first when it holds settings of its own; a no keeps them", async () => {
  const app = await open("./fixtures/AppModelsBackground.fixture.tsx", wide);
  await app.waitUntil(() => app.texts().includes("example-small"));
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return answer;
  });
  await openPicker(app, "model-background-pick", "跟前台对话一样");
  await pressLast(app, "跟前台对话一样");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("让「后台任务」跟前台对话一样？");
  await app.wait(400);
  expect(calls(app)).not.toContain('"background":null');
  answer = "改为跟随";
  await openPicker(app, "model-background-pick", "跟前台对话一样");
  await pressLast(app, "跟前台对话一样");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"background":null}}'));
});

test("checker: its own model saves to the checker slot; what it follows is background tasks", async () => {
  const app = await open("./fixtures/AppModelsBackground.fixture.tsx", wide);
  await app.waitUntil(() => app.texts().includes("example-small · 跟后台任务一样"));
  await openPicker(app, "model-checker-pick", "example-vision");
  expect(app.texts()).toContain("跟后台任务一样");
  await app.press("text:example-vision");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"checker":{"id":"example-vision","efforts":["none","low","high"]}}}'));
  await app.waitUntil(() => app.texts().includes("example-vision"));
  await openPicker(app, "model-checker-effort", "none");
  expect(rows(app, "跟后台任务一样", 4)).toEqual(["跟后台任务一样", "none", "low", "high"]);
});

test("manual: a name the endpoint does not list is typed and saved; a failed list says why and typing stays possible", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-pick");
  // The endpoint typed cannot be reached: 接口 says why.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://down.example.test/v1");
  await app.type("id:model-main-apiKey", "made-up-key-0006");
  await app.press("id:model-main-fetch");
  await app.waitFor("text:没取到模型列表：could not reach the endpoint: Unable to connect");
  await openPicker(app, "model-main-pick", "手动填写…");
  await app.press("text:手动填写…");
  await app.waitFor("id:model-main-manual-input");
  await app.clear("id:model-main-manual-input");
  await app.type("id:model-main-manual-input", "unlisted-model");
  await app.press("id:model-main-manual-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"id":"unlisted-model","efforts":null}}}'));
  await app.waitUntil(() => !app.shows("id:model-main-manual-input"));
  await app.waitUntil(() => app.texts().includes("unlisted-model"));
});

test("endpoint: the saved address, the key never; 获取模型 and 测试连接 with what is typed; a refusal under its field", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  expect(app.value("id:model-main-apiKey")).toBe("");
  expect(tree(app)).not.toContain("fake-main-key");
  // The tests say they take what is typed and save nothing.
  expect(app.shows("id:model-main-test-hint")).toBe(true);
  expect(app.texts()).toContain("测试的是这里填的值，不会保存。");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://other.example.test/v1");
  await app.type("id:model-main-apiKey", "made-up-key-0003");
  await app.press("id:model-main-fetch");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/list {"which":"main","baseUrl":"https://other.example.test/v1","apiKey":"<typed>"}'));
  await app.waitFor("text:用这里填的地址和密钥找到 44 个模型。在前台对话里从中选的模型，会在按「保存」时和它们一起保存。");
  // The main picker uses that list without fetching again.
  await openPicker(app, "model-main-pick", "example-reasoner");
  expect(calls(app).split("/settings/models/list").length).toBe(2);
  await app.keyboard.press("Escape");
  await app.press("id:model-main-test");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/test {"which":"main","id":"example-large","baseUrl":"https://other.example.test/v1","apiKey":"<typed>"}'));
  await app.waitFor("text:连上了，用时 840 毫秒。");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"baseUrl":"https://other.example.test/v1","apiKey":"<typed>"}}}'));
  await app.waitUntil(() => app.value("id:model-main-apiKey") === "");
  expect(tree(app)).not.toContain("made-up-key-0003");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "ftp://llm.example.test");
  await app.press("id:model-main-save");
  await app.waitFor("text:要填 http 或 https 地址，里面不能有用户名和密码。");
  expect(app.texts().join("\n")).not.toContain("must be an http");
});

test("another endpoint: inside 高级, one 高级 per purpose, shown open when the endpoint is its own, and back to the same one", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-background-advanced-toggle");
  // One disclosure per purpose: no separate 用另一个接口 toggle.
  expect(app.shows("id:model-background-endpoint-toggle")).toBe(false);
  expect(app.count("text:高级")).toBe(3);
  expect(app.shows("id:model-background-baseUrl")).toBe(false);
  await app.press("id:model-background-advanced-toggle");
  await app.waitFor("id:model-background-baseUrl");
  // The endpoint comes first, above the limits.
  expect(app.texts()).toContain("用另一个接口");
  const endpointY = app.layout("id:model-background-baseUrl")?.y ?? 0;
  const limitsY = app.layout("id:model-background-contextWindow")?.y ?? 0;
  expect(endpointY > 0 && limitsY > endpointY).toBe(true);
  // The conversation's 高级 holds the two limits only.
  await app.press("id:model-main-advanced-toggle");
  await app.waitFor("id:model-main-contextWindow");
  expect(app.shows("id:model-main-endpoint")).toBe(false);
  await app.type("id:model-background-baseUrl", "https://strong.example.test/v1");
  await app.type("id:model-background-apiKey", "made-up-key-0004");
  await app.press("id:model-background-endpoint-save");
  // The slot followed as a whole, so it names the model it runs on.
  await app.waitUntil(() =>
    calls(app).includes('PATCH /settings {"models":{"background":{"id":"example-large","baseUrl":"https://strong.example.test/v1","apiKey":"<typed>"}}}'),
  );
  await app.waitFor("text:已保存");
  expect(tree(app)).not.toContain("made-up-key-0004");
  // Its own endpoint has its own search switch, following until set.
  await app.waitFor("id:model-background-webSearch");
  await app.press("id:model-background-endpoint-reset");
  await app.waitUntil(() => calls(app).includes('{"models":{"background":{"baseUrl":null,"apiKey":null}}}'));
  // Checks on another endpoint already: 高级 shown open by itself, with its address.
  const own = await open("./fixtures/AppModelsOwnEndpoint.fixture.tsx", wide);
  await own.waitFor("id:model-checker-baseUrl");
  expect(own.shows("id:model-checker-contextWindow")).toBe(true);
  expect(own.shows("id:model-background-baseUrl")).toBe(false);
  await own.waitUntil(() => own.value("id:model-checker-baseUrl") === "https://cheap.example.test/v1");
  expect(own.value("id:model-checker-apiKey")).toBe("");
  expect(tree(own)).not.toContain("made-up-checker-key");
  await own.press("id:model-checker-test");
  await own.waitUntil(() => calls(own).includes('POST /settings/models/test {"which":"checker","id":"cheap-model","baseUrl":"https://cheap.example.test/v1"}'));
});

test("高级: the limits, a number refused before sending, saved; a purpose that follows says so", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitFor("id:model-main-advanced-toggle");
  await app.press("id:model-main-advanced-toggle");
  await app.waitUntil(() => app.value("id:model-main-contextWindow") === "128000");
  await app.clear("id:model-main-maxTokens");
  await app.type("id:model-main-maxTokens", "lots");
  const before = calls(app);
  await app.press("id:model-main-limits-save");
  await app.waitFor("text:要填一个整数，至少 16。");
  expect(calls(app)).toBe(before);
  await app.clear("id:model-main-maxTokens");
  await app.type("id:model-main-maxTokens", "16000");
  await app.press("id:model-main-limits-save");
  await app.waitUntil(() => calls(app).includes('{"models":{"main":{"maxTokens":16000}}}'));
  await app.clear("id:model-main-contextWindow");
  await app.type("id:model-main-contextWindow", "512");
  await app.press("id:model-main-limits-save");
  await app.waitFor("text:要填一个整数，至少 1024。");
  await app.press("id:model-checker-advanced-toggle");
  await app.waitFor("id:model-checker-contextWindow");
  expect(app.texts().some((t) => t.includes("现在跟后台任务一样。"))).toBe(true);
});

test("old daemons: without the checker two rows; without `inherited` a slot is its own and following asks; without efforts no effort; without a list, typing", async () => {
  const two = await open("./fixtures/AppModelsNoChecker.fixture.tsx", wide);
  await two.waitFor("id:model-background-pick");
  await two.wait(200);
  expect(two.shows("id:model-checker-pick")).toBe(false);
  expect(two.texts()).not.toContain("跟进检查");

  const plain = await open("./fixtures/AppModelsNoInherited.fixture.tsx", wide);
  await plain.waitUntil(() => plain.texts().includes("example-small"));
  // Nothing says what it follows: its values are shown as its own.
  await plain.waitUntil(() => plain.texts().includes("high"));
  expect(plain.texts()).not.toContain("high · 跟前台对话一样");
  const asked: string[] = [];
  plain.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return "取消";
  });
  await openPicker(plain, "model-background-pick", "跟前台对话一样");
  await pressLast(plain, "跟前台对话一样");
  await plain.waitUntil(() => asked.length === 1);

  const old = await open("./fixtures/AppModelsNoList.fixture.tsx", wide);
  await old.waitFor("id:model-main-pick");
  await old.wait(200);
  expect(old.shows("id:model-main-effort")).toBe(false);
  expect(old.shows("id:model-main-fetch")).toBe(false);

  const gone = await open("./fixtures/AppModelsListGone.fixture.tsx", wide);
  await gone.waitFor("id:model-main-fetch");
  await openPicker(gone, "model-main-pick", "手动填写…");
  await gone.waitUntil(() => !gone.shows("id:model-main-fetch"));
  expect(gone.shows("id:model-main-effort")).toBe(true);
});

test("English: the purposes, the pickers and the endpoint", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("text:Conversation");
  for (const text of ["Background tasks", "Follow-up checks", "Endpoint", "Test connection", "Fetch models", "Advanced", "example-large · Same as Conversation", "Default · Same as Conversation"]) {
    expect(app.texts()).toContain(text);
  }
  await app.press("id:model-background-advanced-toggle");
  await app.waitFor("text:Use a different endpoint");
  expect(app.texts()).toContain("Context and output limits");
  await openPicker(app, "model-checker-pick", "Type a name…");
  expect(app.texts()).toContain("Same as Background tasks");
});

test("phone: the pickers sit under the purpose's text and fit the screen", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", phone);
  await app.press("id:settings-section-models");
  await app.waitFor("id:model-main-pick");
  for (const id of ["model-main-pick", "model-main-effort", "model-checker-pick", "model-checker-effort"]) {
    const box = app.layout(`id:${id}`);
    expect(box).not.toBe(null);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  }
  const title = app.layout("id:settings-row-main-purpose");
  const pick = app.layout("id:model-main-pick");
  expect((pick?.y ?? 0) > (title?.y ?? 0) + 20).toBe(true);
  await openPicker(app, "model-main-pick", "example-reasoner");
  await app.press("text:example-reasoner");
  await app.waitUntil(() => calls(app).includes('"id":"example-reasoner"'));
});

const draftNote = "用这里填的地址和密钥找到 44 个模型。在前台对话里从中选的模型，会在按「保存」时和它们一起保存。";
const waiting = "还没保存：会和下面「接口」里的地址和密钥一起保存。";

test("endpoint: a model chosen from the list of an address and key not saved waits for them and is saved with them", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://other.example.test/v1");
  await app.type("id:model-main-apiKey", "made-up-key-0009");
  await app.press("id:model-main-fetch");
  await app.waitFor(`text:${draftNote}`);
  // Chosen from that list: nothing is saved against the saved endpoint; the choice waits.
  await openPicker(app, "model-main-pick", "example-reasoner");
  await app.press("text:example-reasoner");
  await app.waitFor(`text:${waiting}`);
  expect(app.texts()).toContain("example-reasoner");
  // Typing in the address or key again drops the list and the choice, which came from what was typed before.
  await app.type("id:model-main-apiKey", "0");
  await app.waitUntil(() => !app.shows(`text:${waiting}`));
  expect(app.shows(`text:${draftNote}`)).toBe(false);
  expect(app.texts()).toContain("example-large");
  await app.press("id:model-main-fetch");
  await app.waitFor(`text:${draftNote}`);
  await openPicker(app, "model-main-pick", "example-reasoner");
  await app.press("text:example-reasoner");
  await app.waitFor(`text:${waiting}`);
  // The effort waits with it, from the waiting model's own levels.
  await openPicker(app, "model-main-effort", "ultra");
  await app.press("text:ultra");
  await app.wait(200);
  // Background tasks still run on the saved endpoint: their picker asks for its list, not the typed one.
  await openPicker(app, "model-background-pick", "example-small");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/list {"which":"background"}'));
  await app.keyboard.press("Escape");
  // 测试连接 tests the waiting model on what is typed.
  await app.press("id:model-main-test");
  await app.waitUntil(() =>
    calls(app).includes('POST /settings/models/test {"which":"main","id":"example-reasoner","baseUrl":"https://other.example.test/v1","apiKey":"<typed>"}'),
  );
  expect(calls(app)).not.toContain("PATCH");
  // Saved together, in one change.
  await app.press("id:model-main-save");
  await app.waitUntil(() =>
    calls(app).includes(
      'PATCH /settings {"models":{"main":{"baseUrl":"https://other.example.test/v1","apiKey":"<typed>","id":"example-reasoner","efforts":["low","medium","high","xhigh","max","ultra"],"contextWindow":1000000,"maxTokens":128000,"effort":"ultra"}}}',
    ),
  );
  expect(calls(app).split("PATCH").length).toBe(2);
  await app.waitUntil(() => !app.shows(`text:${waiting}`));
  expect(app.texts()).toContain("example-reasoner");
  expect(app.texts()).toContain("ultra");
  // The saved endpoint is another one now: the picker asks for its list again.
  expect(calls(app)).not.toContain('POST /settings/models/list {"which":"main"}');
  await openPicker(app, "model-main-pick", "example-large");
  await app.waitUntil(() => calls(app).includes('POST /settings/models/list {"which":"main"}'));
});

test("endpoint: the list kept for the saved endpoint goes when another client saves another address", async () => {
  const app = await open("./fixtures/AppModelsMoved.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await openPicker(app, "model-main-pick", "example-reasoner");
  await app.keyboard.press("Escape");
  const listed = () => calls(app).split('POST /settings/models/list {"which":"main"}').length - 1;
  expect(listed()).toBe(1);
  // Opened again on the same endpoint, the kept list serves.
  await openPicker(app, "model-main-pick", "example-reasoner");
  await app.keyboard.press("Escape");
  expect(listed()).toBe(1);
  // Another client saves another address (while 测试连接 runs here).
  await app.press("id:model-main-test");
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://moved.example.test/v1");
  await openPicker(app, "model-main-pick", "example-reasoner");
  await app.waitUntil(() => listed() === 2);
  await app.keyboard.press("Escape");
  // So do the purposes that follow its endpoint.
  await openPicker(app, "model-background-pick", "example-reasoner");
  await app.keyboard.press("Escape");
  expect(calls(app)).not.toContain('POST /settings/models/list {"which":"background"}');
});

test("endpoint: 保存 sends only what was changed, also after another client saved another address", async () => {
  const app = await open("./fixtures/AppModelsMoved.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  // A key typed alone: the address was not touched, so it follows the one another client saves.
  await app.type("id:model-main-apiKey", "made-up-key-0007");
  await app.press("id:model-main-test");
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://moved.example.test/v1");
  expect(app.value("id:model-main-apiKey")).toBe("made-up-key-0007");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"apiKey":"<typed>"}}}'));
  expect(calls(app)).not.toContain('PATCH /settings {"models":{"main":{"baseUrl"');
  await app.waitUntil(() => app.value("id:model-main-apiKey") === "");
  expect(app.value("id:model-main-baseUrl")).toBe("https://moved.example.test/v1");
  // An address being typed stays the person's when another client saves one, and is what is saved.
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://moved.example.test/v2");
  await app.press("id:model-main-test");
  await app.wait(300);
  expect(app.value("id:model-main-baseUrl")).toBe("https://moved.example.test/v2");
  await app.press("id:model-main-save");
  await app.waitUntil(() => calls(app).includes('PATCH /settings {"models":{"main":{"baseUrl":"https://moved.example.test/v2"}}}'));
});

test("tests: an address on another origin without its own key is refused by the daemon, said under the key field in the app's words", async () => {
  const app = await open("./fixtures/AppModels.fixture.tsx", wide);
  await app.waitUntil(() => app.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await app.clear("id:model-main-baseUrl");
  await app.type("id:model-main-baseUrl", "https://other.example.test/v1");
  const needsKey = "这个地址要填它自己的密钥：已保存的密钥只会发给已保存的地址。请填这个地址的密钥。";
  for (const [button, route] of [["model-main-test", "test"], ["model-main-fetch", "list"], ["model-main-search-test", "search-test"]] as const) {
    await app.press(`id:${button}`);
    await app.waitUntil(() => calls(app).includes(`POST /settings/models/${route} {"which":"main"`));
    await app.waitFor(`text:${needsKey}`);
    // Under the key field only, and not in the daemon's words nor as a malformed key.
    expect(app.count(`text:${needsKey}`)).toBe(1);
    expect(tree(app)).not.toContain("saved key is only sent");
    expect(app.shows("text:密钥里不能有空格。")).toBe(false);
    // Typing clears it for the next button.
    await app.type("id:model-main-baseUrl", "/");
    await app.waitUntil(() => !app.shows(`text:${needsKey}`));
  }
  // With its own key the same address is tested.
  await app.type("id:model-main-apiKey", "made-up-key-0008");
  await app.press("id:model-main-test");
  await app.waitFor("text:连上了，用时 840 毫秒。");
  // On the saved address's origin the saved key goes with it: no key needed.
  const same = await open("./fixtures/AppModels.fixture.tsx", wide);
  await same.waitUntil(() => same.value("id:model-main-baseUrl") === "https://llm.example.test/v1");
  await same.type("id:model-main-baseUrl", "/beta");
  await same.press("id:model-main-test");
  await same.waitFor("text:连上了，用时 840 毫秒。");
  // A purpose's own endpoint the same way.
  await app.press("id:model-background-advanced-toggle");
  await app.waitFor("id:model-background-baseUrl");
  await app.type("id:model-background-baseUrl", "https://elsewhere.example.test/v1");
  await app.press("id:model-background-test");
  await app.waitFor(`text:${needsKey}`);
  expect(tree(app)).not.toContain("saved key is only sent");
});
