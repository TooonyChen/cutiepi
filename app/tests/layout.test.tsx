import { expect, open, test } from "nsh/test";

const wide = { width: 1440, height: 1300, platform: "web" as const };

test("AppShell: wide windows show the sidebar, the header and the side panel", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("Cutie");
  expect(app.texts()).toContain("Using the browser");
  expect(app.texts()).toContain("Agent");
  expect(app.texts()).toContain("Morning brief, 7:30");
  expect(app.texts()).toContain("Today");
  await app.press("label:Open the activity pane");
  expect(app.texts()).toContain("log: action:activity");
});

test("AgentScreen: the control bar hands control over and back", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("The assistant has control");
  await app.press("Take over");
  expect(app.texts()).toContain("log: control:you");
  expect(app.texts()).toContain("You have control");
  await app.press("Hand back");
  expect(app.texts()).toContain("log: control:agent");
});

test("ActivityList: three labelled sections of task rows", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("Working on");
  expect(app.texts()).toContain("Keeping an eye on");
  expect(app.texts()).toContain("Finished");
  await app.press("id:task-train");
  expect(app.texts()).toContain("log: activity:train");
});

test("AppShell: a narrow window shows only the conversation", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", { width: 390, height: 1300 });
  expect(app.texts()).toContain("Book the dentist for Thursday");
  expect(app.shows("Morning brief, 7:30")).toBe(false);
  expect(app.shows("Browser agent's screen")).toBe(false);
});

test("SidePanel and AgentScreen: header controls and the picture slot", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("live view");
  await app.press("label:Close pane");
  expect(app.texts()).toContain("log: panelClose");
  await app.press("label:Browser agent's screen");
  expect(app.texts()).toContain("log: open");
});

test("RecommendationCard: accept, and promoting an alternative", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("High confidence");
  expect(app.texts()).toContain("Mia Chen");
  expect(app.texts()).toContain("30 min");
  await app.press("Alternatives");
  await app.press("Friday 14:00, two people late");
  expect(app.texts()).toContain("log: select:friday");
  expect(app.texts()).toContain("Needs review");
  await app.press("Configure");
  expect(app.texts()).toContain("log: accept:friday");
  expect(app.texts()).toContain("Accepted");
});

test("ContextCards: heading, count and source chips", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("All sources");
  expect(app.texts()).toContain("310 characters");
  await app.press("Release Plan.pdf");
  expect(app.texts()).toContain("log: source:Release Plan.pdf");
});

test("RecordsTable: rows, footer, selection and views", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("Very strong");
  expect(app.texts()).toContain("5 count");
  expect(app.texts()).toContain("Sort & filter");
  await app.press("label:Select Jon Park");
  expect(app.texts()).toContain("log: selection:jon");
  await app.press("label:Select all");
  expect(app.texts()).toContain("log: selection:mia,jon,sam,ada,dent");
  await app.press("Clients");
  expect(app.texts()).toContain("log: view:clients");
  await app.press("Ada Brooks");
  expect(app.texts()).toContain("log: row:ada");
});
