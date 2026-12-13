// Beautiful UI's CodeBlock, ported: the listing, Copy, the diff, and plain text kept plain.

import { expect, open, test } from "nsh/test";
import { highlightLine } from "../components/CodeBlock";
import * as data from "../gallery/data";

const size = { width: 700, height: 1200 };

test("CodeBlock: a numbered listing, and Copy puts the whole text on the clipboard", async () => {
  const app = await open("./fixtures/CodeBlock.fixture.tsx", size);
  expect(app.texts()).toContain("churn.ts");
  expect(app.texts()).toContain("1");
  expect(app.texts()).toContain("7");
  await app.press("id:listing-copy");
  await app.waitFor("text:Copied");
  expect(app.clipboard()).toBe(data.codeLines.join("\n"));
  expect(app.texts()).toContain(`log: copy:${data.codeLines.join("\n").length}`);
});

test("CodeBlock: the diff counts its additions and deletions and has no Copy", async () => {
  const app = await open("./fixtures/CodeBlock.fixture.tsx", size);
  expect(app.texts()).toContain("churn.diff");
  expect(app.texts()).toContain("+2");
  expect(app.texts()).toContain("-1");
  expect(app.shows("id:diff-copy")).toBe(false);
});

test("CodeBlock: without numbers or colouring, the text is shown as written", async () => {
  const app = await open("./fixtures/CodeBlock.fixture.tsx", size);
  expect(app.texts()).toContain("<b>x</b> **y** [z](https://example.com)");
  await app.press("id:plain-copy");
  expect(app.clipboard()).toBe("<b>x</b> **y** [z](https://example.com)");
  expect(app.openedUrls()).toEqual([]);
});

test("CodeBlock: colouring splits strings, keywords and calls and keeps every character", () => {
  const line = '  await freezer.store(base, { temp: "-16C" });';
  const parts = highlightLine(line);
  expect(parts.map((p) => (typeof p === "string" ? p : p.text)).join("")).toBe(line);
  expect(parts).toContainEqual({ text: "await", tone: "keyword" });
  expect(parts).toContainEqual({ text: '"-16C"', tone: "string" });
  expect(parts).toContainEqual({ text: "store", tone: "call" });
});
