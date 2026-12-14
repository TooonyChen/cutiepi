// Settings > Skills on the in-memory daemon: what a skill is, the folder and how to add one; the
// list (name, description as text, who wrote it, size, scripts, the latest change, what could
// not be loaded); a skill's read view (SKILL.md, its text files and earlier versions as literal
// text, a binary named only); deleting an added one after asking, each refusal in the app's
// words, a bundled one offering none; the list kept live by the `skills` event; the empty state;
// daemons from before skills (no section) and before the skills index (no authors); English.

import { expect, open, test } from "nsh/test";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1000, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const has = (app: { texts(): string[] }, part: string) => app.texts().some((t) => t.includes(part));

test("list: what a skill is, the folder, how to add one, each skill with who wrote it, and what could not be loaded", async () => {
  const app = await open("./fixtures/AppSkills.fixture.tsx", wide);
  await app.waitFor("id:skill-added:meeting-notes");
  expect(app.shows("id:settings-section-skills")).toBe(true);
  expect(app.texts()).toContain("技能是助手在后台任务里遵循的说明。");
  expect(app.texts()).toContain("要加一个技能，在对话里跟 cutiepi 说就行。");
  expect(app.texts()).toContain("/home/me/.cutiepi/pi-agent/skills");
  for (const name of ["meeting-notes", "pdf-tools", "house-style"]) expect(app.texts()).toContain(name);
  // The description as written, markup and all.
  expect(app.texts()).toContain("Extract text and tables from PDF files. <b>Use when reading PDFs.</b>");
  // Who wrote each, from the daemon's author.
  expect(app.texts().find((t) => t.startsWith("cutiepi 自己写的"))).toContain("cutiepi 2 小时前改过");
  expect(app.texts().find((t) => t.startsWith("你让加的"))).toContain("带脚本");
  expect(app.texts().find((t) => t.startsWith("cutiepi 自带"))).toContain("不会告诉任务有它");
  expect(app.texts()).toContain("有的技能没能载入");
  expect(app.texts()).toContain("/home/me/.cutiepi/pi-agent/skills/broken/SKILL.md: description is required");
  // Another skill appears when the daemon says the skills changed.
  await app.waitFor("text:travel-booking", { timeout: 4000 });
});

test("read view: SKILL.md, the text files and the earlier versions as literal text; a binary named only", async () => {
  const app = await open("./fixtures/AppSkills.fixture.tsx", wide);
  await app.waitFor("id:skill-added:pdf-tools");
  await app.press("id:skill-added:pdf-tools");
  await app.waitFor("id:skill-file-SKILL.md");
  expect(has(app, "<script>alert(1)</script>")).toBe(true);
  expect(has(app, "[the guide](javascript:alert(2))")).toBe(true);
  // Nothing in it becomes a link.
  expect(app.shows("label:the guide")).toBe(false);
  expect(app.shows("id:skill-file-scripts/extract.sh")).toBe(true);
  expect(has(app, 'pdftotext "$1" -')).toBe(true);
  expect(app.texts()).toContain("assets/logo.png：二进制文件或链接，不显示");
  expect(app.texts()).toContain("/home/me/.cutiepi/pi-agent/skills/pdf-tools/SKILL.md");
  await app.press("id:skill-back");
  await app.press("id:skill-added:meeting-notes");
  await app.waitFor("id:skill-history");
  expect(app.texts()).toContain("SKILL.md 以前的版本");
  expect(has(app, "写的人：cutiepi（任务 t14）")).toBe(true);
  expect(has(app, "Decisions first.")).toBe(true);
  expect(app.texts().some((t) => t.startsWith("任务 t14 ") && t.endsWith("写的"))).toBe(true);
});

test("delete: asks first, a no keeps it, a yes deletes it; a bundled one offers none; a refusal in the app's words", async () => {
  const app = await open("./fixtures/AppSkills.fixture.tsx", wide);
  await app.waitFor("id:skill-bundled:house-style");
  await app.press("id:skill-bundled:house-style");
  await app.waitFor("id:skill-file-SKILL.md");
  expect(app.shows("id:skill-delete")).toBe(false);
  await app.press("id:skill-back");
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(dialog.title ?? "");
    return answer;
  });
  await app.press("id:skill-added:meeting-notes");
  await app.waitFor("id:skill-delete");
  await app.press("id:skill-delete");
  await app.waitUntil(() => asked.length === 1);
  expect(asked[0]).toBe("删除技能「meeting-notes」？");
  await app.wait(100);
  expect(calls(app)).not.toContain("DELETE /skills");
  answer = "删除";
  await app.press("id:skill-delete");
  await app.waitUntil(() => calls(app).includes("DELETE /skills/added:meeting-notes"));
  await app.waitFor("text:删掉了「meeting-notes」");
  await app.waitFor("id:skill-added:pdf-tools");
  expect(app.shows("id:skill-added:meeting-notes")).toBe(false);
  const refused = await open("./fixtures/AppSkillsRefused.fixture.tsx", wide);
  refused.onDialog(() => "删除");
  await refused.waitFor("id:skill-added:pdf-tools");
  await refused.press("id:skill-added:pdf-tools");
  await refused.waitFor("id:skill-delete");
  await refused.press("id:skill-delete");
  await refused.waitFor("text:这不是技能文件夹里的技能，什么也没删。");
  expect(has(refused, "that is not a skill")).toBe(false);
  // The skill stays where it was.
  expect(refused.shows("id:skill-reader")).toBe(true);
});

test("empty: says there are none and how to get one", async () => {
  const app = await open("./fixtures/AppSkillsEmpty.fixture.tsx", wide);
  await app.waitFor("id:skills-empty");
  expect(app.texts()).toContain("还没有技能");
  expect(app.shows("id:skills-problems")).toBe(false);
});

test("older daemons: without skills no section; without the skills index an added skill is just added", async () => {
  const old = await open("./fixtures/AppSkillsOld.fixture.tsx", wide);
  await old.waitFor("id:settings-section-models");
  await old.wait(300);
  expect(old.shows("id:settings-section-skills")).toBe(false);
  const plain = await open("./fixtures/AppSkillsNoAuthors.fixture.tsx", wide);
  await plain.waitFor("id:skill-added:meeting-notes");
  expect(plain.texts().filter((t) => t.startsWith("已添加 ·")).length).toBe(2);
  expect(plain.texts().some((t) => t.startsWith("cutiepi 自己写的"))).toBe(false);
  await plain.press("id:skill-added:meeting-notes");
  await plain.waitFor("id:skill-file-SKILL.md");
  expect(plain.shows("id:skill-history")).toBe(false);
  expect(plain.shows("id:skill-written")).toBe(false);
});

test("English and a phone", async () => {
  const app = await open("./fixtures/AppSkills.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("text:Skills are instructions the assistant follows in its background tasks.");
  expect(app.texts().some((t) => t.startsWith("Written by cutiepi ·"))).toBe(true);
  expect(app.texts().some((t) => t.startsWith("Added by you ·"))).toBe(true);
  expect(app.texts().some((t) => t.startsWith("Ships with cutiepi ·"))).toBe(true);
  const small = await open("./fixtures/AppSkills.fixture.tsx", phone);
  await small.waitFor("id:settings-section-skills");
  await small.press("id:settings-section-skills");
  await small.waitFor("id:skill-added:pdf-tools");
  const box = small.layout("id:skill-added:pdf-tools");
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
});
