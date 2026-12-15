// Speech to text on the in-memory daemon with a fake microphone: recording, stopping and
// cancelling, the text put in the field and never sent, each refusal in the app's words,
// stopping by itself before the daemon's limits, a daemon where voice is not set up or does
// not exist, the task page, 设置 > 语音, English and a phone.

import { expect, open, test } from "nsh/test";
import { webRecorderAvailable, webRecorderBlocked } from "../data/webRecorder";

const zh = { locale: "zh-CN" };
const wide = { width: 1440, height: 1100, platform: "web" as const, ...zh };
const phone = { width: 390, height: 844, ...zh };
const english = { "cutiepi.prefs": JSON.stringify({ name: "", language: "en", appearance: "system" }) };
const calls = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("calls:")) ?? "";

async function dictate(app: Awaited<ReturnType<typeof open>>) {
  await app.press("label:说话输入");
  await app.waitFor("id:voice-status");
  await app.waitFor("text:正在录音");
  await app.press("label:停止录音");
}

test("voice: press to record, press again to stop; the text goes into the field and nothing is sent", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.waitFor("label:说话输入");
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  expect(calls(app)).toContain("mic started 1");
  await app.press("label:停止录音");
  await app.waitUntil(() => app.value("label:Prompt") === "明天下午三点开会");
  await app.waitUntil(() => !app.shows("id:voice-status"));
  await app.waitUntil(() => calls(app).includes("mic started 1 stopped 1"));
  expect(calls(app)).toContain("POST /voice/transcriptions audio/webm;codecs=opus 1234 bytes");
  // Nothing went to the assistant: no message on the socket or over HTTP.
  expect(calls(app)).not.toContain("user_message");
  expect(calls(app)).not.toContain("POST /messages");
  // The field has the focus: a key typed goes after the text.
  await app.keyboard.press("a");
  expect(app.value("label:Prompt")).toBe("明天下午三点开会a");
});

test("voice: the text is added after what is already typed", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.type("label:Prompt", "提醒我");
  await dictate(app);
  await app.waitUntil(() => app.value("label:Prompt") === "提醒我 明天下午三点开会");
});

test("voice: cancel drops the recording; nothing is transcribed", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  await app.press("id:voice-cancel");
  await app.waitUntil(() => !app.shows("id:voice-status"));
  await app.waitUntil(() => calls(app).includes("cancelled 1"));
  await app.wait(300);
  expect(calls(app)).not.toContain("POST /voice/transcriptions");
  expect(app.value("label:Prompt")).toBe("");
  expect(app.shows("label:说话输入")).toBe(true);
});

test("voice: leaving the chat composer cancels its recording without transcribing", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.press("id:ctl-limit-3s");
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  await app.press("活动");
  await app.waitFor("text:在留意");
  await app.waitUntil(() => calls(app).includes("mic started 1 stopped 0 cancelled 1"));
  await app.press("对话");
  await app.waitFor("label:说话输入");
  expect(app.shows("id:voice-status")).toBe(false);
  expect(app.value("label:Prompt")).toBe("");
  expect(calls(app)).not.toContain("POST /voice/transcriptions");
  expect(calls(app)).not.toContain("user_message");
});

test("voice: a deliberately stopped dictation remains in the chat draft after navigation", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.press("id:ctl-hold-transcript");
  await dictate(app);
  await app.waitUntil(() => calls(app).includes("POST /voice/transcriptions"));
  await app.press("活动");
  await app.waitFor("text:在留意");
  await app.press("对话");
  await app.waitFor("text:正在转成文字");
  expect(app.shows("id:voice-cancel")).toBe(true);
  await app.press("id:ctl-release-transcript");
  await app.waitUntil(() => app.value("label:Prompt") === "明天下午三点开会");
  expect(calls(app)).toContain("mic started 1 stopped 1 cancelled 0");
  expect(calls(app)).not.toContain("user_message");
  expect(calls(app)).not.toContain("POST /messages");
});

test("voice: returning to the chat draft lets you cancel its pending text", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.type("label:Prompt", "原来写的文字");
  await app.press("id:ctl-hold-transcript");
  await dictate(app);
  await app.waitUntil(() => calls(app).includes("POST /voice/transcriptions"));
  await app.press("活动");
  await app.waitFor("text:在留意");
  await app.press("对话");
  await app.waitFor("text:正在转成文字");
  await app.press("id:voice-cancel");
  await app.waitUntil(() => !app.shows("id:voice-status"));
  await app.press("id:ctl-release-transcript");
  await app.wait(150);
  expect(app.value("label:Prompt")).toBe("原来写的文字");
  expect(app.shows("label:说话输入")).toBe(true);
  expect(calls(app)).not.toContain("user_message");
  expect(calls(app)).not.toContain("POST /messages");
});

test("voice: a microphone refused, missing or unable to record says so in the app's words", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  const cases: Array<[string, string]> = [
    ["mic-denied", "没有麦克风权限。在浏览器里允许 cutiepi 使用麦克风，再试一次。"],
    ["mic-no_device", "没找到麦克风。"],
    ["mic-unsupported", "这个浏览器录不出 cutiepi 能用的格式。"],
  ];
  for (const [control, text] of cases) {
    await app.press(`id:ctl-${control}`);
    await app.press("label:说话输入");
    await app.waitFor(`text:${text}`);
    expect(app.shows("id:voice-status")).toBe(false);
  }
  expect(calls(app)).not.toContain("POST /voice/transcriptions");
});

test("voice: each refusal of the daemon in the app's words; an unknown code keeps its reason; the field stays as it was", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  const cases: Array<[string, string]> = [
    ["not_configured", "语音输入还没设置好，到 设置 > 语音 里设置。"],
    ["too_large", "录音太长或太大了，短一点再试。"],
    ["unsupported_format", "这种录音格式转不了文字。"],
    ["empty", "没听到说话。"],
    ["provider_refused", "语音服务拒绝了请求，检查一下 设置 > 语音 里的地址、密钥和模型。"],
    ["provider_unreachable", "连不上语音服务，稍后再试。"],
    ["brand_new_code", "没转成文字：The daemon refused it (brand_new_code)."],
  ];
  await app.type("label:Prompt", "原来的");
  for (const [code, text] of cases) {
    await app.press(`id:ctl-refuse-${code}`);
    await dictate(app);
    await app.waitFor(`text:${text}`);
    expect(app.value("label:Prompt")).toBe("原来的");
  }
});

test("voice: nothing heard says so and leaves the field alone", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.press("id:ctl-heard-nothing");
  await dictate(app);
  await app.waitFor("text:没听到说话。");
  expect(app.value("label:Prompt")).toBe("");
});

test("voice: it stops by itself a second before the daemon's time limit, says so, and transcribes", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.press("id:ctl-limit-3s");
  await app.wait(200);
  await app.press("label:说话输入");
  await app.waitFor("text:正在录音");
  await app.waitFor("text:录音到了上限，已经停下来转成文字。", { timeout: 6000 });
  await app.waitUntil(() => app.value("label:Prompt") === "明天下午三点开会");
  await app.waitUntil(() => calls(app).includes("stopped 1"));
});

test("voice: it stops by itself before the daemon's size limit", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", wide);
  await app.waitFor("label:说话输入");
  await app.press("id:ctl-mic-big");
  await app.press("label:说话输入");
  await app.waitFor("text:录音到了上限，已经停下来转成文字。", { timeout: 6000 });
  await app.waitUntil(() => app.value("label:Prompt") === "明天下午三点开会");
});

test("voice: not set up on the daemon, the microphone opens 设置 > 语音", async () => {
  const app = await open("./fixtures/AppVoiceNotReady.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.waitFor("label:设置语音输入");
  await app.press("label:设置语音输入");
  await app.waitFor("id:settings-voice");
  expect(calls(app)).toContain("mic started 0");
});

test("voice: a daemon from before speech to text shows no microphone", async () => {
  const app = await open("./fixtures/AppVoiceOld.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.wait(300);
  expect(app.shows("id:prompt-mic")).toBe(false);
  // Without a microphone on the device there is none either (the other fixtures give none).
  const plain = await open("./fixtures/AppChat.fixture.tsx", wide);
  await plain.waitFor("text:昨天");
  expect(plain.shows("id:prompt-mic")).toBe(false);
});

test("voice: on a task's page the text goes into its composer and is not sent to the task", async () => {
  const app = await open("./fixtures/AppVoiceTask.fixture.tsx", wide);
  await app.waitFor("text:正在运行 10 条命令");
  await dictate(app);
  await app.waitUntil(() => app.value("label:Prompt") === "明天下午三点开会");
  expect(calls(app)).not.toContain("POST /tasks/t4/continue");
});

test("voice: English, and on a phone", async () => {
  const app = await open("./fixtures/AppVoice.fixture.tsx", { ...wide, storage: english });
  await app.waitFor("label:Dictate");
  await app.press("label:Dictate");
  await app.waitFor("text:Recording");
  await app.press("label:Stop recording");
  await app.waitUntil(() => app.value("label:Prompt") === "明天下午三点开会");
  await app.press("id:ctl-refuse-provider_unreachable");
  await app.press("label:Dictate");
  await app.waitFor("text:Recording");
  await app.press("label:Stop recording");
  await app.waitFor("text:The speech service could not be reached. Try again later.");

  const small = await open("./fixtures/AppVoice.fixture.tsx", phone);
  await small.waitFor("label:说话输入");
  const mic = small.layout("id:prompt-mic");
  expect(mic !== null && mic.x + mic.width <= 390).toBe(true);
  await small.press("label:说话输入");
  await small.waitFor("id:voice-status");
  expect(small.shows("id:voice-cancel")).toBe(true);
});

test("设置 > 语音: what the daemon has, the key never shown, a refused language under its field, a save sending only what changed", async () => {
  const app = await open("./fixtures/AppVoiceSettings.fixture.tsx", wide);
  await app.waitFor("id:settings-voice");
  await app.waitUntil(() => app.value("id:voice-baseUrl") === "https://ws-example.cn-beijing.maas.aliyuncs.com/compatible-mode/v1");
  expect(app.value("id:voice-id")).toBe("qwen3-asr-flash");
  expect(app.value("id:voice-apiKey")).toBe("");
  expect(app.texts()).toContain("录音会发到这个地址转成文字，不会留在这台设备上。");
  // The Qwen hint: the workspace id in the address, keys per region.
  expect(app.texts().some((t) => t.includes("不同地域的密钥不通用"))).toBe(true);
  await app.type("id:voice-language", "Chinese");
  await app.press("id:voice-save");
  await app.waitFor("text:要填语言代码，例如 zh 或 en，或者留空。");
  await app.clear("id:voice-language");
  await app.type("id:voice-language", "zh");
  await app.type("id:voice-apiKey", "new-voice-key");
  await app.press("id:voice-save");
  await app.waitFor("text:已保存");
  expect(calls(app)).toContain('PATCH /settings {"voice":{"language":"zh","apiKey":"<typed>"}}');
  // The key was sent once and is not kept in the field.
  expect(app.value("id:voice-apiKey")).toBe("");
  expect(app.texts().join(" ")).not.toContain("new-voice-key");
});

test("设置 > 语音: 测试 with what is typed, another address needing its own key and an unreachable one in the app's words, and the other service", async () => {
  const app = await open("./fixtures/AppVoiceSettings.fixture.tsx", wide);
  await app.waitFor("id:settings-voice");
  expect(app.texts()).toContain("测试的是这里填的值，不会保存。");
  await app.press("id:voice-test");
  await app.waitFor("text:连上了，用时 640 毫秒。");
  expect(calls(app)).toContain("POST /settings/voice/test {}");
  await app.clear("id:voice-baseUrl");
  await app.type("id:voice-baseUrl", "https://down.example.com/v1");
  // Another address without its own key: the daemon keeps the saved key from it, and the app
  // says so under the key field in its own words.
  await app.press("id:voice-test");
  await app.waitUntil(() => calls(app).includes('POST /settings/voice/test {"baseUrl":"https://down.example.com/v1"}'));
  await app.waitFor("text:这个地址要填它自己的密钥：已保存的密钥只会发给已保存的地址。请填这个地址的密钥。");
  expect(app.texts().join("\n")).not.toContain("saved key is only sent");
  expect(app.shows("text:密钥里不能有空格。")).toBe(false);
  await app.type("id:voice-apiKey", "made-up-voice-key-0002");
  await app.waitUntil(() => !app.shows("text:这个地址要填它自己的密钥：已保存的密钥只会发给已保存的地址。请填这个地址的密钥。"));
  await app.press("id:voice-test");
  await app.waitFor("text:连不上语音服务，稍后再试。");
  expect(calls(app)).toContain('POST /settings/voice/test {"baseUrl":"https://down.example.com/v1","apiKey":"<typed>"}');
  // OpenAI-compatible: its own hint, and the style is saved.
  await app.press("id:voice-style-openai");
  await app.waitFor("text:接收 /audio/transcriptions 的服务地址。");
  await app.clear("id:voice-baseUrl");
  await app.type("id:voice-baseUrl", "http://10.0.0.5:8000/v1");
  await app.press("id:voice-save");
  await app.waitFor("text:已保存");
  expect(calls(app)).toContain('PATCH /settings {"voice":{"style":"openai","baseUrl":"http://10.0.0.5:8000/v1","apiKey":"<typed>"}}');
});

test("设置 > 语音: a daemon from before speech to text gets one plain line; English", async () => {
  const old = await open("./fixtures/AppVoiceSettingsOld.fixture.tsx", wide);
  await old.waitFor("id:voice-unavailable");
  expect(old.texts()).toContain("这个 cutiepi 版本还没有语音输入");
  const en = await open("./fixtures/AppVoiceSettings.fixture.tsx", { ...wide, storage: english });
  await en.waitFor("id:settings-voice");
  expect(en.texts()).toContain("Language");
  expect(en.texts()).toContain("Recordings are sent to this address to be turned into text. They are not kept on this device.");
  expect(en.texts()).toContain("OpenAI-compatible");
  expect(en.texts()).toContain("Test");
});

test("voice: a page the browser gives no microphone (plain http, not localhost) says why when the button is pressed", async () => {
  const app = await open("./fixtures/AppVoiceInsecure.fixture.tsx", wide);
  await app.waitFor("text:昨天");
  await app.waitFor("label:为什么不能语音输入");
  await app.press("label:为什么不能语音输入");
  await app.waitFor("id:voice-note");
  expect(app.texts()).toContain("浏览器只让通过 https 或 localhost 打开的页面用麦克风。请用 https 地址打开 cutiepi，或者在运行它的那台电脑上打开。");
  // Nothing is recorded and the settings do not open: there is nothing to set up there.
  expect(app.shows("id:voice-status")).toBe(false);
  expect(app.shows("id:settings-voice")).toBe(false);
});

test("voice: the browser's microphone is blocked only where there is none and the page is not in a secure context", () => {
  const withMic = { navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } } };
  expect(webRecorderAvailable(withMic)).toBe(true);
  expect(webRecorderBlocked({ ...withMic, isSecureContext: true })).toBe(false);
  expect(webRecorderBlocked({ navigator: {}, isSecureContext: false })).toBe(true);
  // No microphone API in a secure context, or outside a browser: not something https would change.
  expect(webRecorderBlocked({ navigator: {}, isSecureContext: true })).toBe(false);
  expect(webRecorderBlocked({})).toBe(false);
});
