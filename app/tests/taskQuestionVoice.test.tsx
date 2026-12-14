import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/AppTaskQuestionVoice.fixture.tsx";
const wide = { width: 1440, height: 1100, platform: "web" as const, locale: "zh-CN" };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";
const first = "text:它问：要订带早餐的房间吗？";
const second = "text:它问：需要无烟房吗？";

test("dictation started for the old question can be kept, but never sent as the new answer", async () => {
  const app = await open(fixture, wide);
  await app.waitFor(first);
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  // The question changes before Stop, not only while the transcription request is running.
  await app.press("id:ctl-next-question");
  await app.waitFor(second);
  await app.press("label:停止录音");
  await app.waitFor("text:正在转成文字");
  await app.press("id:ctl-release-asr");
  await app.waitFor("text:语音转写已保留在上一题的草稿里，没有发送。");
  expect(app.value("label:Prompt")).toBe("明天下午三点开会");
  await app.submit("label:Prompt");
  await app.waitFor("id:task-refusal");
  expect(app.value("label:Prompt")).toBe("明天下午三点开会");
  expect(calls(app)).not.toContain("POST /tasks/t2/");
});

test("old dictation arriving during a newer answer leaves the newer words intact", async () => {
  const app = await open(fixture, wide);
  await app.waitFor(first);
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  await app.press("label:停止录音");
  await app.waitFor("text:正在转成文字");
  await app.press("id:ctl-next-question");
  await app.waitFor(second);
  await app.type("label:Prompt", "只答第二题");
  await app.press("id:ctl-release-asr");
  await app.waitFor("text:草稿已改变，没有加入语音转写。你的编辑已保留。");
  expect(app.value("label:Prompt")).toBe("只答第二题");
  expect(calls(app)).not.toContain("POST /tasks/t2/");
  await app.submit("label:Prompt");
  await app.waitFor("text:已经回答了它的问题");
  expect(calls(app)).toContain('POST /tasks/t2/questions/q2/answer {"text":"只答第二题"}');
});

test("editing the same draft during transcription prevents an old append", async () => {
  const app = await open(fixture, wide);
  await app.waitFor(first);
  await app.type("label:Prompt", "现有草稿");
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  await app.press("label:停止录音");
  await app.waitFor("text:正在转成文字");
  await app.type("label:Prompt", "，以这段为准");
  await app.press("id:ctl-release-asr");
  await app.waitFor("text:草稿已改变，没有加入语音转写。你的编辑已保留。");
  expect(app.value("label:Prompt")).toBe("现有草稿，以这段为准");
  expect(calls(app)).not.toContain("POST /tasks/t2/");
});

test("dictation begun with no question is not inserted as an answer to a new question", async () => {
  const app = await open(fixture, wide);
  await app.waitFor(first);
  await app.press("id:ctl-resolve-question");
  await app.waitUntil(() => !app.shows("id:task-question"));
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  await app.press("id:ctl-next-question");
  await app.waitFor(second);
  await app.press("label:停止录音");
  await app.waitFor("text:正在转成文字");
  await app.press("id:ctl-release-asr");
  await app.waitFor("text:任务或问题已改变，没有加入语音转写。");
  expect(app.value("label:Prompt")).toBe("");
  expect(calls(app)).not.toContain("POST /tasks/t2/");
});
