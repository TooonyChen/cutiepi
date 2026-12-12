import { expect, open, test } from "nsh/test";

test("Button: renders its label and reports presses", async () => {
  const app = await open("./fixtures/Button.fixture.tsx");
  expect(app.texts()).toContain("Continue");
  await app.press("Continue");
  expect(app.texts()).toContain("log: onPress");
});

test("Button: a disabled button refuses presses", async () => {
  const app = await open("./fixtures/Button.fixture.tsx");
  expect(app.enabled("label:Locked")).toBe(false);
  await expect(app.press("label:Locked")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
  expect(app.texts()).toContain("log: none");
});

test("theme: the token classes resolve to the foundation's colours", async () => {
  const app = await open("./fixtures/Button.fixture.tsx");
  // ink in light: oklch(0.247 0.006 258.361)
  expect(app.spanStyle("text:log: none").color).toBe("#1f2124ff");
  expect(app.spanStyle("text:Continue").fontFamily).toBe("Inter");
  const dark = await open("./fixtures/Button.fixture.tsx", { colorScheme: "dark" });
  expect(dark.spanStyle("text:log: none").color).not.toBe("#1f2124ff");
});

test("Shimmer, StreamText and LoadingState render", async () => {
  const app = await open("./fixtures/Atoms.fixture.tsx", { clock: {} });
  expect(app.texts()).toContain("Reading your calendar");
  expect(app.texts()).toContain("Syncing mail");
  expect(app.texts()).toContain("1m 5.3s");
  await app.clock!.runFor(1000);
  expect(app.texts().join(" ")).toContain("Hello from the stream.");
  expect(app.texts()).toContain("log: onDone");
});
