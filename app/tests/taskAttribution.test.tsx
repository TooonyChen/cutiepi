import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/AppTaskAttribution.fixture.tsx";
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };

test("a requester steers and reopens a task without being mistaken for the person", async () => {
  const app = await open(fixture, { width: 1440, height: 1100, platform: "web", storage: english });
  await app.waitFor("text:No stops");
  const texts = app.texts();
  expect(texts).toContain("cutiepi wrote: <b>Check</b> **both**");
  expect(texts).toContain("cutiepi answered for you: Direct");
  expect(texts).toContain("cutiepi wrote (your message attached): Check again");
  expect(texts).toContain("cutiepi answered (your message attached): Earlier");
  expect(texts.some((t) => t.startsWith("cutiepi reopened the task,"))).toBe(true);
  expect(texts.some((t) => t.startsWith("You reopened the task,"))).toBe(false);
  expect(texts.filter((t) => t === "You answered")).toHaveLength(1);
});

test("the phone view distinguishes attached messages from direct answers in Chinese", async () => {
  const app = await open(fixture, { width: 390, height: 844, locale: "zh-CN" });
  await app.waitFor("text:No stops");
  const texts = app.texts();
  expect(texts).toContain("cutiepi 发来消息：<b>Check</b> **both**");
  expect(texts).toContain("cutiepi 替你回答：Direct");
  expect(texts).toContain("cutiepi 发来消息（附有你的原话）：Check again");
  expect(texts).toContain("cutiepi 回答（附有你的原话）：Earlier");
  expect(texts.some((t) => t.startsWith("cutiepi 重新打开了这个任务，"))).toBe(true);
  expect(texts.filter((t) => t === "你回答了")).toHaveLength(1);
});

test("a subtask names its parent as the requester", async () => {
  const app = await open("./fixtures/AppSubtaskAttribution.fixture.tsx", { width: 390, height: 844, storage: english });
  await app.waitFor("text:The parent task answered: After March");
  const texts = app.texts();
  expect(texts).toContain("The parent task wrote: Check other dates");
  expect(texts.some((t) => t.startsWith("The parent task reopened this task,"))).toBe(true);
  expect(texts.some((t) => t.startsWith("cutiepi answered"))).toBe(false);
});
