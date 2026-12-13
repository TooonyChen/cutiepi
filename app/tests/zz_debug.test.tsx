import { expect, open, test } from "nsh/test";
const wide = { width: 1440, height: 1100, platform: "web" as const, locale: "zh-CN" };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
test("debug", async () => {
  const app = await open("./fixtures/AppFollowup.fixture.tsx", wide);
  await app.waitFor("text:已到上海转运中心");
  const asked: string[] = [];
  let answer = "取消";
  app.onDialog((dialog) => {
    asked.push(`${dialog.title} -> ${answer} @ ${calls(app)}`);
    return answer;
  });
  await app.press("id:followup-end");
  await app.wait(500);
  answer = "结束跟进";
  await app.press("id:followup-end");
  await app.wait(1500);
  answer = "取消";
  await app.press("id:followup-delete");
  await app.wait(1000);
  console.log(JSON.stringify(asked, null, 1));
  expect(1).toBe(1);
});
