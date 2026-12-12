import { expect, open, test } from "nsh/test";

const size = { width: 700, height: 1200 };

test("SidebarNav: picking a row calls onPick, a nav item onNavigate", async () => {
  const app = await open("./fixtures/Navigation.fixture.tsx", size);
  expect(app.texts()).toContain("Morning brief, 7:30");
  expect(app.shows("New chat")).toBe(false);
  await app.press("Chase the overdue invoice");
  expect(app.texts()).toContain("log: pick:invoice");
  await app.press("Activity");
  expect(app.texts()).toContain("log: nav:activity");
});

test("SidebarNav: the group's search filters its rows", async () => {
  const app = await open("./fixtures/Navigation.fixture.tsx", size);
  await app.press("label:Search Scheduled");
  await app.type("text:Search", "leeds");
  expect(app.texts()).toContain("Train prices to Leeds");
  expect(app.shows("Morning brief, 7:30")).toBe(false);
});

test("SidebarNav: collapse reports the change", async () => {
  const app = await open("./fixtures/Navigation.fixture.tsx", size);
  await app.press("label:Collapse sidebar");
  expect(app.texts()).toContain("log: collapsed:true");
  await app.press("label:Expand sidebar");
  expect(app.texts()).toContain("log: collapsed:false");
});

test("SearchList: filters, shows the empty state and reports a choice", async () => {
  const app = await open("./fixtures/Navigation.fixture.tsx", size);
  await app.type("text:Search actions", "mia");
  expect(app.texts()).toContain("Draft a reply to Mia");
  expect(app.shows("Show open tasks")).toBe(false);
  await app.press("Draft a reply to Mia");
  expect(app.texts()).toContain("log: search:Draft a reply to Mia");
  await app.clear("label:Search actions");
  await app.type("label:Search actions", "zzzz");
  expect(app.texts()).toContain("No results found");
});
