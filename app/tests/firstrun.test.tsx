// The first run of the real app entry: it asks for the address and the token,
// checks them against the daemon, keeps them on the device and never shows
// the token.

import { expect, open, test } from "nsh/test";

const network = {
  "GET http://127.0.0.1:4717/api/v1/*": (request: { headers: Record<string, string> }) =>
    request.headers.authorization === "Bearer right-token"
      ? { status: 200, body: { api: 1, lastMessageId: 0, messages: [], hasMore: false, tasks: [], triggers: [] } }
      : { status: 401, body: { error: "bad token" } },
};

test("first run: a wrong token is refused, the right one is kept", async () => {
  const app = await open("../App.tsx", { network, width: 1440, height: 900, platform: "web", locale: "zh-CN" });
  await app.waitFor("text:连接到 cutiepi");
  expect(app.enabled("连接")).toBe(false);
  await app.type("label:地址", "127.0.0.1:4717");
  await app.type("label:令牌", "wrong");
  await app.press("连接");
  await app.waitFor("text:令牌不对。");
  await app.clear("label:令牌");
  await app.type("label:令牌", "right-token");
  await app.press("连接");
  await app.waitFor("text:对话");
  expect(app.texts().join(" ")).not.toContain("right-token");
  const stored = Object.values(app.storage()).join(" ");
  expect(stored).toContain("http://127.0.0.1:4717");
});

test("a saved connection skips the first-run screen", async () => {
  const app = await open("../App.tsx", {
    network,
    width: 1440,
    height: 900,
    platform: "web",
    locale: "zh-CN",
    storage: { "cutiepi.connection": JSON.stringify({ address: "http://127.0.0.1:4717", token: "right-token" }) },
  });
  await app.waitFor("label:账户菜单");
  expect(app.shows("连接到 cutiepi")).toBe(false);
});
