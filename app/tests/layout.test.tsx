import { expect, open, test } from "nsh/test";

const wide = { width: 1440, height: 1600, platform: "web" as const };

test("AppShell: wide windows show the sidebar and the header", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("Cutie");
  expect(app.texts()).toContain("Using the browser");
  expect(app.texts()).toContain("Morning brief, 7:30");
  expect(app.texts()).toContain("Today");
  expect(app.shows("label:menu")).toBe(false);
  await app.press("label:More");
  expect(app.texts()).toContain("log: action:more");
});

test("AppShell: a narrow window has no sidebar until the menu opens the drawer", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", { width: 390, height: 1600 });
  expect(app.texts()).toContain("Book the dentist for Thursday");
  expect(app.shows("Morning brief, 7:30")).toBe(false);
  await app.press("label:menu");
  expect(app.shows("Morning brief, 7:30")).toBe(true);
  await app.press("Activity");
  expect(app.texts()).toContain("log: nav:activity");
});

test("AgentScreen: the bar hands control over and back, and expands", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("live view");
  expect(app.texts()).toContain("The assistant has control");
  await app.press("Take over");
  expect(app.texts()).toContain("log: control:you");
  expect(app.texts()).toContain("You have control");
  await app.press("Hand back");
  expect(app.texts()).toContain("log: control:agent");
  await app.press("label:Expand");
  expect(app.texts()).toContain("log: expand");
});

test("ActivityList: three labelled sections of task rows", async () => {
  const app = await open("./fixtures/Layout.fixture.tsx", wide);
  expect(app.texts()).toContain("Working on");
  expect(app.texts()).toContain("Keeping an eye on");
  expect(app.texts()).toContain("Finished");
  await app.press("id:task-train");
  expect(app.texts()).toContain("log: activity:train");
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
