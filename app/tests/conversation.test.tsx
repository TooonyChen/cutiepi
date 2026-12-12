import { expect, open, test } from "nsh/test";

test("ChatComposer: shows the conversation and sends the trimmed draft", async () => {
  const app = await open("./fixtures/Conversation.fixture.tsx", { width: 600, height: 1000 });
  expect(app.texts()).toContain("What changed in my inbox since this morning?");
  expect(app.enabled("id:chat-send")).toBe(false);
  await app.type("text:Ask anything", "  Book the dentist  ");
  expect(app.enabled("id:chat-send")).toBe(true);
  await app.press("id:chat-send");
  expect(app.texts()).toContain("log: chat:Book the dentist");
  expect(app.texts()).toContain("Book the dentist");
});

test("ChatComposer: switching tabs reports the tab", async () => {
  const app = await open("./fixtures/Conversation.fixture.tsx", { width: 600, height: 1000 });
  await app.press("Inbox");
  expect(app.texts()).toContain("log: tab:Inbox");
});

test("PromptBar: Return sends too", async () => {
  const app = await open("./fixtures/Conversation.fixture.tsx", { width: 600, height: 1000 });
  await app.type("text:Write a message", "Plan Friday");
  await app.submit("text:Plan Friday");
  expect(app.texts()).toContain("log: prompt:Plan Friday");
});

test("PromptBar: pressing send calls onSend with the text", async () => {
  const app = await open("./fixtures/Conversation.fixture.tsx", { width: 600, height: 1000 });
  await app.type("text:Write a message", "Summarize my week");
  await app.press("id:prompt-send");
  expect(app.texts()).toContain("log: prompt:Summarize my week");
});

test("PromptBar: / opens the command menu and picking inserts the command", async () => {
  const app = await open("./fixtures/Conversation.fixture.tsx", { width: 600, height: 1000 });
  await app.type("text:Write a message", "/re");
  expect(app.texts()).toContain("/remind");
  expect(app.texts()).toContain("Type to search commands");
  await app.press("/remind");
  expect(app.value("label:Prompt")).toBe("/remind ");
});

test("PromptBar: the model picker reports the chosen model", async () => {
  const app = await open("./fixtures/Conversation.fixture.tsx", { width: 600, height: 1000 });
  await app.press("label:Choose model");
  await app.press("Large");
  expect(app.texts()).toContain("log: model:large");
});

test("ThinkingState: toggles open and reports row presses", async () => {
  const app = await open("./fixtures/Streaming.fixture.tsx", { width: 600, height: 1000 });
  expect(app.texts()).toContain("Ran 3 tools");
  await app.press("Ran 3 tools");
  expect(app.texts()).toContain("log: expanded:true");
  await app.waitFor("notes/today.md");
  await app.press("notes/today.md");
  expect(app.texts()).toContain("log: row:Read");
});

test("StreamingText: holds follow-ups back while streaming, then reports them", async () => {
  const app = await open("./fixtures/Streaming.fixture.tsx", { width: 600, height: 1000 });
  let blocked = false;
  try {
    await app.press("Move the review to Thursday 10:00");
  } catch {
    blocked = true;
  }
  expect(blocked).toBe(true);
  await app.press("Finish");
  expect(app.texts().join(" ")).toContain("Thursday keeps the review ahead of the freeze");
  await app.press("Move the review to Thursday 10:00");
  expect(app.texts()).toContain("log: followUp:Move the review to Thursday 10:00");
  await app.press("label:Copy");
  expect(app.texts()).toContain("log: action:copy");
});
