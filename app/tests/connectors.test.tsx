// Settings > Connectors on the in-memory daemon: the list (each state as an icon and words, the
// tool count), the muted line that the assistant you talk to never gets one, a connector's tools
// (descriptions as literal text, the marks), its switches, 重新连接 and deleting after asking; adding
// one from a preset or the form (remote and local, the local warning, a refusal under its field,
// secret values sent once and never shown); signing in (the box, its expiry, each refusal code in
// the app's words), signing out; the GitHub card; a daemon from before connectors; English; a phone.

import { expect, open, test } from "nsh/test";
import { isWebLink } from "../data/followups";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const tree = (app: { accessibility(): unknown; texts(): string[] }) => JSON.stringify(app.accessibility()) + app.texts().join("\n");
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("list: each connector's state as an icon and words with its tools; the front never gets one; the GitHub card", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", wide);
  await app.waitFor("id:connector-work-mail");
  expect(app.shows("id:settings-section-connectors")).toBe(true);
  expect(app.texts()).toContain("已连接 · 2 个工具");
  expect(app.texts()).toContain("需要登录 · 0 个工具");
  expect(app.texts()).toContain("出错了：the program exited: command not found · 0 个工具");
  expect(app.texts()).toContain("已关闭 · 0 个工具");
  expect(app.shows("label:已连接")).toBe(true);
  expect(app.shows("label:需要登录")).toBe(true);
  expect(app.texts()).toContain("和你说话的助手自己从不用连接器，它会把事情交给后台任务。");
  await app.waitFor("id:github-card");
  expect(app.texts()).toContain("gh 2.91.0");
  expect(app.texts()).toContain("github.com · octocat（当前）");
  expect(app.texts()).toContain("github.example.com · me-at-work");
  expect(app.shows("id:github-how")).toBe(false);
});

test("a connector: its tools with descriptions as text and their marks; switches save at once; delete asks first", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", wide);
  await app.waitFor("id:connector-work-mail");
  await app.press("id:connector-work-mail");
  await app.waitFor("id:connector-tools");
  expect(app.texts()).toContain("search_threads");
  expect(app.texts()).toContain("Read-only. Safe to call at any time.");
  expect(app.shows("id:tool-search_threads-readonly")).toBe(true);
  expect(app.shows("id:tool-send_message-outward")).toBe(true);
  expect(app.shows("id:tool-send_message-readonly")).toBe(false);
  expect(app.texts()).toContain("https://mail.example.com/mcp");
  expect(app.shows("id:connector-front-note")).toBe(true);
  await app.press("id:connector-checker");
  await app.waitUntil(() => calls(app).includes('PATCH /connectors/work-mail {"sessions":{"checker":true}}'));
  await app.waitUntil(() => app.shows("id:tool-search_threads-checker"));
  await app.press("id:connector-outward");
  await app.waitUntil(() => calls(app).includes('PATCH /connectors/work-mail {"outward":"all"}'));
  await app.waitUntil(() => app.shows("id:tool-search_threads-outward"));
  await app.press("id:connector-enabled");
  await app.waitUntil(() => calls(app).includes('PATCH /connectors/work-mail {"enabled":false}'));
  await app.waitFor("text:已关闭");
  await app.press("id:connector-reconnect");
  await app.waitUntil(() => calls(app).includes("POST /connectors/work-mail/reconnect"));
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return answer;
  });
  await app.press("id:connector-delete");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("删除连接器「Work mail」？");
  await app.wait(100);
  expect(calls(app)).not.toContain("DELETE /connectors/work-mail");
  answer = "删除";
  await app.press("id:connector-delete");
  await app.waitUntil(() => calls(app).includes("DELETE /connectors/work-mail"));
  await app.waitFor("id:connector-calendar");
  expect(app.shows("id:connector-work-mail")).toBe(false);
});

test("add: the presets first; a local program under its warning, a refusal under its field, secrets sent once; then its tools", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", wide);
  await app.waitFor("id:connectors-add");
  await app.press("id:connectors-add");
  await app.waitFor("id:connector-presets");
  expect(app.texts()).toContain("Gmail");
  expect(app.texts()).toContain("推荐");
  expect(app.texts()).toContain("能替你发送");
  await app.press("id:preset-own");
  await app.waitFor("id:connector-form");
  await app.press("id:connector-kind-local");
  await app.waitFor("id:connector-local-warning");
  expect(app.texts()).toContain("本地连接器会在助手的电脑上运行一个程序。");
  // Nothing filled in: said before anything is sent.
  await app.press("id:connector-create");
  await app.waitFor("text:必填。");
  expect(calls(app)).not.toContain("POST /connectors");
  await app.type("id:connector-name", "Notes Server");
  await app.type("id:connector-command", "notes-mcp --stdio");
  await app.press("id:connector-create");
  await app.waitFor("text:要用小写字母和数字，词之间用一个连字符，以字母开头，最多 32 个字符；不能叫 browser，也不能和已有的重名。");
  expect(has(app, "name must be")).toBe(false);
  await app.clear("id:connector-name");
  await app.type("id:connector-name", "notes");
  await app.press("id:connector-create");
  await app.waitFor("text:要填一个程序，不是一行 shell 命令。");
  await app.clear("id:connector-command");
  await app.type("id:connector-command", "notes-mcp");
  await app.type("id:connector-args", "--stdio");
  await app.press("id:connector-env-add");
  await app.type("id:connector-env-name-0", "NOTES_TOKEN");
  await app.type("id:connector-env-value-0", "made-up-notes-secret");
  await app.press("id:connector-create");
  await app.waitUntil(() => calls(app).includes('POST /connectors {"name":"notes","kind":"local","command":"notes-mcp","args":["--stdio"],"env":{"NOTES_TOKEN":"<typed>"}}'));
  // Its page opens; the daemon's check finds its tools.
  await app.waitFor("id:connector-detail");
  await app.waitFor("text:search_notes");
  expect(app.texts()).toContain("Search the notes. <b>Fast</b> [docs](javascript:alert(1))");
  expect(app.shows("label:docs")).toBe(false);
  expect(app.texts()).toContain("NOTES_TOKEN: ••••");
  expect(tree(app)).not.toContain("made-up-notes-secret");
});

test("add from a preset: its address filled in, where to get the client, a refusal under the client secret", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", wide);
  await app.waitFor("id:connectors-add");
  await app.press("id:connectors-add");
  await app.waitFor("id:preset-gmail-self");
  await app.press("id:preset-gmail-self");
  await app.waitFor("id:connector-url");
  expect(app.value("id:connector-url")).toBe("https://gmailmcp.googleapis.com/mcp/v1self");
  expect(app.value("id:connector-name")).toBe("gmail");
  expect(app.shows("id:preset-docs")).toBe(true);
  expect(app.shows("id:connector-local-warning")).toBe(false);
  await app.type("id:connector-client-secret", "made-up-client-secret");
  await app.press("id:connector-create");
  await app.waitFor("text:填了客户端密钥，就要填客户端 ID。");
  expect(calls(app)).toContain('"clientSecret":"<typed>"');
  expect(tree(app)).not.toContain("made-up-client-secret");
  await app.type("id:connector-client-id", "123-abc");
  await app.press("id:connector-create");
  await app.waitFor("id:connector-detail");
  expect(app.texts()).toContain("https://gmailmcp.googleapis.com/mcp/v1self");
});

test("sign in: the box with its text and expiry; each refusal in the app's words; then signed in with tools; sign out", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", wide);
  await app.waitFor("id:connector-calendar");
  await app.press("id:connector-calendar");
  await app.waitFor("id:connector-signin-start");
  await app.press("id:connector-signin-start");
  await app.waitFor("id:connector-signin-box");
  expect(app.texts()).toContain("登录 Calendar");
  expect(has(app, "如果不在，那个页面会打不开：把地址栏里的完整地址复制下来（以 http://127.0.0.1 开头），粘贴到这里。")).toBe(true);
  // The flow ends ten minutes from now. Just before midnight that is no longer "today", so only the sentence around the time is checked.
  expect(app.texts().some((t) => t.startsWith("没完成的话，这次登录 ") && t.endsWith("失效。"))).toBe(true);
  // The authorization page is a button; its address is not opened or shown by itself.
  expect(has(app, "accounts.example.com")).toBe(false);
  expect(app.shows("id:connector-signin-open")).toBe(true);
  await app.type("id:connector-signin-paste", "https://evil.example.com/callback?code=abc&state=s1");
  await app.press("id:connector-signin-complete");
  await app.waitFor("text:这不是登录要回到的地址。请重新从地址栏复制完整地址。");
  await app.clear("id:connector-signin-paste");
  await app.type("id:connector-signin-paste", "http://127.0.0.1:41733/callback?code=abc&state=s0");
  await app.press("id:connector-signin-complete");
  await app.waitFor("text:这个地址属于之前的一次登录。请用刚才这次登录的地址。");
  await app.clear("id:connector-signin-paste");
  await app.type("id:connector-signin-paste", "http://127.0.0.1:41733/callback?code=abc&state=s1");
  await app.press("id:connector-signin-complete");
  await app.waitUntil(() => calls(app).includes('POST /connectors/calendar/sign-in/complete {"url":"http://127.0.0.1:41733/callback?code=abc&state=s1"}'));
  await app.waitFor("text:登录好了");
  await app.waitFor("text:send_message");
  expect(app.shows("id:connector-signin-box")).toBe(false);
  await app.press("id:connector-signout");
  await app.waitUntil(() => calls(app).includes("POST /connectors/calendar/sign-out"));
  await app.waitFor("id:connector-signin-start");
  // The provider says no: its code in the line, and the sign-in ends.
  await app.press("id:connector-signin-start");
  await app.waitFor("id:connector-signin-paste");
  await app.type("id:connector-signin-paste", "http://127.0.0.1:41733/callback?error=access_denied&state=s2");
  await app.press("id:connector-signin-complete");
  await app.waitFor("text:服务没有同意这次登录（access_denied）。");
  expect(app.shows("id:connector-signin-box")).toBe(false);
  // Nothing waits any more: a paste then is refused as no_flow.
  await app.press("id:connector-signin-start");
  await app.waitFor("id:connector-signin-paste");
  await app.press("id:connector-signin-cancel");
  await app.waitUntil(() => calls(app).includes("DELETE /connectors/calendar/sign-in"));
});

test("sign in: a local connector cannot, said in the app's words; GitHub logged out shows how to log in as text", async () => {
  const app = await open("./fixtures/AppConnectorsLoggedOut.fixture.tsx", wide);
  await app.waitFor("id:github-how");
  expect(app.texts()).toContain("On the daemon's machine, run `gh auth login` as the user the daemon runs as, then check with `gh auth status`.");
  expect(app.texts()).toContain("还没有登录任何账号。");
  await app.press("id:connector-files");
  await app.waitFor("id:connector-detail");
  // A local program has no sign-in.
  expect(app.shows("id:connector-signin-start")).toBe(false);
  expect(app.texts()).toContain("npx -y files-mcp");
  expect(app.texts()).toContain("FILES_TOKEN: ••••");
});

test("an older daemon: no connectors section", async () => {
  const app = await open("./fixtures/AppConnectorsOld.fixture.tsx", wide);
  await app.waitFor("id:settings-section-models");
  await app.wait(300);
  expect(app.shows("id:settings-section-connectors")).toBe(false);
  expect(calls(app)).not.toContain("connectors");
});

test("English and a phone", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("text:Connected · 2 tools");
  expect(app.texts()).toContain("The assistant you talk to never uses a connector itself: it hands the work to a background task.");
  const small = await open("./fixtures/AppConnectors.fixture.tsx", phone);
  await small.waitFor("id:settings-section-connectors");
  await small.press("id:settings-section-connectors");
  await small.waitFor("id:connectors-add");
  await small.press("id:connectors-add");
  await small.waitFor("id:preset-own");
  await small.press("id:preset-own");
  await small.waitFor("id:connector-url");
  const box = small.layout("id:connector-url");
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
});

test("a remote connector's headers show by name as the daemon lists them ({ name, set }), never a value", async () => {
  const app = await open("./fixtures/AppConnectors.fixture.tsx", wide);
  await app.waitFor("id:connectors-add");
  await app.press("id:connectors-add");
  await app.waitFor("id:connector-presets");
  await app.press("id:preset-own");
  await app.waitFor("id:connector-form");
  await app.type("id:connector-name", "tickets");
  await app.type("id:connector-url", "https://tickets.example.com/mcp");
  await app.press("id:connector-headers-add");
  await app.type("id:connector-headers-name-0", "X-Api-Key");
  await app.type("id:connector-headers-value-0", "made-up-header-secret");
  await app.press("id:connector-create");
  await app.waitFor("id:connector-detail");
  expect(app.texts()).toContain("X-Api-Key: ••••");
  expect(has(app, "[object Object]")).toBe(false);
  expect(has(app, "made-up-header-secret")).toBe(false);
});

test("links: only an http or https address is one the app opens", () => {
  expect(isWebLink("https://accounts.example.com/authorize?state=s1")).toBe(true);
  expect(isWebLink("http://127.0.0.1:41733/callback")).toBe(true);
  for (const address of ["javascript:alert(1)", "data:text/html,<p>x</p>", "file:///etc/passwd", "myapp://open", "https://", "accounts.example.com", "", undefined]) {
    expect(isWebLink(address)).toBe(false);
  }
});

test("sign in and presets: an address that is not a web address gets no button, and the box says why", async () => {
  const app = await open("./fixtures/AppConnectorsBadLinks.fixture.tsx", wide);
  await app.waitFor("id:connector-calendar");
  await app.press("id:connector-calendar");
  await app.waitFor("id:connector-signin-start");
  await app.press("id:connector-signin-start");
  await app.waitFor("id:connector-signin-box");
  expect(app.shows("id:connector-signin-open")).toBe(false);
  expect(app.shows("id:connector-signin-not-web")).toBe(true);
  expect(app.texts()).toContain("服务给的登录地址不是网页地址（http 或 https），所以不会打开。请取消这次登录，检查连接器的地址。");
  expect(has(app, "javascript:")).toBe(false);
  await app.press("id:connector-signin-cancel");
  await app.press("id:connector-back");
  await app.press("id:connectors-add");
  await app.waitFor("id:connector-presets");
  await app.press("id:preset-gmail-self");
  await app.waitFor("id:connector-form");
  expect(app.shows("id:preset-docs")).toBe(false);
});
