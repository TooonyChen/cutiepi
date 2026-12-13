// The account row, its menu, and the settings window, on the in-memory daemon.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const named = (name: string) => ({ "cutiepi.prefs": JSON.stringify({ name, language: "system", appearance: "system" }) });

test("footer: the account row shows the name, its first character and the daemon's host", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", { ...wide, storage: named("小陈") });
  await app.waitFor("label:账户菜单");
  expect(app.texts()).toContain("小陈");
  expect(app.texts()).toContain("小");
  expect(app.texts()).toContain("127.0.0.1:4717");
  expect(app.shows("连接设置")).toBe(false);
  // Nobody named: the default name of the language.
  const plain = await open("./fixtures/AppChat.fixture.tsx", wide);
  await plain.waitFor("label:账户菜单");
  expect(plain.texts()).toContain("我");
});

test("menu: the address, 设置 opens the window, and Ctrl+, does too", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("label:账户菜单");
  await app.press("label:账户菜单");
  await app.waitFor("text:http://127.0.0.1:4717");
  expect(app.texts()).toContain("断开连接");
  await app.press("id:menu-account-settings");
  await app.waitFor("id:settings-window");
  expect(app.texts()).toContain("通用");
  expect(app.texts()).toContain("名字");
  await app.press("id:settings-close");
  await app.waitUntil(() => !app.shows("id:settings-window"));
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-window");
});

test("menu: 断开连接 asks first, and only a yes forgets the connection", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("label:账户菜单");
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return answer;
  });
  await app.press("label:账户菜单");
  await app.press("id:menu-account-disconnect");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("断开连接？");
  expect(calls(app)).not.toContain("forget");
  answer = "断开连接";
  await app.press("label:账户菜单");
  await app.press("id:menu-account-disconnect");
  await app.waitUntil(() => calls(app).includes("forget"));
});

test("通用: the name is kept on this device and comes back after a restart", async () => {
  const app = await open("./fixtures/AppSettings.fixture.tsx", wide);
  await app.waitFor("label:名字");
  await app.type("label:名字", "小陈");
  await app.waitUntil(() => app.texts().includes("小陈"));
  await app.waitUntil(() => (app.storage()["cutiepi.prefs"] ?? "").includes("小陈"));
  const again = await open("./fixtures/AppChat.fixture.tsx", { ...wide, storage: app.storage() });
  await again.waitFor("label:账户菜单");
  expect(again.texts()).toContain("小陈");
});

test("通用: the language switches the app's words at once and stays switched", async () => {
  const app = await open("./fixtures/AppSettings.fixture.tsx", wide);
  await app.waitFor("text:语言");
  await app.press("English");
  await app.waitFor("text:Language");
  expect(app.texts()).toContain("Conversation");
  expect(app.texts()).toContain("Watching");
  // The segmented choices too.
  await app.waitFor("text:Light");
  // What cutiepi said stays as it was.
  expect(app.texts()).toContain("下周带爸妈去大阪，帮我留意机票。");
  const again = await open("./fixtures/AppChat.fixture.tsx", { ...wide, storage: app.storage() });
  await again.waitFor("text:Conversation");
  expect(again.texts()).toContain("Yesterday");
  // And back to Chinese.
  await app.press("中文");
  await app.waitFor("text:对话");
  await app.waitFor("text:浅色");
});

test("通用: the appearance overrides the system's and stays chosen", async () => {
  const app = await open("./fixtures/AppSettings.fixture.tsx", { ...wide, colorScheme: "light" });
  await app.waitFor("text:外观");
  const light = app.viewStyle("id:app-root")?.backgroundColor;
  await app.press("深色");
  await app.waitUntil(() => app.viewStyle("id:app-root")?.backgroundColor !== light);
  const dark = app.viewStyle("id:app-root")?.backgroundColor;
  expect((app.storage()["cutiepi.prefs"] ?? "")).toContain('"appearance":"dark"');
  // The system is light, the app stays dark after a restart.
  const again = await open("./fixtures/AppChat.fixture.tsx", { ...wide, colorScheme: "light", storage: app.storage() });
  await again.waitFor("label:账户菜单");
  expect(again.viewStyle("id:app-root")?.backgroundColor).toBe(dark);
});

test("连接: state, what the daemon says, the token never shown, saving and 断开连接", async () => {
  const app = await open("./fixtures/AppConnection.fixture.tsx", wide);
  await app.waitFor("text:接口版本");
  await app.waitFor("text:0.4.2");
  expect(app.texts()).toContain("已开启");
  // The saved token is never in the tree, not even masked in a field.
  expect(JSON.stringify(app.accessibility())).not.toContain("secret");
  expect(app.value("label:令牌")).toBe("");
  await app.clear("label:地址");
  await app.type("label:地址", "http://10.0.0.2:4717");
  await app.press("id:settings-connection-save");
  await app.waitUntil(() => calls(app).includes("save http://10.0.0.2:4717"));
  expect(JSON.stringify(app.accessibility())).not.toContain("secret");
  expect(app.value("label:令牌")).toBe("");
  app.onDialog(() => "断开连接");
  await app.press("id:settings-disconnect");
  await app.waitUntil(() => calls(app).includes("forget"));
});

test("phone: the window fills the screen, sections first, then one with a back button", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", phone);
  await app.waitFor("text:昨天");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-section-general");
  expect(app.shows("label:名字")).toBe(false);
  await app.press("id:settings-section-general");
  await app.waitFor("label:名字");
  expect(app.shows("id:settings-section-connection")).toBe(false);
  await app.press("id:settings-back");
  await app.waitFor("id:settings-section-connection");
});

test("sections: shadcn-nsh rows, the active one selected; Escape closes the window and Ctrl+, opens it again", async () => {
  const app = await open("./fixtures/AppChat.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-window");
  const selected = (key: string) => (app.accessibility(`id:settings-section-${key}`) as { selected?: boolean } | null)?.selected === true;
  expect(selected("general")).toBe(true);
  expect(selected("models")).toBe(false);
  for (const [key, title] of [["models", "模型"], ["channels", "渠道"], ["notifications", "通知"], ["connection", "连接"], ["about", "关于"]] as const) {
    await app.press(`id:settings-section-${key}`);
    await app.waitUntil(() => selected(key));
    expect(selected("general")).toBe(false);
    expect(app.count(`text:${title}`)).toBeGreaterThan(1);
  }
  await app.keyboard.press("Escape");
  await app.waitUntil(() => !app.shows("id:settings-window"));
  await app.keyboard.press("mod+,");
  await app.waitFor("id:settings-window");
});

test("连接: 断开连接 asks the same question as the menu, and a no keeps the connection", async () => {
  const app = await open("./fixtures/AppSettings.fixture.tsx", wide);
  await app.waitFor("id:settings-section-connection");
  await app.press("id:settings-section-connection");
  await app.waitFor("id:settings-disconnect");
  const asked: string[] = [];
  app.onDialog((dialog) => {
    asked.push(`${dialog.title ?? ""} | ${dialog.message ?? ""} | ${dialog.buttons.join(",")}`);
    return "取消";
  });
  await app.press("id:settings-disconnect");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("断开连接？ | 这台设备会忘掉保存的地址和令牌，回到连接页。cutiepi 本身不受影响。 | 取消,断开连接");
  await app.wait(200);
  expect(calls(app)).not.toContain("forget");
  expect(app.shows("id:settings-window")).toBe(true);
});
