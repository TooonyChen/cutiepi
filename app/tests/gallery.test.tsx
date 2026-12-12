// The gallery's settings pieces: the account row, the settings rows and the window.

import { expect, open, test } from "nsh/test";

test("gallery: the account row, settings rows and the settings window", async () => {
  const app = await open("../Gallery.tsx", { width: 1440, height: 1000, platform: "web" });
  await app.waitFor("text:Account Row");
  expect(app.texts()).toContain("192.168.1.5:4717");
  expect(app.texts()).toContain("A whole number, at least 1024.");
  await app.press("text:Open the settings window");
  await app.waitFor("id:settings-section-channels");
  await app.press("id:settings-section-channels");
  await app.waitUntil(() => app.texts().some((t) => t.includes("onSelect(channels)")));
});
