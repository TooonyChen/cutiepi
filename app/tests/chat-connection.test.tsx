import { expect, open, test } from "nsh/test";

const first = { address: "http://first.example.test", token: "first-fixture" };
const rejected = { address: "http://rejected.example.test", token: "rejected-fixture" };
const second = { address: "http://second.example.test", token: "second-fixture" };
const original = "My original draft only belongs on the first server";
const notice = "Delivery not confirmed. Check the conversation before sending again.";
const next = "An explicitly new message to the second server";
const v1 = (address: string, path: string) => `${address}/api/v1/${path}`;
const options = {
  width: 1440, height: 1100, locale: "en-US", platform: "web" as const,
  storage: { "cutiepi.connection": JSON.stringify(first) },
  network: {
    [`GET ${v1(first.address,"status")}`]: { status: 200, body: { api: 1, version: "fixture", lastMessageId: 0, browser: { enabled: false, liveView: false, control: "nobody" } } },
    [`GET ${v1(rejected.address,"status")}`]: { status: 401, body: { error: "unauthorized" } },
    [`GET ${v1(second.address,"status")}`]: { status: 200, body: { api: 1, version: "fixture", lastMessageId: 0, browser: { enabled: false, liveView: false, control: "nobody" } } },
    [`POST ${v1(first.address,"messages")}`]: { error: "connection reset" },
    [`POST ${v1(second.address,"messages")}`]: {
      status: 202,
      body: { message: { id: 1, role: "user", at: "2026-12-12T09:00:00.000Z", text: next } },
    },
  },
};
async function seed() {
  const app = await open("../App.tsx", options);
  await app.waitFor("label:Prompt");
  await app.type("label:Prompt", original);
  await app.submit("label:Prompt");
  await app.waitFor(`text:${notice}`);
  return app;
}
async function settings(app: Awaited<ReturnType<typeof open>>) {
  await app.keyboard.press("mod+,");
  await app.press("id:settings-section-connection");
}
async function select(app: Awaited<ReturnType<typeof open>>, connection: typeof first) {
  await app.clear("label:Address");
  await app.type("label:Address", connection.address);
  await app.clear("label:Token");
  await app.type("label:Token", connection.token);
  await app.press("id:settings-connection-save");
}

test("conversation retains restored text through real Activity navigation until explicitly sent", async () => {
  const app = await seed();
  await app.press("Restore draft");
  expect(app.value("label:Prompt")).toBe(original);
  expect(app.texts()).not.toContain(notice);
  await app.press("Activity");
  await app.press("Conversation");
  expect(app.value("label:Prompt")).toBe(original);
  expect(app.requests().filter((r) => r.method === "POST")).toHaveLength(1);
});

test("rejected Settings connection keeps the draft; successful save remounts only the new connection", async () => {
  const app = await seed();
  await app.press("Restore draft");
  await settings(app);
  await select(app, rejected);
  await app.waitFor("text:The token is wrong.");
  expect(JSON.parse(app.storage()["cutiepi.connection"] ?? "null")).toEqual(first);
  await app.press("id:settings-close");
  expect(app.value("label:Prompt")).toBe(original);
  await settings(app);
  await select(app, second);
  await app.waitUntil(() => JSON.parse(app.storage()["cutiepi.connection"] ?? "null")?.address === second.address);
  await app.waitFor("label:Prompt");
  expect(app.value("label:Prompt")).toBe("");
  expect(app.texts()).not.toContain(original);
  await app.type("label:Prompt", next);
  await app.submit("label:Prompt");
  await app.waitUntil(() => app.requests().some((r) => r.method === "POST" && r.url === v1(second.address,"messages")));
  const posts = app.requests().filter((r) => r.method === "POST");
  expect(posts.map((r) => [r.url, JSON.parse(r.body ?? "{}").text])).toEqual([
    [v1(first.address,"messages"), original], [v1(second.address,"messages"), next],
  ]);
});

test("validating the unchanged connection keeps its restored composer draft", async () => {
  const app = await seed();
  await app.press("Restore draft");
  await settings(app);
  const before = app.requests().filter((r) => r.method === "GET" && r.url === v1(first.address, "status")).length;
  await app.press("id:settings-connection-save");
  await app.waitUntil(() => app.requests().filter((r) => r.method === "GET" && r.url === v1(first.address, "status")).length > before);
  await app.waitUntil(() => !app.shows("id:settings-close") || app.shows("text:Saved"));
  if (app.shows("id:settings-close")) await app.press("id:settings-close");
  expect(app.value("label:Prompt")).toBe(original);
  expect(app.requests().filter((r) => r.method === "POST")).toHaveLength(1);
});
