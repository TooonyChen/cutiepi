import { expect, open, test } from "nsh/test";

const size = { width: 700, height: 1400 };

test("TaskRows: three states render and pressing a row calls onSelect", async () => {
  const app = await open("./fixtures/Work.fixture.tsx", size);
  expect(app.texts()).toContain("Completed");
  expect(app.texts()).toContain("Failed");
  expect(app.texts()).toContain("2");
  await app.press("Resolve calendar conflicts");
  expect(app.texts()).toContain("log: select:calendar");
  await app.waitFor("Proposing new slots");
});

test("TaskRows: retry on a failed row calls onRetry", async () => {
  const app = await open("./fixtures/Work.fixture.tsx", size);
  await app.press("label:Retry");
  expect(app.texts()).toContain("log: retry:expenses");
});

test("ApprovalCard: answering every question submits the answers", async () => {
  const app = await open("./fixtures/Work.fixture.tsx", { ...size, clock: {} });
  expect(app.texts()).toContain("1 / 2");
  expect(app.enabled("label:Continue")).toBe(false);
  await app.press("Let me edit it first");
  await app.clock!.runFor(600);
  expect(app.texts()).toContain("Who else should be told?");
  await app.press("Your manager");
  await app.press("Design team channel");
  await app.press("label:Send");
  expect(app.texts()).toContain("Answers sent");
  expect(app.texts()).toContain(
    'log: submit:[{"selected":[1],"custom":""},{"selected":[1,0],"custom":""}]',
  );
});

test("ApprovalCard: dismiss calls onDismiss", async () => {
  const app = await open("./fixtures/Work.fixture.tsx", size);
  await app.press("label:Dismiss");
  expect(app.texts()).toContain("log: dismiss");
  expect(app.texts()).toContain("Open approval");
});

test("ToolChips: rows open and diff chips report presses", async () => {
  const app = await open("./fixtures/Work.fixture.tsx", size);
  expect(app.texts()).toContain("drafts/mia.eml");
  await app.press("Check calendars");
  expect(app.texts()).toContain("log: toggle:Check calendars:true");
  await app.waitFor("✓ 5 calendars read");
  await app.press("label:Show diff for ledger.json");
  expect(app.texts()).toContain("log: diff:ledger.json");
});
