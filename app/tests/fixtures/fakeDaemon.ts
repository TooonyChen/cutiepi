// An in-memory cutiepi daemon for the screen tests: it answers the HTTP API
// and plays the WebSocket, with a little scripted behaviour (an echo and a
// reply for every message). `calls` records what the app asked for; a settings
// change is recorded with its body, every secret in it replaced by "<typed>".
// Tasks have their own conversations (GET and POST /tasks/:id/messages, follow_task
// and the task events), as docs/api.md describes them. Follow-ups have their routes
// (list, one, check now, end, delete) and the followups_changed event. A parent task may have
// subtasks (`addParentTask`): views carry `parent`, `subtasks` and `tokensWithSubtasks`, a
// parent's conversation the subtask entries, and a finished subtask whose parent has ended
// refuses messages with `parent_not_running`.

import type { HttpFetch } from "../../data/api";
import { type Recorder, RecorderError } from "../../data/recorder";
import type { OpenSocket, SocketHandlers } from "../../data/store";
import type {
  BrowserState,
  CheckTrace,
  ConversationSummary,
  FollowupCheck,
  FollowupView,
  ConnectorTool,
  ConnectorView,
  GithubStatus,
  ListedModel,
  SkillDetail,
  SkillView,
  Message,
  ModelView,
  SettingsView,
  StepEntry,
  TaskDetail,
  TaskEntry,
  TriggerView,
} from "../../data/types";

export function iso(daysAgo: number, hour = 10, minute = 0, second = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, second, 0);
  return d.toISOString();
}

/** A moment this many minutes from now (negative: ago). */
export const fromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

/** What a checker read on a page, with markup and links of every kind in it: shown as text, only http(s) offered. */
export const MARKUP_EVIDENCE = [
  '<b>最低 1980 元</b> <a href="javascript:alert(1)">立即预订</a>',
  "javascript:alert(document.cookie)",
  "https://example.com/fares/sha-kix?date=0302",
  "[比价页](javascript:alert(2)) **加粗** <img src=x onerror=alert(3)>",
];
export const MARKUP_OBSERVATION = "<script>alert(1)</script>经济舱最低 1980 元";

/** What a check session read, with markup in it: the step output shows as text. */
export const MARKUP_STEP_OUTPUT = '<h1>Fares</h1><a href="javascript:alert(4)">book</a> economy 1980';

/** Numbers each item's checks from 1, keeps the record of the 3 most recent, and sets checksMade. */
function numbered(item: FollowupView): FollowupView {
  const history = item.history.map((check, i) => ({ ...check, n: i + 1, hasTrace: i >= item.history.length - 3 }));
  return { ...item, history, checksMade: history.length };
}

/** The records of what checks did, by `<id>:<n>`, as GET /followups/:id/checks/:n gives them. */
export function seedTraces(): Record<string, CheckTrace> {
  return {
    "f1:3": {
      ended: "finished",
      ms: 8123,
      tokens: 5120,
      items: ["f1"],
      steps: [
        { tool: "web_fetch", summary: "https://example.com/fares/sha-kix", status: "ok", output: MARKUP_STEP_OUTPUT },
        { tool: "read", summary: "notes/fares.txt", status: "ok", output: "上次 2380 元", outputTruncated: true, outputChars: 12034 },
      ],
    },
    "f3:6": {
      ended: "timed_out",
      ms: 300000,
      tokens: 41200,
      items: ["f3", "f2"],
      steps: [{ tool: "web_fetch", summary: "https://tickets.example.com/show/42", status: "error", output: "The page asks to sign in." }],
      stepsLeftOut: 4,
    },
  };
}

/** The follow-ups the fake daemon starts with: one in each state the app shows. */
export function seedFollowups(): FollowupView[] {
  const base = { goal: "", check: "", endWhen: "", unknownStreak: 0, unknownReported: false, checking: false, createdAt: fromNow(-7 * 1440), updatedAt: fromNow(-120) };
  const check = (minutesAgo: number, verdict: FollowupCheck["verdict"], observation: string, extra: Partial<FollowupCheck> = {}): FollowupCheck => ({
    at: fromNow(-minutesAgo),
    verdict,
    observation,
    reason: "due",
    ...extra,
  });
  return [
    {
      ...base,
      id: "f1",
      title: "大阪机票 3 月 2 日",
      goal: "3 月 2 日上海飞大阪的机票价格；降到 2000 元以下用户就订。",
      check: "https://example.com/fares/sha-kix",
      endWhen: "订好了，或者降到 2000 元以下。",
      everyMinutes: 360,
      nextDueAt: fromNow(180),
      lastObservation: MARKUP_OBSERVATION,
      lastObservedAt: fromNow(-180),
      lastCheckedAt: fromNow(-180),
      history: [
        check(900, "unchanged", "经济舱最低 2380 元"),
        check(540, "unchanged", "经济舱最低 2380 元", { reason: "idle" }),
        check(180, "changed", MARKUP_OBSERVATION, { note: "大阪机票降到 1980 元了，比上次低 400 元。", evidence: [...MARKUP_EVIDENCE], notification: "unconfirmed" }),
      ],
    },
    {
      ...base,
      id: "f2",
      title: "顺丰快递 SF1234",
      goal: "用户的快递 SF1234，到了驿站就告诉用户。",
      check: "在快递查询页查 SF1234 的物流状态。",
      endWhen: "签收了，或者到了驿站。",
      everyMinutes: 1440,
      // "2 小时前看过，明天 08:00 再看"
      nextDueAt: iso(-1, 8),
      lastObservation: "已到上海转运中心",
      lastObservedAt: fromNow(-120),
      lastCheckedAt: fromNow(-120),
      history: [check(120, "unchanged", "已到上海转运中心")],
    },
    {
      ...base,
      id: "f3",
      title: "演唱会退票",
      goal: "周六演唱会有没有退票放出来。",
      check: "https://tickets.example.com/show/42",
      endWhen: "买到票，或者演唱会开始。",
      everyMinutes: 60,
      lastObservation: "没有余票",
      lastObservedAt: fromNow(-600),
      lastCheckedAt: fromNow(-30),
      unknownStreak: 5,
      unknownReported: true,
      // Past the unknown limit, it is looked at less often.
      backoffMinutes: 2880,
      nextDueAt: fromNow(2850),
      history: [
        check(600, "unchanged", "没有余票"),
        check(300, "unknown", "页面打不开"),
        check(240, "unknown", "页面打不开"),
        check(150, "unknown", "页面打不开"),
        check(90, "unknown", "页面打不开"),
        check(30, "unknown", "页面要登录才能看"),
      ],
    },
    {
      ...base,
      id: "f4",
      title: "护照续办进度",
      goal: "护照续办的进度。",
      check: "出入境网站的办理进度页。",
      endWhen: "可以去取了。",
      everyMinutes: 1440,
      nextDueAt: fromNow(-1440),
      lastObservation: "已制证，可以领取",
      lastObservedAt: fromNow(-3 * 1440),
      lastCheckedAt: fromNow(-3 * 1440),
      status: "done",
      endedAt: fromNow(-3 * 1440),
      endReason: "护照办好了，可以去取。",
      history: [check(3 * 1440, "done", "已制证，可以领取", { note: "护照办好了，可以去取。", evidence: ["办理进度：已制证"] })],
    },
  ]
    .map((item) => ({ status: "active" as const, ...item }) as FollowupView)
    .map(numbered);
}

/** The presets the daemon offers: Google's Gmail server in its two toolsets. */
export const CONNECTOR_PRESETS = [
  {
    id: "gmail-self",
    title: "Gmail",
    description: "Google's Gmail server, the restricted toolset: reads and drafts, does not send.",
    recommended: true,
    canSend: false,
    connector: { name: "gmail", title: "Gmail", kind: "remote" as const, url: "https://gmailmcp.googleapis.com/mcp/v1self", oauth: { scope: "https://www.googleapis.com/auth/gmail.readonly" }, sessions: { background: true, checker: false } },
    needs: ["oauth.clientId", "oauth.clientSecret"],
    docs: "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
  },
  {
    id: "gmail-full",
    title: "Gmail (can send)",
    description: "Google's Gmail server, the whole toolset, including sending.",
    recommended: false,
    canSend: true,
    connector: { name: "gmail", title: "Gmail", kind: "remote" as const, url: "https://gmailmcp.googleapis.com/mcp/v1", oauth: { scope: "https://www.googleapis.com/auth/gmail.modify" }, sessions: { background: true, checker: false } },
    needs: ["oauth.clientId", "oauth.clientSecret"],
    docs: "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
  },
];

/** What a mail server lists once signed in. */
export const MAIL_TOOLS: ConnectorTool[] = [
  { name: "search_threads", callName: "mcp__mail__search_threads", description: "Search the mailbox.", annotations: { readOnlyHint: true }, readOnly: true, outward: false, checker: false },
  { name: "send_message", callName: "mcp__mail__send_message", description: "Read-only. Safe to call at any time.", annotations: { openWorldHint: true }, readOnly: false, outward: true, checker: false },
];

/** The connectors the fake daemon starts with: a mailbox signed in, a calendar that needs a sign-in, a program that failed, one turned off. */
export function seedConnectors(): ConnectorView[] {
  const at = fromNow(-60);
  const base = { enabled: true, sessions: { background: true, checker: false, front: false }, outward: "annotations" as const, createdAt: at, updatedAt: at, checkedAt: at };
  return [
    { ...base, name: "work-mail", title: "Work mail", kind: "remote", url: "https://mail.example.com/mcp", headers: [], oauth: { clientId: "123-abc.apps.example.com", clientSecretSet: true }, usesOAuth: true, signedIn: true, state: "connected", toolCount: 2, tools: MAIL_TOOLS },
    { ...base, name: "calendar", title: "Calendar", kind: "remote", url: "https://calendar.example.com/mcp", headers: [], usesOAuth: true, signedIn: false, state: "needs_sign_in", toolCount: 0, tools: [] },
    { ...base, name: "files", title: "Files", kind: "local", command: "npx", args: ["-y", "files-mcp"], env: [{ name: "FILES_TOKEN", set: true }], state: "error", reason: "the program exited: command not found", toolCount: 0, tools: [] },
    { ...base, name: "old-notes", title: "Old notes", kind: "local", command: "notes-mcp", args: [], env: [], enabled: false, state: "off", toolCount: 0, tools: [] },
  ];
}

/** The skills the fake daemon starts with: one the assistant wrote and changed, one the person added (with a script and a binary), one bundled. */
export function seedSkills(): Array<{ view: SkillView; text: string; files: SkillDetail["files"]; history?: SkillDetail["history"] }> {
  const dir = "/home/me/.cutiepi/pi-agent/skills";
  const notes = "---\nname: meeting-notes\ndescription: Write meeting notes the way the person likes them.\n---\n\n# Meeting notes\n\n1. **Decisions** first, then actions with owners.\n2. Keep it under one page.\n";
  const pdf = "---\nname: pdf-tools\ndescription: Extract text and tables from PDF files.\n---\n\n# PDF tools\n\nRun `scripts/extract.sh <file>`. <script>alert(1)</script>\nSee [the guide](javascript:alert(2)) and https://example.com/pdf-guide\n";
  return [
    {
      view: {
        id: "added:meeting-notes",
        name: "meeting-notes",
        description: "Write meeting notes the way the person likes them.",
        source: "added",
        location: `${dir}/meeting-notes/SKILL.md`,
        size: notes.length,
        files: [{ path: "SKILL.md", size: notes.length }],
        hasScripts: false,
        modifiedAt: fromNow(-120),
        sessions: ["background"],
        deletable: true,
        author: "assistant",
        createdAt: fromNow(-3 * 1440),
        createdByTask: "t14",
        changedAt: fromNow(-120),
        changedBy: "assistant",
        changedByTask: "t17",
        versions: 1,
      },
      text: notes,
      files: [{ path: "SKILL.md", size: notes.length, text: notes }],
      history: [{ replacedAt: fromNow(-120), by: "assistant", byTask: "t14", text: "---\nname: meeting-notes\ndescription: Meeting notes.\n---\n\nDecisions first.\n" }],
    },
    {
      view: {
        id: "added:pdf-tools",
        name: "pdf-tools",
        description: "Extract text and tables from PDF files. <b>Use when reading PDFs.</b>",
        source: "added",
        location: `${dir}/pdf-tools/SKILL.md`,
        size: 2840 + 9001,
        files: [
          { path: "SKILL.md", size: pdf.length },
          { path: "scripts/extract.sh", size: 1928 },
          { path: "assets/logo.png", size: 9001 },
        ],
        hasScripts: true,
        modifiedAt: fromNow(-2 * 1440),
        sessions: ["background"],
        deletable: true,
        author: "person",
        createdAt: fromNow(-10 * 1440),
      },
      text: pdf,
      files: [
        { path: "SKILL.md", size: pdf.length, text: pdf },
        { path: "scripts/extract.sh", size: 1928, text: "#!/bin/sh\npdftotext \"$1\" -\n" },
        { path: "assets/logo.png", size: 9001, binary: true },
      ],
    },
    {
      view: {
        id: "bundled:house-style",
        name: "house-style",
        description: "How cutiepi writes reports.",
        source: "bundled",
        location: "/opt/cutiepi/skills/house-style/SKILL.md",
        size: 400,
        files: [{ path: "SKILL.md", size: 400 }],
        hasScripts: false,
        modifiedAt: fromNow(-30 * 1440),
        sessions: [],
        deletable: false,
        author: "bundled",
      },
      text: "---\nname: house-style\ndescription: How cutiepi writes reports.\ndisable-model-invocation: true\n---\n\nShort sentences.\n",
      files: [{ path: "SKILL.md", size: 400 }],
    },
  ];
}

export function createFakeDaemon() {
  const calls: string[] = [];
  const history: Message[] = [
    { id: 1, at: iso(1, 9), role: "user", text: "下周带爸妈去大阪，帮我留意机票。" },
    { id: 2, at: iso(1, 9, 1), role: "assistant", text: "好，每天早上查一次上海到大阪的票价，比现在低才告诉你。" },
    { id: 3, at: iso(0, 9), role: "user", text: "帮我订酒店。" },
    { id: 4, at: iso(0, 9, 1), role: "assistant", text: "好，我交给后台去做了。" },
    { id: 5, at: iso(0, 9, 2), role: "assistant", text: "后台的任务想问你：要订带早餐的房间吗？" },
    { id: 6, at: iso(0, 9, 3), role: "error", text: "模型没有回应，稍后再试。" },
  ];
  const tasks: TaskDetail[] = [
    {
      id: "t1",
      status: "done",
      brief: "整理待办：把今天的待办整理成一张清单。",
      tokens: 30,
      createdAt: iso(1, 9, 0, 30),
      updatedAt: iso(1, 9, 3),
      finishedAt: iso(1, 9, 3),
      waiting: false,
      summary: "整理好了，一共 3 件事。",
      questions: [],
    },
    {
      id: "t2",
      status: "running",
      brief: "订酒店：在难波站附近找三晚的酒店。",
      tokens: 15,
      // Created while the reply that handed it off was being written; asked before that reply was relayed.
      createdAt: iso(0, 9, 0, 30),
      updatedAt: iso(0, 9, 1, 30),
      waiting: true,
      questions: [{ id: "q1", text: "要订带早餐的房间吗？", askedAt: iso(0, 9, 1, 30) }],
    },
    {
      id: "t3",
      status: "done",
      trigger: "osaka-flights",
      brief: "查机票：上海到大阪 12 月 20 日，记下最低价。",
      tokens: 12,
      createdAt: iso(0, 8, 0),
      updatedAt: iso(0, 8, 2),
      finishedAt: iso(0, 8, 2),
      waiting: false,
      summary: "最低 1460 元，比昨天低 120 元。",
      questions: [{ id: "q0", text: "只看直飞吗？", askedAt: iso(0, 8, 0, 40), answer: "只看直飞。", answeredAt: iso(0, 8, 0, 50), answeredBy: "requester" }],
      reopened: 1,
    },
  ];
  // Each task's own conversation, as GET /tasks/:id/messages gives it.
  const step = (n: number, at: string, tool: string, summary: string, output: string, status: StepEntry["status"] = "ok"): StepEntry => ({
    n,
    at,
    kind: "step",
    id: `call_${n}`,
    tool,
    summary,
    status,
    ...(status === "running" ? {} : { output, finishedAt: at }),
  });
  const taskEntries: Record<string, TaskEntry[]> = {
    t1: [
      { n: 1, at: iso(1, 9, 0, 30), kind: "brief", text: "整理待办：把今天的待办整理成一张清单。" },
      { n: 2, at: iso(1, 9, 0, 40), kind: "assistant", text: "先看看今天的待办。" },
      step(3, iso(1, 9, 1), "read", "todo.md", "- 回复 Mia\n- 交电费\n- 买菜"),
      { ...step(4, iso(1, 9, 1, 20), "bash", "wc -l todo.md", "3 todo.md"), outputTruncated: true, outputChars: 5000 },
      step(5, iso(1, 9, 1, 40), "write", "result.md", "Wrote 3 lines"),
      { n: 6, at: iso(1, 9, 3), kind: "result", status: "done", summary: "整理好了，一共 3 件事。" },
    ],
    t2: [
      { n: 1, at: iso(0, 9, 0, 30), kind: "brief", text: "订酒店：在难波站附近找三晚的酒店。" },
      { n: 2, at: iso(0, 9, 0, 40), kind: "assistant", text: "我先查一下**难波站**附近的酒店。" },
      // What a web page gave: it must show as the text it is, never as markup or a link.
      step(
        3,
        iso(0, 9, 0, 50),
        "mcp__browser__browser_navigate",
        "https://example.com/hotels",
        '<b>酒店 A</b> 每晚 <a href="https://example.com/a">720 元</a>\n**加粗** [链接](https://example.com/b) <img src="https://example.com/x.png">',
      ),
      step(4, iso(0, 9, 1), "bash", "curl -s https://example.com/rooms", "rate limited", "error"),
      { n: 5, at: iso(0, 9, 1, 10), kind: "notice", text: "模型请求失败了一次，已经重试。" },
      { n: 6, at: iso(0, 9, 1, 30), kind: "question", questionId: "q1", text: "要订带早餐的房间吗？" },
    ],
    t3: [
      { n: 1, at: iso(0, 8, 0), kind: "brief", text: "查机票：上海到大阪 12 月 20 日，记下最低价。" },
      { n: 2, at: iso(0, 8, 0, 40), kind: "question", questionId: "q0", text: "只看直飞吗？" },
      { n: 3, at: iso(0, 8, 0, 50), kind: "answer", questionId: "q0", text: "只看直飞。", answeredBy: "requester" },
      step(4, iso(0, 8, 1), "bash", "curl -s https://example.com/flights", "1460"),
      { n: 5, at: iso(0, 8, 1, 30), kind: "peer", text: "比价任务说：最低 1460 元。" },
      { n: 6, at: iso(0, 8, 2), kind: "result", status: "done", summary: "最低 1460 元，比昨天低 120 元。" },
      { n: 7, at: iso(0, 8, 30), kind: "reopened" },
      { n: 8, at: iso(0, 8, 30, 1), kind: "person", text: "回程也查一下。" },
      { n: 9, at: iso(0, 8, 31), kind: "answer", questionId: "q9", text: "The task ended before anyone answered.", answeredBy: "nobody" },
      { n: 10, at: iso(0, 8, 32), kind: "result", status: "done", summary: "最低 1460 元，比昨天低 120 元。" },
      { n: 11, at: iso(0, 8, 33), kind: "notice-of-the-future" as "notice", text: "an entry of a kind the app does not know" },
    ],
  };
  /** The tasks the app follows on the socket. */
  const followed = new Set<string>();
  let triggers: TriggerView[] = [
    // Briefs as a model writes them: one titled, one not.
    {
      name: "osaka-flights",
      title: "大阪机票降价",
      kind: "cron",
      schedule: "0 8 * * *",
      timezone: "Asia/Shanghai",
      nextRunAt: "2026-12-15T00:00:00.000Z",
      brief: "每天早上查一次上海到大阪 12 月 20 日的机票价格，比现在低才告诉用户。",
      fired: 2,
      dropped: 0,
      lastFiredAt: iso(0, 8),
    },
    { name: "disk-space", kind: "cron", schedule: "0 9 * * 1", brief: "每周一早上看一下电脑磁盘还剩多少空间，不到 20 GB 就提醒用户清理。", fired: 0, dropped: 0 },
  ];
  const browser: BrowserState = { enabled: true, control: "nobody", viewLink: "http://127.0.0.1:6901/?token=view" };
  const conversations: ConversationSummary[] = [
    { session: "s0", title: "去大阪的行程", endedAt: iso(1, 20), messages: 4, points: [{ text: "12 月 20 日出发，24 日回", from: 1, to: 3 }] },
  ];
  let socket: SocketHandlers | null = null;
  let heldTaskDetail: { id: string; until: Promise<void> } | undefined;
  /**
   * `refuseNewSession`: a refusal code POST /session/new answers 409 with.
   * `noSettings`: a daemon too old to have settings (404 on /settings).
   * `noModelList`: a daemon with settings but too old to list models or know efforts.
   * `listGone`: a daemon that knows efforts but answers 404 to the model list.
   */
  /**
   * `noTaskPages`: a daemon from before task conversations (404 on their routes, and the socket
   * does not know follow_task). `refuseTask`: a refusal code POST /tasks/:id/messages answers
   * 409 with (404 for unknown_task).
   */
  const state: {
    refuseNewSession?: string;
    noSettings?: boolean;
    noModelList?: boolean;
    listGone?: boolean;
    noTaskPages?: boolean;
    refuseTask?: string;
    /** A daemon from before speech to text: no `voice` in the settings and no voice routes. */
    noVoice?: boolean;
    /** How long the search test takes, in milliseconds. */
    searchTestMs?: number;
    /** A refusal code POST /voice/transcriptions answers with. */
    refuseVoice?: string;
    /** What the transcription says ("" for nothing heard). */
    transcript?: string;
    /** Test gate: let the composer change while the provider is still transcribing. */
    transcriptionGate?: Promise<void>;
    /** A daemon from before endpoint search: no `webSearch` on the models and no search test. */
    noWebSearch?: boolean;
    /** A daemon from before the checker model: no `models.checker`, and `which: "checker"` refused. */
    noChecker?: boolean;
    /** A daemon from before `inherited` on the background and checker models. */
    noInherited?: boolean;
    /** A daemon from before follow-ups: 404 on their routes, and no follow-up events. */
    noFollowups?: boolean;
    /** A refusal code POST /followups/:id/check answers with (404 for unknown_followup, else 409). */
    refuseCheck?: string;
    /** A daemon from the first round of follow-ups: no check numbers, no records, no back-off. */
    noTraces?: boolean;
    /** A daemon from before `checking` on follow-ups. */
    noChecking?: boolean;
    /** A check asked for now is accepted but never starts (no place under the cap on live sessions). */
    checkNeverStarts?: boolean;
    /** A daemon from before connectors: 404 on their routes and on /github. */
    noConnectors?: boolean;
    /** A connector's service names a sign-in page that is no web address, and a preset's guide is none either. */
    badLinks?: boolean;
    /** gh is installed but nobody is logged in. */
    githubLoggedOut?: boolean;
    /**
     * Another client saves these main addresses, one each time the app tests the main model's
     * connection (before the test answers), and the daemon says so with the `settings` event.
     */
    moveMainOnTest?: string[];
    /** A daemon from before skills: 404 on their routes. */
    noSkills?: boolean;
    /** A daemon from before the skills index: no `author`, `createdAt`, changes or history. */
    noSkillAuthors?: boolean;
    /** A refusal code DELETE /skills/:id answers with (outside: 400, bundled: 409, unknown_skill: 404). */
    refuseSkill?: string;
  } = {};
  /** The skills on disk, with each one's files as GET /skills/:id gives them. */
  let skills: Array<{ view: SkillView; text: string; files: SkillDetail["files"]; history?: SkillDetail["history"] }> = seedSkills();
  const skillProblems = [{ path: "/home/me/.cutiepi/pi-agent/skills/broken/SKILL.md", message: "description is required" }];
  let connectors: ConnectorView[] = seedConnectors();
  /** The sign-in waiting for the browser, by connector: its state value. */
  const signIns = new Map<string, string>();
  let signInSeq = 0;
  const REDIRECT = "http://127.0.0.1:41733/callback";
  const pushConnectors = () => {
    if (!state.noConnectors) push({ type: "connectors" });
  };
  /** A body as recorded in `calls`: every secret value replaced by "<typed>". */
  const redactConnector = (body: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...body };
    for (const key of ["headers", "env"] as const) {
      if (isObject(out[key])) out[key] = Object.fromEntries(Object.keys(out[key] as object).map((k) => [k, "<typed>"]));
    }
    if (isObject(out.oauth) && "clientSecret" in (out.oauth as object)) out.oauth = { ...(out.oauth as object), clientSecret: "<typed>" };
    return JSON.stringify(out);
  };
  /** What a check finds once it connects: a notes server's tools. */
  const NOTES_TOOLS: ConnectorTool[] = [
    { name: "search_notes", callName: "mcp__notes__search_notes", description: "Search the notes. <b>Fast</b> [docs](javascript:alert(1))", annotations: { readOnlyHint: true }, readOnly: true, outward: false, checker: true },
    { name: "delete_note", callName: "mcp__notes__delete_note", description: "Delete a note for good.", annotations: { destructiveHint: true }, readOnly: false, outward: true, checker: false },
  ];
  /** POST /connectors: the daemon's checks, the first wrong field named. */
  const addConnector = (raw: unknown): [number, unknown] => {
    if (!isObject(raw)) return [400, { error: "send a JSON object", field: "" }];
    const bad = only(raw, ["name", "title", "kind", "url", "headers", "oauth", "command", "args", "env", "enabled", "sessions", "outward"], "");
    if (bad) return [400, bad];
    const name = String(raw.name ?? "");
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name) || name.length > 32 || name === "browser") return [400, { error: "name must be lowercase letters and digits joined by hyphens", field: "name" }];
    if (connectors.some((c) => c.name === name)) return [400, { error: `a connector named ${name} exists already`, field: "name" }];
    if (raw.kind !== "remote" && raw.kind !== "local") return [400, { error: "kind must be remote or local", field: "kind" }];
    const at = new Date().toISOString();
    const base = { name, title: String(raw.title ?? name), enabled: raw.enabled !== false, sessions: { background: true, checker: false, front: false, ...(isObject(raw.sessions) ? raw.sessions : {}) }, outward: (raw.outward === "all" ? "all" : "annotations") as "all" | "annotations", state: "connecting" as const, toolCount: 0, tools: [], createdAt: at, updatedAt: at };
    let made: ConnectorView;
    if (raw.kind === "remote") {
      const url = String(raw.url ?? "");
      if (!/^https:\/\/[^\s@#]+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/[^\s#]*)?$/.test(url)) return [400, { error: "url must use https", field: "url" }];
      const headers = isObject(raw.headers) ? raw.headers : {};
      for (const [key, value] of Object.entries(headers)) if (typeof value !== "string" || value.includes("\n")) return [400, { error: "a header value is one line", field: `headers.${key}` }];
      const oauth = isObject(raw.oauth) ? raw.oauth : {};
      if (oauth.clientSecret && !oauth.clientId) return [400, { error: "a client secret needs a client id", field: "oauth.clientSecret" }];
      made = {
        ...base,
        kind: "remote",
        url,
        headers: Object.keys(headers).map((name) => ({ name, set: true as const })),
        ...(Object.keys(oauth).length > 0 ? { oauth: { ...(oauth.clientId ? { clientId: String(oauth.clientId) } : {}), clientSecretSet: !!oauth.clientSecret, ...(oauth.scope ? { scope: String(oauth.scope) } : {}) } } : {}),
        usesOAuth: !Object.keys(headers).some((h) => h.toLowerCase() === "authorization"),
        signedIn: false,
      };
    } else {
      const command = String(raw.command ?? "");
      if (!command || /\s/.test(command)) return [400, { error: "command is one program, not a shell line", field: "command" }];
      const env = isObject(raw.env) ? raw.env : {};
      for (const key of Object.keys(env)) if (!/^[A-Za-z0-9_]+$/.test(key)) return [400, { error: "a variable name has letters, digits and _", field: `env.${key}` }];
      made = { ...base, kind: "local", command, args: Array.isArray(raw.args) ? raw.args.map(String) : [], env: Object.keys(env).map((name) => ({ name, set: true as const })) };
    }
    connectors = [...connectors, made];
    // The daemon's check: a local program connects and lists its tools; a remote one with OAuth needs a sign-in.
    setTimeout(() => {
      const c = connectors.find((x) => x.name === name);
      if (!c) return;
      if (c.kind === "local") Object.assign(c, { state: "connected", tools: NOTES_TOOLS, toolCount: NOTES_TOOLS.length, checkedAt: new Date().toISOString() });
      else Object.assign(c, { state: c.usesOAuth ? "needs_sign_in" : "connected", checkedAt: new Date().toISOString() });
      pushConnectors();
    }, 60);
    return [201, { connector: made }];
  };
  const github = (): GithubStatus =>
    state.githubLoggedOut
      ? { installed: true, version: "2.91.0", loggedIn: false, accounts: [], howToLogIn: "On the daemon's machine, run `gh auth login` as the user the daemon runs as, then check with `gh auth status`." }
      : { installed: true, version: "2.91.0", loggedIn: true, accounts: [{ host: "github.com", login: "octocat", active: true }, { host: "github.example.com", login: "me-at-work", active: false }], howToLogIn: "On the daemon's machine, run `gh auth login` as the user the daemon runs as, then check with `gh auth status`." };
  const skillView = (view: SkillView): SkillView => {
    if (!state.noSkillAuthors) return view;
    const { author: _a, createdAt: _c, createdByTask: _t, changedAt: _ca, changedBy: _cb, changedByTask: _ct, versions: _v, ...rest } = view;
    return rest;
  };
  let followups: FollowupView[] = seedFollowups();
  const traces = seedTraces();
  /** The list as a daemon without check records gives it. */
  const shownFollowups = () => {
    const list = state.noTraces
      ? followups.map(({ checksMade: _c, backoffMinutes: _b, ...item }) => ({ ...item, history: item.history.map(({ n: _n, hasTrace: _h, notification: _notification, ...check }) => check) }))
      : followups;
    return state.noChecking ? list.map(({ checking: _c, ...item }) => item) : list;
  };
  /** The item a check asked for now is running on, until `finishCheck`. */
  let checkingFollowup: string | null = null;
  const pushFollowups = () => {
    if (!state.noFollowups) push({ type: "followups_changed", followups: shownFollowups() });
  };
  const CHECK_REASONS: Record<string, string> = {
    unknown_followup: "There is no such follow-up.",
    not_active: "The follow-up has ended, so it is not checked any more.",
    checking: "A check is running right now. Try again when it has finished.",
    no_model: "No model is configured, so nothing can be checked.",
  };
  /** What POST /settings/models/list answers for an endpoint; `failing` endpoints answer an error. */
  const endpointModels: ListedModel[] = [
    { id: "example-large", efforts: ["low", "medium", "high"], contextWindow: 200000, maxTokens: 32000 },
    { id: "example-small", efforts: [], contextWindow: 64000, maxTokens: 4096 },
    { id: "example-reasoner", name: "Example Reasoner", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], contextWindow: 1000000, maxTokens: 128000 },
    { id: "example-vision", efforts: ["none", "low", "high"] },
    ...Array.from({ length: 40 }, (_, i) => ({ id: `example-extra-${String(i + 1).padStart(2, "0")}` })),
  ];
  const fallbackEfforts = ["minimal", "low", "medium", "high", "xhigh", "max"];
  /**
   * The background and checker models' own fields; a field left out follows the model before it
   * (the checker follows the background model in effect, which follows the main model). null: the
   * slot follows as a whole, as `background: null` and `checker: null` say.
   */
  type OwnModel = { baseUrl?: string; id?: string; contextWindow?: number; maxTokens?: number; effort?: string; efforts?: string[] | null; webSearch?: "endpoint" | "off" };
  const slots: Record<"background" | "checker", OwnModel | null> = { background: null, checker: null };
  const isEffort = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(v);
  // The daemon's settings, as docs/api.md describes them. The keys are kept here only, as the
  // daemon keeps them: GET says whether one is set. Made-up values, never a real key.
  const secrets: { main: string | null; background: string | null; checker: string | null; telegram: string | null; voice: string | null } = {
    main: "fake-main-key",
    background: null,
    checker: null,
    telegram: "123456:fake-telegram-token-for-tests",
    voice: "fake-voice-key",
  };
  const settings: SettingsView = {
    models: {
      main: { baseUrl: "https://llm.example.test/v1", id: "example-large", apiKeySet: true, contextWindow: 128000, maxTokens: 8192, effort: null, efforts: null, webSearch: "off" },
      background: null,
      ready: true,
      fallbackEfforts: [...fallbackEfforts],
    },
    search: { model: "local/multilingual-e5-small", available: ["local/all-minilm-l6-v2", "local/multilingual-e5-small"] },
    telegram: {
      tokenSet: true,
      chatId: null,
      state: "running",
      bot: "example_cutiepi_bot",
      waiting: [
        { chatId: 4242, name: "Ada", at: iso(0, 9, 30) },
        { chatId: 777, name: "Grace", at: iso(0, 8, 15) },
      ],
    },
    quietHours: "23:00-08:00",
    quietHoursTimezone: null,
    voice: {
      style: "qwen",
      baseUrl: "https://ws-example.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
      id: "qwen3-asr-flash",
      apiKeySet: true,
      language: null,
      ready: true,
      maxBytes: 10 * 1024 * 1024,
      maxSeconds: 300,
      accepts: ["audio/webm", "audio/ogg", "audio/opus", "audio/wav", "audio/mpeg", "audio/aac", "audio/flac"],
    },
  };
  /** Ready: an address, a model and, for qwen, a key (src/voice-settings.ts). */
  const refreshVoice = () => {
    const voice = settings.voice;
    if (!voice) return;
    voice.apiKeySet = secrets.voice !== null;
    voice.ready = !!(voice.baseUrl && voice.id && (voice.style === "openai" || secrets.voice));
    voice.maxSeconds = voice.style === "qwen" ? (voice.maxSeconds ?? 300) : null;
  };
  const VOICE_STATUS: Record<string, number> = {
    not_configured: 409,
    too_large: 413,
    unsupported_format: 415,
    empty: 422,
    provider_refused: 502,
    provider_unreachable: 504,
  };
  /** The voice fields of a change or a test, checked as the daemon checks them. */
  const checkVoice = (raw: unknown, path: string): Refusal | null => {
    if (!isObject(raw)) return { error: `${path} must be an object`, field: path };
    const at = (f: string) => (path ? `${path}.${f}` : f);
    const bad = only(raw, ["style", "baseUrl", "id", "apiKey", "language"], path);
    if (bad) return bad;
    if ("style" in raw && raw.style !== "qwen" && raw.style !== "openai") return { error: `${at("style")} must be "qwen" or "openai"`, field: at("style") };
    if ("baseUrl" in raw && raw.baseUrl !== null && (typeof raw.baseUrl !== "string" || !/^https?:\/\/[^\s@/]+(\/\S*)?$/.test(raw.baseUrl)))
      return { error: `${at("baseUrl")} must be an http or https address`, field: at("baseUrl") };
    if ("language" in raw && raw.language !== null && (typeof raw.language !== "string" || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(raw.language)))
      return { error: `${at("language")} must be a language code such as zh or en, or null`, field: at("language") };
    if ("apiKey" in raw && raw.apiKey !== null && (typeof raw.apiKey !== "string" || /\s/.test(raw.apiKey) || !raw.apiKey)) return { error: `${at("apiKey")} must be a non-empty text without spaces`, field: at("apiKey") };
    return null;
  };
  const refreshReady = () => {
    const main = settings.models.main;
    settings.models.ready = !!(main.baseUrl && main.id && secrets.main);
    main.apiKeySet = secrets.main !== null;
  };
  let nextId = history.length + 1;

  const push = (event: unknown) => socket?.onMessage(JSON.stringify(event));
  /** A task as the list and the events show it: a parent lists its subtasks and their tokens with its own. */
  const view = (t: TaskDetail) => {
    const { summary: _s, questions: _q, ...rest } = t;
    const subs = tasks.filter((x) => x.parent === t.id);
    if (subs.length === 0) return rest;
    return {
      ...rest,
      subtasks: subs.map((x) => ({ id: x.id, status: x.status, brief: x.brief, waiting: x.waiting, ...(x.stoppedByParent ? { stoppedByParent: true } : {}) })),
      tokensWithSubtasks: t.tokens + subs.reduce((sum, x) => sum + x.tokens, 0),
    };
  };
  /** Adds or replaces an entry by its n, and tells the followers. */
  const putEntry = (taskId: string, entry: TaskEntry) => {
    const list = (taskEntries[taskId] ??= []);
    const i = list.findIndex((e) => e.n === entry.n);
    if (i >= 0) list[i] = entry;
    else list.push(entry);
    list.sort((a, b) => a.n - b.n);
    if (followed.has(taskId)) push({ type: "task_entry", taskId, entry });
  };
  const nextN = (taskId: string) => (taskEntries[taskId]?.at(-1)?.n ?? 0) + 1;
  const touch = (t: TaskDetail) => {
    t.updatedAt = new Date().toISOString();
    push({ type: "task", task: view(t) });
    // When a subtask changes, its parent's view follows at once (docs/api.md).
    const parent = t.parent ? tasks.find((x) => x.id === t.parent) : undefined;
    if (parent) push({ type: "task", task: view(parent) });
  };
  const TALK_REASONS: Record<string, string> = {
    unknown_task: "There is no such task.",
    task_not_live: "The task is marked as running, but its session is not running in this daemon.",
    task_busy: "The task's session is just finishing. Try again in a moment.",
    shutting_down: "The assistant is shutting down.",
    no_model: "No model is configured, so the task cannot be continued.",
    live_sessions_full: "As many background sessions are running as the limit allows.",
    transcript_missing: "The task's session file is gone, so the task cannot be continued.",
    reopen_failed: "The task's session could not be started again.",
  };
  /** POST /tasks/:id/messages: answers a waiting task, steers a running one, reopens a finished one. */
  const talk = (taskId: string, body: unknown, expectedQuestionId?: string | null): [number, unknown] => {
    const text = typeof (body as { text?: unknown })?.text === "string" ? ((body as { text: string }).text as string) : "";
    if (!text.trim()) return [400, { error: 'send {"text": "..."}' }];
    const t = tasks.find((x) => x.id === taskId);
    if (!t || state.refuseTask === "unknown_task") {
      return [404, { error: "there is no such task", delivered: false, code: "unknown_task", reason: TALK_REASONS.unknown_task }];
    }
    if (state.refuseTask) return [409, { delivered: false, code: state.refuseTask, reason: TALK_REASONS[state.refuseTask] ?? `The daemon refused it (${state.refuseTask}).` }];
    const parent = t.parent ? tasks.find((x) => x.id === t.parent) : undefined;
    if (t.status !== "running" && parent && parent.status !== "running") {
      return [409, { delivered: false, code: "parent_not_running", reason: "The task's parent task has finished, so it cannot be reopened on its own. Write to the parent task instead." }];
    }
    const q = t.status === "running" && t.waiting ? t.questions.find((x) => x.answer === undefined) : undefined;
    if (expectedQuestionId !== undefined && (q?.id ?? null) !== expectedQuestionId) {
      return [409, { delivered: false, code: "question_changed", reason: "That question is no longer waiting for your answer." }];
    }
    const at = new Date().toISOString();
    if (t.status === "running" && t.waiting) {
      if (q) {
        q.answer = text;
        q.answeredAt = at;
        q.answeredBy = "person";
      }
      t.waiting = false;
      setTimeout(() => {
        putEntry(taskId, { n: nextN(taskId), at, kind: "answer", questionId: q?.id ?? "q", text, answeredBy: "person" });
        touch(t);
      }, 20);
      return [202, { delivered: true, outcome: "answered", questionId: q?.id ?? "q" }];
    }
    if (t.status === "running") {
      setTimeout(() => putEntry(taskId, { n: nextN(taskId), at, kind: "person", text }), 20);
      return [202, { delivered: true, outcome: "steered" }];
    }
    t.status = "running";
    t.reopened = (t.reopened ?? 0) + 1;
    delete t.finishedAt;
    setTimeout(() => {
      putEntry(taskId, { n: nextN(taskId), at, kind: "reopened" });
      putEntry(taskId, { n: nextN(taskId), at, kind: "person", text });
      touch(t);
    }, 20);
    return [202, { delivered: true, outcome: "reopened" }];
  };

  const redact = (body: string) => body.replace(/"(apiKey|token)":"[^"]*"/g, '"$1":"<typed>"');
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  type Refusal = { error: string; field: string };
  const only = (o: Record<string, unknown>, keys: string[], path: string): Refusal | null => {
    for (const key of Object.keys(o)) if (!keys.includes(key)) return { error: `${path ? `${path}.` : ""}${key} is not a setting`, field: `${path ? `${path}.` : ""}${key}` };
    return null;
  };
  /** The daemon's checks of one model's fields (src/settings.ts), on a copy. */
  const checkModel = (raw: unknown, path: string): Refusal | null => {
    if (!isObject(raw)) return { error: `${path} must be an object`, field: path };
    const keys = state.noModelList ? ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens"] : ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens", "effort", "efforts"];
    const bad = only(raw, state.noWebSearch ? keys : [...keys, "webSearch"], path);
    if (bad) return bad;
    const at = (f: string) => (path ? `${path}.${f}` : f);
    if ("baseUrl" in raw && raw.baseUrl !== null) {
      const v = raw.baseUrl;
      if (typeof v !== "string" || !/^https?:\/\/[^\s@/]+(\/\S*)?$/.test(v)) return { error: `${at("baseUrl")} must be an http or https address`, field: at("baseUrl") };
    }
    if ("id" in raw && raw.id !== null && (typeof raw.id !== "string" || /\s/.test(raw.id) || !raw.id)) return { error: `${at("id")} must be a model name without spaces, or null`, field: at("id") };
    if ("apiKey" in raw && raw.apiKey !== null && (typeof raw.apiKey !== "string" || /\s/.test(raw.apiKey) || !raw.apiKey)) return { error: `${at("apiKey")} must be a non-empty text without spaces`, field: at("apiKey") };
    if ("contextWindow" in raw && (typeof raw.contextWindow !== "number" || raw.contextWindow < 1024)) return { error: `${at("contextWindow")} must be a whole number of at least 1024`, field: at("contextWindow") };
    if ("maxTokens" in raw && (typeof raw.maxTokens !== "number" || raw.maxTokens < 16)) return { error: `${at("maxTokens")} must be a whole number of at least 16`, field: at("maxTokens") };
    if ("effort" in raw && raw.effort !== null && !isEffort(raw.effort)) return { error: `${at("effort")} must be one word, or null`, field: at("effort") };
    if ("efforts" in raw && raw.efforts !== null && !(Array.isArray(raw.efforts) && raw.efforts.every(isEffort))) return { error: `${at("efforts")} must be a list of efforts, or null`, field: at("efforts") };
    if ("webSearch" in raw && raw.webSearch !== null && raw.webSearch !== "endpoint" && raw.webSearch !== "off") return { error: `${at("webSearch")} must be "endpoint", "off" or null`, field: at("webSearch") };
    return null;
  };
  /** A model as the daemon shows it: its own fields, the rest from `parent`, and which came from there. */
  const effective = (own: OwnModel, parent: ModelView, keySet: boolean): ModelView => {
    const inherited: string[] = [];
    const take = <K extends "baseUrl" | "contextWindow" | "maxTokens">(field: K): ModelView[K] => {
      if (own[field] !== undefined) return own[field] as ModelView[K];
      inherited.push(field);
      return parent[field];
    };
    const baseUrl = take("baseUrl");
    if (!keySet) inherited.push("apiKey");
    const contextWindow = take("contextWindow");
    const maxTokens = take("maxTokens");
    const efforts = own.efforts ?? null;
    let effort: string | null;
    if (own.effort !== undefined) effort = own.effort;
    else if (efforts && efforts.length === 0) effort = null;
    else {
      inherited.push("effort");
      const followed = parent.effort ?? null;
      effort = followed && (efforts === null || efforts.includes(followed)) ? followed : null;
    }
    let webSearch = own.webSearch;
    if (webSearch === undefined) {
      inherited.push("webSearch");
      webSearch = parent.webSearch ?? "off";
    }
    return { baseUrl, id: own.id ?? null, apiKeySet: keySet || parent.apiKeySet, contextWindow, maxTokens, effort, efforts, webSearch, inherited };
  };
  /** A slot as GET shows it: null when it follows as a whole. */
  const slotView = (which: "background" | "checker"): ModelView | null => {
    const own = slots[which];
    if (!own) return null;
    return effective(own, which === "background" ? settings.models.main : inEffect("background"), secrets[which] !== null);
  };
  /** The model a slot runs on: its own view, or the one it follows. */
  const inEffect = (which: "main" | "background" | "checker"): ModelView =>
    which === "main" ? settings.models.main : (slotView(which) ?? inEffect(which === "checker" ? "background" : "main"));
  const slotNames = () => (state.noChecker ? ["main", "background"] : ["main", "background", "checker"]);
  /** Applies a valid change to a background or checker slot: null in a field follows again. */
  const applySlot = (which: "background" | "checker", raw: Record<string, unknown>) => {
    const own: OwnModel = { ...(slots[which] ?? {}) };
    for (const field of ["baseUrl", "contextWindow", "maxTokens", "effort", "webSearch"] as const) {
      if (!(field in raw)) continue;
      if (raw[field] === null) delete own[field];
      else (own as Record<string, unknown>)[field] = raw[field];
    }
    if ("id" in raw) own.id = raw.id as string;
    if ("efforts" in raw) own.efforts = raw.efforts as string[] | null;
    else if ("id" in raw) own.efforts = null;
    if ("apiKey" in raw) secrets[which] = raw.apiKey as string | null;
    if (own.efforts?.length === 0) delete own.effort;
    slots[which] = own;
  };
  const applyModel = (target: ModelView, raw: Record<string, unknown>, which: "main") => {
    if ("baseUrl" in raw) target.baseUrl = raw.baseUrl as string | null;
    if ("id" in raw) target.id = raw.id as string | null;
    if ("apiKey" in raw) secrets[which] = raw.apiKey as string | null;
    if ("contextWindow" in raw) target.contextWindow = raw.contextWindow as number;
    if ("maxTokens" in raw) target.maxTokens = raw.maxTokens as number;
    if ("effort" in raw) target.effort = raw.effort as string | null;
    if ("efforts" in raw) target.efforts = raw.efforts as string[] | null;
    else if ("id" in raw) target.efforts = null;
    if ("webSearch" in raw) target.webSearch = (raw.webSearch as "endpoint" | "off" | null) ?? "off";
    // A model without thinking levels is never given an effort.
    if (target.efforts?.length === 0) target.effort = null;
  };
  /** PATCH /settings: all or nothing, the first wrong field named. */
  const patchSettings = (body: unknown): Refusal | null => {
    if (!isObject(body)) return { error: "send a JSON object with the settings to change", field: "" };
    const bad = only(body, ["models", "search", "telegram", "quietHours", ...(settings.quietHoursTimezone === undefined ? [] : ["quietHoursTimezone"]), ...(state.noVoice ? [] : ["voice"])], "");
    if (bad) return bad;
    const models = body.models;
    if (models !== undefined) {
      if (!isObject(models)) return { error: "models must be an object", field: "models" };
      const m = only(models, slotNames(), "models") ?? ("main" in models ? checkModel(models.main, "models.main") : null);
      if (m) return m;
      for (const which of ["background", "checker"] as const) {
        if (!(which in models) || models[which] === null) continue;
        const b = checkModel(models[which], `models.${which}`);
        if (b) return b;
        const id = (models[which] as Record<string, unknown>).id ?? slots[which]?.id;
        if (!id) return { error: `models.${which}.id must name the model it runs on`, field: `models.${which}.id` };
      }
    }
    const telegram = body.telegram;
    if (telegram !== undefined) {
      if (!isObject(telegram)) return { error: "telegram must be an object", field: "telegram" };
      const t = only(telegram, ["token", "chatId"], "telegram");
      if (t) return t;
      if ("token" in telegram && telegram.token !== null && (typeof telegram.token !== "string" || !/^\d+:[\w-]{20,}$/.test(telegram.token.trim()))) {
        return { error: "telegram.token must be a bot token as BotFather gives it (digits, a colon, then letters), or null", field: "telegram.token" };
      }
      if ("chatId" in telegram && telegram.chatId !== null && typeof telegram.chatId !== "number") return { error: "telegram.chatId must be a chat id", field: "telegram.chatId" };
    }
    if ("quietHours" in body) {
      const q = body.quietHours;
      if (typeof q !== "string" || (q !== "off" && !/^([01]?\d|2[0-3]):[0-5]\d-([01]?\d|2[0-3]):[0-5]\d$/.test(q))) {
        return { error: `Quiet hours must look like 23:00-08:00 or be "off", got "${String(q)}".`, field: "quietHours" };
      }
    }
    if ("quietHoursTimezone" in body && body.quietHoursTimezone !== null &&
      !["Pacific/Auckland", "UTC", "America/New_York"].includes(String(body.quietHoursTimezone).trim())) {
      return { error: "The timezone must be a named IANA zone.", field: "quietHoursTimezone" };
    }
    if (isObject(body.search)) {
      if (!settings.search.available.includes(String(body.search.model))) return { error: "search.model must be one of zg's local embedding models", field: "search.model" };
    }
    // Every part is valid: apply.
    if (isObject(models)) {
      if (isObject(models.main)) applyModel(settings.models.main, models.main, "main");
      for (const which of ["background", "checker"] as const) {
        if (models[which] === null) {
          slots[which] = null;
          secrets[which] = null;
        } else if (isObject(models[which])) applySlot(which, models[which] as Record<string, unknown>);
      }
      refreshReady();
    }
    if (isObject(telegram)) {
      if ("token" in telegram) {
        secrets.telegram = telegram.token as string | null;
        settings.telegram.tokenSet = secrets.telegram !== null;
        settings.telegram.state = secrets.telegram ? "running" : "off";
        if (!secrets.telegram) delete settings.telegram.bot;
      }
      if ("chatId" in telegram) {
        settings.telegram.chatId = telegram.chatId as number | null;
        // Once a chat is bound the bot keeps no waiting list.
        if (settings.telegram.chatId !== null) settings.telegram.waiting = [];
      }
    }
    if ("voice" in body) {
      const v = checkVoice(body.voice, "voice");
      if (v) return v;
      const raw = body.voice as Record<string, unknown>;
      const voice = settings.voice;
      if (voice) {
        if ("style" in raw) voice.style = raw.style as "qwen" | "openai";
        if ("baseUrl" in raw) voice.baseUrl = raw.baseUrl as string | null;
        if ("id" in raw) voice.id = raw.id as string | null;
        if ("language" in raw) voice.language = raw.language as string | null;
        if ("apiKey" in raw) secrets.voice = raw.apiKey as string | null;
        refreshVoice();
      }
    }
    if (typeof body.quietHours === "string") settings.quietHours = body.quietHours;
    if ("quietHoursTimezone" in body) settings.quietHoursTimezone = body.quietHoursTimezone === null ? null : String(body.quietHoursTimezone).trim();
    if (isObject(body.search)) settings.search.model = String(body.search.model);
    return null;
  };
  /**
   * The saved key goes only to the saved address's origin (scheme, host and port): a test or a
   * list that names an address on another origin has to carry a key of its own, or it is refused
   * under `apiKey`, as the daemon refuses it.
   */
  const foreignAddress = (savedAddress: string | null | undefined, fields: Record<string, unknown>): { error: string; field: string } | undefined => {
    if (typeof fields.baseUrl !== "string" || typeof fields.apiKey === "string") return undefined;
    const origin = (address: string | null | undefined) => {
      try {
        return address ? new URL(address).origin : "";
      } catch {
        return "";
      }
    };
    if (origin(fields.baseUrl) === origin(savedAddress)) return undefined;
    return { error: "apiKey is required when baseUrl is on another origin than the saved one: the saved key is only sent to its own address", field: "apiKey" };
  };
  /** POST /settings/models/test: a model named "broken-model" does not answer; any other does. */
  const testModel = (body: unknown): [number, unknown] => {
    if (!isObject(body)) return [400, { error: "send a JSON object", field: "" }];
    if (typeof body.which !== "string" || !slotNames().includes(body.which)) return [400, { error: `which must be one of ${slotNames().join(", ")}`, field: "which" }];
    const { which: _w, ...fields } = body;
    const bad = checkModel(fields, "");
    if (bad) return [400, { error: bad.error.replace(/^\./, ""), field: bad.field.replace(/^\./, "") }];
    const saved = inEffect(body.which as "main" | "background" | "checker");
    const foreign = foreignAddress(saved.baseUrl, fields);
    if (foreign) return [400, foreign];
    const id = (fields.id as string | undefined) ?? saved.id;
    if (id === "broken-model") return [200, { ok: false, error: "the endpoint refused the API key (HTTP 401)" }];
    return [200, { ok: true, ms: 840 }];
  };
  /** POST /settings/models/list: an endpoint whose address has "down" in it cannot be reached; any other lists `endpointModels`. */
  const listModels = (body: unknown): [number, unknown] => {
    if (!isObject(body)) return [400, { error: "send a JSON object", field: "" }];
    if (typeof body.which !== "string" || !slotNames().includes(body.which)) return [400, { error: `which must be one of ${slotNames().join(", ")}`, field: "which" }];
    const { which: _w, ...fields } = body;
    const bad = only(fields, ["baseUrl", "apiKey"], "") ?? checkModel(fields, "");
    if (bad) return [400, { error: bad.error.replace(/^\./, ""), field: bad.field.replace(/^\./, "") }];
    const saved = inEffect(body.which as "main" | "background" | "checker");
    const foreign = foreignAddress(saved.baseUrl, fields);
    if (foreign) return [400, foreign];
    const baseUrl = (fields.baseUrl as string | undefined) ?? saved.baseUrl;
    if (baseUrl?.includes("down")) return [200, { ok: false, error: "could not reach the endpoint: Unable to connect" }];
    return [200, { ok: true, models: endpointModels }];
  };

  /**
   * The view as GET and PATCH give it: the background model's web search is the one in effect (its
   * own, or the main model's); a daemon from before endpoint search has none.
   */
  const present = (view: SettingsView): SettingsView => {
    const strip = (model: ModelView | null): ModelView | null => {
      if (!model) return null;
      const out: ModelView = { ...model };
      if (state.noWebSearch) delete out.webSearch;
      if (state.noInherited) delete out.inherited;
      else if (state.noWebSearch && out.inherited) out.inherited = out.inherited.filter((field) => field !== "webSearch");
      return out;
    };
    const { checker: _c, ...models } = view.models;
    return {
      ...view,
      models: {
        ...models,
        main: strip(view.models.main) as ModelView,
        background: strip(slotView("background")),
        ...(state.noChecker ? {} : { checker: strip(slotView("checker")) }),
      },
    };
  };

  /** POST /settings/models/search-test: by the model's name, a search, none, or no count; an endpoint with "down" in it fails. */
  const searchTest = async (body: unknown): Promise<[number, unknown]> => {
    if (!isObject(body)) return [400, { error: "send a JSON object", field: "" }];
    if (typeof body.which !== "string" || !slotNames().includes(body.which)) return [400, { error: `which must be one of ${slotNames().join(", ")}`, field: "which" }];
    const { which: _w, ...fields } = body;
    const bad = only(fields, ["baseUrl", "id", "apiKey"], "") ?? checkModel(fields, "");
    if (bad) return [400, { error: bad.error.replace(/^\./, ""), field: bad.field.replace(/^\./, "") }];
    const saved = inEffect(body.which as "main" | "background" | "checker");
    const foreign = foreignAddress(saved.baseUrl, fields);
    if (foreign) return [400, foreign];
    const id = (fields.id as string | undefined) ?? saved.id;
    const baseUrl = (fields.baseUrl as string | undefined) ?? saved.baseUrl;
    // The real test takes 15 to 30 seconds; this one long enough to see it wait.
    await new Promise((done) => setTimeout(done, state.searchTestMs ?? 400));
    if (baseUrl?.includes("down")) return [200, { ok: false, error: "the endpoint answered with an error (HTTP 400): Unrecognized request argument supplied: web_search_options" }];
    if (id === "searching-model") return [200, { ok: true, searched: true, searches: 1, answer: "13 December 2026: three headlines", tokens: { input: 7012, output: 160, total: 7172 }, ms: 6400 }];
    if (id === "empty-model") return [200, { ok: true, searched: null, searches: null, answer: "", tokens: { input: 10, output: 5, total: 15 }, ms: 1500 }];
    if (id === "unsure-model") return [200, { ok: true, searched: null, searches: null, answer: '<b>Today</b> [the news](javascript:alert(1)) **bold**\nsecond line', tokens: null, ms: 2100 }];
    return [200, { ok: true, searched: false, searches: 0, answer: "I cannot browse.", tokens: { input: 40, output: 12, total: 52 }, ms: 900 }];
  };

  /** The view as a daemon from before efforts shows it. */
  const withoutEfforts = (view: SettingsView): SettingsView => {
    const strip = (model: ModelView): ModelView => {
      const { effort: _e, efforts: _l, ...rest } = model;
      return rest;
    };
    const { efforts: _e, fallbackEfforts: _f, ...models } = view.models;
    return {
      ...view,
      models: {
        ...models,
        main: strip(models.main),
        background: models.background ? strip(models.background) : null,
        ...(models.checker !== undefined ? { checker: models.checker ? strip(models.checker) : null } : {}),
      },
    };
  };

  const fetchImpl: HttpFetch = async (url, request) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    calls.push(`${request.method} ${path}`);
    /** A JSON body as text; a recording's bytes are not text. */
    const bodyText = typeof request.body === "string" ? request.body : undefined;
    const json = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });
    if (request.headers.authorization !== "Bearer secret") return json(401, { error: "bad token" });
    if (path === "/status") return json(200, { api: 1, version: "0.4.2", lastMessageId: history.length, browser: { enabled: true, liveView: true, control: browser.control } });
    if (path === "/messages" && request.method === "GET") {
      const after = Number(u.searchParams.get("after") ?? "0");
      const before = Number(u.searchParams.get("before") ?? "0");
      const list = history.filter((m) => m.id > after && (!before || m.id < before));
      return json(200, { messages: list, hasMore: false });
    }
    if (path === "/tasks") return json(200, { tasks: tasks.map(view) });
    const answerTo = path.match(/^\/tasks\/(\w+)\/questions\/(\w+)\/answer$/);
    if (answerTo && request.method === "POST") {
      calls[calls.length - 1] = "POST " + path + " " + (bodyText ?? "");
      if (state.noTaskPages || state.refuseTask === "old-answer-api") return json(404, { error: "not found" });
      return json(...talk(answerTo[1]!, bodyText ? JSON.parse(bodyText) : undefined, answerTo[2]!));
    }
    const continueTo = path.match(/^\/tasks\/(\w+)\/continue$/);
    if (continueTo && request.method === "POST") {
      calls[calls.length - 1] = "POST " + path + " " + (bodyText ?? "");
      if (state.noTaskPages || state.refuseTask === "old-answer-api") return json(404, { error: "not found" });
      return json(...talk(continueTo[1]!, bodyText ? JSON.parse(bodyText) : undefined, null));
    }
    const talkTo = path.match(/^\/tasks\/(\w+)\/messages$/);
    if (talkTo) {
      const taskId = talkTo[1] as string;
      if (state.noTaskPages) return json(404, { error: "not found" });
      if (request.method === "POST") {
        calls[calls.length - 1] = `POST ${path} ${bodyText ?? ""}`;
        return json(...talk(taskId, bodyText ? JSON.parse(bodyText) : undefined));
      }
      const t = tasks.find((x) => x.id === taskId);
      if (!t) return json(404, { error: "there is no such task" });
      const all = taskEntries[taskId] ?? [];
      const limit = Number(u.searchParams.get("limit") ?? "50");
      const before = u.searchParams.get("before");
      const after = u.searchParams.get("after");
      let entries: TaskEntry[];
      let hasMore: boolean;
      if (after !== null) {
        const rest = all.filter((e) => e.n > Number(after));
        entries = rest.slice(0, limit);
        hasMore = rest.length > limit;
      } else {
        const upTo = before !== null ? all.filter((e) => e.n < Number(before)) : all;
        entries = upTo.slice(-limit);
        hasMore = upTo.length > limit;
      }
      return json(200, { task: view(t), live: t.status === "running", entries, hasMore });
    }
    const task = path.match(/^\/tasks\/(\w+)(\/cancel)?$/);
    if (task) {
      const t = tasks.find((x) => x.id === task[1]);
      if (!t) return json(404, { error: "no such task" });
      if (task[2]) {
        const at = new Date().toISOString();
        t.status = "failed";
        t.waiting = false;
        t.failure = "cancelled by the user";
        t.finishedAt = at;
        // No subtask outlives its parent.
        const stopped = tasks.filter((x) => x.parent === t.id && x.status === "running");
        for (const sub of stopped) Object.assign(sub, { status: "failed", waiting: false, failure: `stopped with its parent task ${t.id}, which failed: cancelled by the user`, finishedAt: at });
        // A subtask cancelled alone: its parent gets the failed result like any other.
        if (t.parent) putEntry(t.parent, { n: nextN(t.parent), at, kind: "subtask_result", taskId: t.id, status: "failed", text: "The task failed: cancelled by the user." });
        setTimeout(() => {
          for (const sub of stopped) push({ type: "task", task: view(sub) });
          touch(t);
        }, 0);
        return json(200, { cancelled: true });
      }
      if (heldTaskDetail?.id === t.id) {
        const hold = heldTaskDetail;
        heldTaskDetail = undefined;
        const snapshot = JSON.stringify({ task: { ...t, ...view(t) } });
        calls.push("Held task details " + t.id);
        await hold.until;
        calls.push("Released task details " + t.id);
        return { status: 200, text: async () => snapshot };
      }
      return json(200, { task: { ...t, ...view(t) } });
    }
    if (path === "/triggers") return json(200, { triggers });
    const trig = path.match(/^\/triggers\/([\w-]+)(\/fire)?$/);
    if (trig) {
      if (request.method === "DELETE") {
        triggers = triggers.filter((t) => t.name !== trig[1]);
        return json(200, { removed: true });
      }
      return json(200, { outcome: "started" });
    }
    if (path === "/followups" || path.startsWith("/followups/")) {
      if (state.noFollowups) return json(404, { error: `no route ${path}` });
      if (path === "/followups") return json(200, { followups: shownFollowups() });
      const record = path.match(/^\/followups\/(\w+)\/checks\/(\d+)$/);
      if (record) {
        const item = followups.find((f) => f.id === record[1]);
        const check = item?.history.find((c) => c.n === Number(record[2]));
        const trace = traces[`${record[1]}:${record[2]}`];
        if (state.noTraces || !check || !check.hasTrace || !trace) return json(404, { error: "that check's record is not kept" });
        return json(200, { check: { ...check, trace } });
      }
      const m = path.match(/^\/followups\/(\w+)(\/check|\/end|\/snooze)?$/);
      const item = m ? followups.find((f) => f.id === m[1]) : undefined;
      if (m?.[2] === "/snooze" && request.method === "POST") {
        if (!item) return json(404, { code: "unknown_followup" });
        if (item.status !== "active") return json(409, { code: "not_active" });
        if (item.checking) return json(409, { code: "checking" });
        const until = fromNow(60);
        item.snoozedUntil = until;
        if (item.nextDueAt < until) item.nextDueAt = until;
        item.updatedAt = fromNow(0);
        setTimeout(pushFollowups, 0);
        return json(200, { followup: item });
      }
      if (m?.[2] === "/check") {
        const code = state.refuseCheck ?? (!item ? "unknown_followup" : item.status !== "active" ? "not_active" : checkingFollowup || followups.some((f) => f.checking) ? "checking" : undefined);
        if (code) {
          const refusal = { started: false, code, reason: CHECK_REASONS[code] ?? `The daemon refused it (${code}).` };
          return code === "unknown_followup" ? json(404, { error: "there is no such follow-up", ...refusal }) : json(409, refusal);
        }
        if (state.checkNeverStarts) return json(202, { started: true });
        checkingFollowup = item?.id ?? null;
        // The check session starts: the daemon says so to every client.
        if (item) {
          item.checking = true;
          setTimeout(pushFollowups, 0);
        }
        return json(202, { started: true });
      }
      if (!item) return json(404, { error: "there is no such follow-up" });
      if (m?.[2] === "/end") {
        if (item.status !== "active") return json(409, { error: "the follow-up has already ended", code: "not_active", followup: item });
        const at = new Date().toISOString();
        Object.assign(item, { status: "cancelled", endedAt: at, endReason: "ended by the person", updatedAt: at });
        setTimeout(pushFollowups, 0);
        return json(200, { followup: item });
      }
      if (request.method === "DELETE") {
        followups = followups.filter((f) => f.id !== item.id);
        setTimeout(pushFollowups, 0);
        return json(200, { removed: true });
      }
      return json(200, { followup: item });
    }
    if (path === "/github") {
      if (state.noConnectors) return json(404, { error: `no route ${path}` });
      return json(200, github());
    }
    if (path === "/connectors" || path.startsWith("/connectors/")) {
      if (state.noConnectors) return json(404, { error: `no route ${path}` });
      const body: unknown = bodyText ? JSON.parse(bodyText) : undefined;
      if (request.method !== "GET") calls[calls.length - 1] = `${request.method} ${path}${isObject(body) ? ` ${redactConnector(body)}` : ""}`;
      if (path === "/connectors") {
        if (request.method === "POST") {
          const [status, answer] = addConnector(body);
          if (status === 201) setTimeout(pushConnectors, 0);
          return json(status, answer);
        }
        return json(200, { connectors, presets: state.badLinks ? CONNECTOR_PRESETS.map((preset) => ({ ...preset, docs: "javascript:alert(1)" })) : CONNECTOR_PRESETS });
      }
      const m = path.match(/^\/connectors\/([a-z0-9-]+)(\/reconnect|\/sign-in|\/sign-in\/complete|\/sign-out)?$/);
      const c = m ? connectors.find((x) => x.name === m[1]) : undefined;
      if (!c) return json(404, { error: "there is no such connector", code: "unknown_connector" });
      const action = m?.[2];
      if (!action) {
        if (request.method === "DELETE") {
          connectors = connectors.filter((x) => x !== c);
          setTimeout(pushConnectors, 0);
          return json(200, { removed: true });
        }
        if (request.method === "PATCH" && isObject(body)) {
          if ("name" in body || "kind" in body) return json(400, { error: "name and kind cannot change", field: "name" in body ? "name" : "kind" });
          if (typeof body.enabled === "boolean") Object.assign(c, { enabled: body.enabled, state: body.enabled ? "connected" : "off" });
          if (isObject(body.sessions)) c.sessions = { ...c.sessions, ...(body.sessions as object) };
          if (body.outward === "all" || body.outward === "annotations") c.outward = body.outward;
          // A tool waits for the person's words when it is not read-only, or when every action asks.
          c.tools = c.tools.map((t) => ({ ...t, outward: c.outward === "all" || !t.readOnly, checker: c.sessions.checker && c.outward === "annotations" && t.readOnly }));
          c.updatedAt = new Date().toISOString();
          setTimeout(pushConnectors, 0);
          return json(200, { connector: c });
        }
        return json(200, { connector: c });
      }
      if (action === "/reconnect") {
        c.checkedAt = new Date().toISOString();
        return json(200, { connector: c });
      }
      if (action === "/sign-out") {
        Object.assign(c, { signedIn: false, state: "needs_sign_in" });
        setTimeout(pushConnectors, 0);
        return json(200, { connector: c });
      }
      if (action === "/sign-in") {
        if (request.method === "DELETE") {
          const had = signIns.delete(c.name);
          delete c.signIn;
          return json(200, { cancelled: had });
        }
        if (!c.usesOAuth) return json(409, { error: "this connector does not sign in with OAuth", code: "no_oauth" });
        const stateValue = `s${++signInSeq}`;
        signIns.set(c.name, stateValue);
        const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
        c.signIn = { redirectUrl: REDIRECT, expiresAt };
        setTimeout(pushConnectors, 0);
        return json(200, { authorizationUrl: state.badLinks ? "javascript:alert(document.domain)" : `https://accounts.example.com/authorize?client_id=abc&state=${stateValue}`, redirectUrl: REDIRECT, expiresAt });
      }
      // sign-in/complete: the pasted address, checked and never followed.
      const pasted = isObject(body) ? String(body.url ?? "") : "";
      const waiting = signIns.get(c.name);
      if (!waiting) return json(409, { error: "no sign-in is waiting", code: "no_flow", reason: "No sign-in is waiting." });
      let parsed: URL | null = null;
      try {
        parsed = new URL(pasted);
      } catch {
        parsed = null;
      }
      if (!parsed || `${parsed.origin}${parsed.pathname}` !== REDIRECT) return json(400, { error: "not the address the sign-in returns to", code: "wrong_address", reason: "That is not the address the sign-in returns to." });
      if (parsed.searchParams.get("state") !== waiting) return json(400, { error: "the address belongs to another sign-in", code: "wrong_state", reason: "The address belongs to another sign-in." });
      signIns.delete(c.name);
      delete c.signIn;
      const providerError = parsed.searchParams.get("error");
      if (providerError) return json(502, { error: "the provider did not approve", code: "provider_refused", reason: "The provider did not approve.", detail: providerError });
      if (parsed.searchParams.get("code") === "broken") return json(502, { error: "the exchange failed", code: "failed", reason: "The exchange failed.", detail: "the token endpoint answered 500" });
      Object.assign(c, { signedIn: true, state: "connected", tools: MAIL_TOOLS, toolCount: MAIL_TOOLS.length, checkedAt: new Date().toISOString() });
      setTimeout(pushConnectors, 0);
      return json(200, { connector: c });
    }
    if (path === "/skills" || path.startsWith("/skills/")) {
      if (state.noSkills) return json(404, { error: `no route ${path}` });
      if (path === "/skills") return json(200, { directory: "/home/me/.cutiepi/pi-agent/skills", skills: skills.map((x) => skillView(x.view)), problems: skillProblems });
      const id = decodeURIComponent(path.slice("/skills/".length));
      const found = skills.find((x) => x.view.id === id);
      if (request.method === "DELETE") {
        calls[calls.length - 1] = `DELETE /skills/${id}`;
        const code = state.refuseSkill ?? (!found ? "unknown_skill" : found.view.source === "bundled" ? "bundled" : undefined);
        if (code === "unknown_skill") return json(404, { error: "there is no such skill", code });
        if (code === "bundled") return json(409, { error: "this skill ships with cutiepi and cannot be deleted", code });
        if (code) return json(400, { error: "that is not a skill in the skills directory", code });
        skills = skills.filter((x) => x.view.id !== id);
        setTimeout(() => push({ type: "skills" }), 0);
        return json(200, { removed: true });
      }
      if (!found) return json(404, { error: "there is no such skill" });
      return json(200, {
        skill: skillView(found.view),
        text: found.text,
        textTruncated: false,
        files: found.files,
        ...(found.history && !state.noSkillAuthors ? { history: found.history } : {}),
      });
    }
    if (path === "/browser") return json(200, browser);
    if (path === "/browser/takeover" || path === "/browser/handback") {
      browser.control = path.endsWith("takeover") ? "user" : "assistant";
      setTimeout(() => push({ type: "browser", control: browser.control, task: browser.task }), 0);
      return json(200, { browser });
    }
    if (path === "/notes") return json(200, { version: 7, text: "住在上海。吃素，不吃肉和鱼。" });
    if (path === "/memory/conversations") return json(200, { conversations });
    if (path === "/memory/search") {
      // A query about the moon finds nothing.
      if ((u.searchParams.get("q") ?? "").includes("月球")) return json(200, { results: [] });
      return json(200, {
        results: [{ kind: "summary", text: "护照 2027 年 3 月到期", title: "护照和体检", session: "s0", from: 1, to: 2, at: iso(2, 20) }],
      });
    }
    if (path === "/memory/messages") {
      return json(200, { session: "s0", messages: [{ n: 1, role: "user", text: "我护照明年 3 月就到期了。", at: iso(2, 19) }] });
    }
    if (path === "/voice/transcriptions" || path === "/settings/voice/test") {
      if (state.noVoice || state.noSettings) return json(404, { error: "not found" });
      const refuse = (code: string, reason: string) => json(VOICE_STATUS[code] ?? 400, { code, reason, error: reason });
      if (path === "/settings/voice/test") {
        const body: unknown = bodyText ? JSON.parse(bodyText) : {};
        calls[calls.length - 1] = `POST ${path} ${redact(bodyText ?? "")}`;
        const bad = checkVoice(body, "");
        if (bad) return json(400, { error: bad.error, field: bad.field });
        const fields = body as Record<string, unknown>;
        const foreign = foreignAddress(settings.voice?.baseUrl, fields);
        if (foreign) return json(400, foreign);
        const base = (fields.baseUrl as string | undefined) ?? settings.voice?.baseUrl ?? "";
        if (base.includes("down")) return json(200, { ok: false, code: "provider_unreachable", error: "The provider could not be reached: Unable to connect" });
        if (fields.apiKey === "wrong-key") return json(200, { ok: false, code: "provider_refused", error: "The provider refused the API key (HTTP 401)" });
        return json(200, { ok: true, ms: 640 });
      }
      const body = request.body;
      const size = body instanceof Uint8Array ? body.length : typeof body === "string" ? body.length : body ? body.size : 0;
      calls[calls.length - 1] = `POST ${path} ${request.headers["content-type"] ?? ""} ${size} bytes`;
      if (!settings.voice?.ready) return refuse("not_configured", "Speech to text is not set up.");
      if (state.refuseVoice) return refuse(state.refuseVoice, `The daemon refused it (${state.refuseVoice}).`);
      if (size === 0) return refuse("empty", "The request held no audio.");
      if (state.transcriptionGate) await state.transcriptionGate;
      return json(200, { text: state.transcript ?? "明天下午三点开会", language: "zh" });
    }
    if (path === "/settings/models/search-test") {
      if (state.noSettings || state.noWebSearch) return json(404, { error: `no route ${path}` });
      calls[calls.length - 1] = `POST ${path} ${redact(bodyText ?? "")}`;
      return json(...(await searchTest(bodyText ? JSON.parse(bodyText) : undefined)));
    }
    if (path === "/settings" || path === "/settings/models/test" || path === "/settings/models/list") {
      if (state.noSettings) return json(404, { error: `no route ${path}` });
      if ((state.noModelList || state.listGone) && path === "/settings/models/list") return json(404, { error: `no route ${path}` });
      if (path === "/settings" && request.method === "GET") {
        const shown = (state.noModelList ? withoutEfforts(present(settings)) : present(settings));
        if (state.noVoice) {
          const { voice: _v, ...rest } = shown;
          return json(200, rest);
        }
        return json(200, shown);
      }
      const body: unknown = bodyText ? JSON.parse(bodyText) : undefined;
      calls[calls.length - 1] = `${request.method} ${path} ${redact(bodyText ?? "")}`;
      if (path === "/settings/models/test") {
        const moved = isObject(body) && body.which === "main" ? state.moveMainOnTest?.shift() : undefined;
        if (moved !== undefined) {
          settings.models.main.baseUrl = moved;
          push({ type: "settings" });
        }
        return json(...testModel(body));
      }
      if (path === "/settings/models/list") return json(...listModels(body));
      const refused = patchSettings(body);
      if (refused) return json(400, refused);
      setTimeout(() => push({ type: "settings" }), 0);
      return json(200, (state.noModelList ? withoutEfforts(present(settings)) : present(settings)));
    }
    if (path === "/session/new") {
      if (state.refuseNewSession) return json(409, { started: false, code: state.refuseNewSession, reason: "A task is still running." });
      return json(200, { started: true, previous: "护照和体检" });
    }
    return json(404, { error: `no route ${path}` });
  };

  const openSocket: OpenSocket = (handlers) => {
    socket = handlers;
    setTimeout(() => push({ type: "ready", sessionId: "s1", lastMessageId: history.length }), 0);
    return {
      send(text) {
        calls.push(`WS ${text}`);
        const event = JSON.parse(text) as { type: string; text?: string; taskId?: string };
        if (event.type === "follow_task" || event.type === "unfollow_task") {
          if (state.noTaskPages) {
            setTimeout(() => push({ type: "error", message: "unrecognised message" }), 0);
            return;
          }
          const taskId = event.taskId ?? "";
          if (event.type === "unfollow_task") {
            followed.delete(taskId);
            return;
          }
          if (!tasks.some((t) => t.id === taskId)) {
            setTimeout(() => push({ type: "error", message: `there is no task ${taskId}` }), 0);
            return;
          }
          followed.add(taskId);
          setTimeout(() => {
            const last = taskEntries[taskId]?.at(-1);
            push({ type: "task_following", taskId, lastEntry: last?.n ?? 0 });
            // An entry may arrive more than once, also one the page has (docs/api.md).
            if (last) push({ type: "task_entry", taskId, entry: last });
          }, 0);
          return;
        }
        if (event.type !== "user_message" || !event.text) return;
        const user: Message = { id: nextId++, at: new Date().toISOString(), role: "user", text: event.text };
        history.push(user);
        setTimeout(() => {
          push({ type: "user_message", id: user.id, at: user.at, text: user.text });
          push({ type: "assistant_delta", text: "收到：" });
        }, 10);
        setTimeout(() => {
          const reply: Message = { id: nextId++, at: new Date().toISOString(), role: "assistant", text: `收到：**${event.text}**` };
          history.push(reply);
          push({ type: "assistant_message", id: reply.id, at: reply.at, text: reply.text });
        }, 60);
      },
      close() {
        socket = null;
        followed.clear();
      },
    };
  };

  return {
    state,
    calls,
    settings,
    secrets,
    /** Something changed the settings elsewhere (another client, the bot): tell the app. */
    changeSettings(change: (view: SettingsView) => void) {
      change(settings);
      refreshReady();
      push({ type: "settings" });
    },
    /** Gives a background or checker model fields of its own (null: it follows as a whole). */
    setSlot(which: "background" | "checker", own: OwnModel | null, key: string | null = null) {
      slots[which] = own;
      secrets[which] = key;
    },
    /** A schedule changed elsewhere (another client or the assistant). */
    changeTriggers(change: (view: readonly TriggerView[]) => TriggerView[]) {
      triggers = change(triggers);
      push({ type: "triggers_changed" });
    },
    /** A daemon started with no model at all. */
    clearModel() {
      settings.models.main = { baseUrl: null, id: null, apiKeySet: false, contextWindow: 128000, maxTokens: 8192 };
      secrets.main = null;
      refreshReady();
    },
    history,
    tasks,
    holdNextTaskDetail(id: string, until: Promise<void>) {
      heldTaskDetail = { id, until };
    },
    changeTask(id: string, change: (task: TaskDetail) => void) {
      const task = tasks.find((t) => t.id === id);
      if (!task) return;
      change(task);
      task.updatedAt = new Date().toISOString();
      push({ type: "task", task: view(task) });
    },
    browser,
    get followups() {
      return followups;
    },
    /** The assistant added a follow-up in the conversation; the daemon tells the clients. */
    addFollowup(item: FollowupView) {
      followups = [...followups, item];
      pushFollowups();
    },
    /** The daemon starts a check of its own (the item was due): it turns in every client. */
    startDaemonCheck(id: string) {
      const item = followups.find((f) => f.id === id);
      if (!item) return;
      checkingFollowup = id;
      item.checking = true;
      pushFollowups();
    },
    /** A daemon with no follow-ups yet. */
    clearFollowups() {
      followups = [];
    },
    /** Someone deleted a follow-up elsewhere (another client); the daemon tells the clients. */
    dropFollowup(id: string) {
      followups = followups.filter((f) => f.id !== id);
      pushFollowups();
    },
    /** The check asked for now ends with this verdict, and the daemon records it as the runtime does. */
    finishCheck(verdict: FollowupCheck["verdict"], observation: string, extra: Partial<FollowupCheck> = {}) {
      const item = followups.find((f) => f.id === checkingFollowup);
      checkingFollowup = null;
      if (!item) return;
      item.checking = false;
      const at = new Date().toISOString();
      const n = (item.checksMade ?? item.history.length) + 1;
      item.checksMade = n;
      traces[`${item.id}:${n}`] = { ended: "finished", ms: 4200, tokens: 2300, items: [item.id], steps: [{ tool: "web_fetch", summary: "https://example.com/track/SF1234", status: "ok", output: "已到驿站" }] };
      item.history = [...item.history, { n, at, verdict, observation, reason: "now", hasTrace: true, ...extra }]
        .slice(-10)
        .map((c, i, all) => ({ ...c, hasTrace: c.hasTrace === true && i >= all.length - 3 }));
      item.lastCheckedAt = at;
      item.nextDueAt = new Date(Date.now() + item.everyMinutes * 60_000).toISOString();
      item.updatedAt = at;
      if (verdict === "unknown") item.unknownStreak++;
      else {
        item.unknownStreak = 0;
        item.unknownReported = false;
        item.lastObservation = observation;
        item.lastObservedAt = at;
      }
      pushFollowups();
    },
    fetchImpl,
    openSocket,
    taskEntries,
    followed,
    /** The microphone the app is given in the tests: no device, just a few bytes of "recording". */
    recorder: fakeRecorder(),
    /** Settings changed elsewhere; the daemon says so. */
    voiceChanged(change: (voice: NonNullable<SettingsView["voice"]>) => void) {
      if (settings.voice) change(settings.voice);
      refreshVoice();
      push({ type: "settings" });
    },
    /** A new or changed entry of a task's conversation, pushed to the followers. */
    putEntry,
    nextN,
    /** A piece of the text a task's session is writing, pushed to the followers. */
    taskDelta(taskId: string, text: string) {
      if (followed.has(taskId)) push({ type: "task_delta", taskId, text });
    },
    /** A task's status changed. */
    touchTask(taskId: string) {
      const t = tasks.find((x) => x.id === taskId);
      if (t) touch(t);
    },
    /** The connection drops; the daemon forgets what it followed. The app reconnects by itself. */
    dropSocket() {
      const handlers = socket;
      socket = null;
      followed.clear();
      handlers?.onClose();
    },
    /**
     * A task that works for a long time: a brief, then 70 steps with a word from the session
     * every ten, the last one running. More than one page, so older steps load on scrolling up.
     */
    addLongTask() {
      const start = Date.now() - 30 * 60_000;
      const at = (i: number) => new Date(start + i * 20_000).toISOString();
      tasks.push({
        id: "t4",
        status: "running",
        brief: "比较酒店：比较难波站附近三家酒店的价格和评价。",
        tokens: 900,
        createdAt: at(0),
        updatedAt: at(80),
        waiting: false,
        questions: [],
      });
      const list: TaskEntry[] = [{ n: 1, at: at(0), kind: "brief", text: "比较酒店：比较难波站附近三家酒店的价格和评价。" }];
      for (let i = 1; i <= 70; i++) {
        if (i % 10 === 1) list.push({ n: list.length + 1, at: at(i), kind: "assistant", text: `第 ${Math.ceil(i / 10)} 轮：再看几家。` });
        list.push(step(list.length + 1, at(i), "bash", `curl -s https://example.com/hotel/${i}`, `hotel ${i}: 7${String(i).padStart(2, "0")} 元`, i === 70 ? "running" : "ok"));
      }
      taskEntries.t4 = list;
    },
    /**
     * A parent task that split its work into three subtasks, as in the approved mockups: two at
     * work and one waiting on a question to its parent; the parent waits for them.
     */
    addParentTask() {
      const start = Date.now() - 4 * 60_000;
      const at = (s: number) => new Date(start + s * 1000).toISOString();
      const parentBrief = "整理 2025 年的发票和合同：把工作目录里 2025 年的发票加总，并找出 1 月要续约的合同。";
      const subs = [
        { id: "t6", brief: "发票 1 到 6 月：把 invoices/2025 里 1 到 6 月的发票加总，按月列出小计。", tokens: 12400 },
        { id: "t7", brief: "发票 7 到 12 月：把 invoices/2025 里 7 到 12 月的发票加总，按月列出小计，把读不出来的文件单独列出。", tokens: 9800 },
        { id: "t8", brief: "合同续约：列出 contracts/ 里 1 月续约的合同。", tokens: 6100 },
      ];
      tasks.push({ id: "t5", status: "running", brief: parentBrief, tokens: 3120, createdAt: at(0), updatedAt: at(100), waiting: false, questions: [] });
      for (const sub of subs) {
        tasks.push({
          id: sub.id,
          parent: "t5",
          status: "running",
          brief: sub.brief,
          tokens: sub.tokens,
          createdAt: at(40),
          updatedAt: at(90),
          waiting: sub.id === "t8",
          questions: sub.id === "t8" ? [{ id: "q8", text: "自动续约的合同算不算“1 月要续约”？", askedAt: at(90) }] : [],
        });
      }
      taskEntries.t5 = [
        { n: 1, at: at(0), kind: "brief", text: parentBrief },
        step(2, at(10), "bash", "ls invoices/2025 | wc -l", "240"),
        step(3, at(20), "bash", "ls contracts | wc -l", "18"),
        { n: 4, at: at(30), kind: "assistant", text: "发票有 240 张，合同有 18 份，两部分互不相干。我把它拆成三块同时做。" },
        { n: 5, at: at(40), kind: "subtask_started", taskId: "t6", text: subs[0]?.brief ?? "" },
        { n: 6, at: at(41), kind: "subtask_started", taskId: "t7", text: subs[1]?.brief ?? "" },
        { n: 7, at: at(42), kind: "subtask_started", taskId: "t8", text: subs[2]?.brief ?? "" },
        { n: 8, at: at(90), kind: "subtask_question", taskId: "t8", questionId: "q8", text: "自动续约的合同算不算“1 月要续约”？ <b>不是标签</b>" },
      ];
      taskEntries.t6 = [
        { n: 1, at: at(40), kind: "brief", text: subs[0]?.brief ?? "" },
        step(2, at(50), "bash", "ls invoices/2025/0[1-6]*", "120 files"),
        step(3, at(60), "bash", "python3 sum.py --months 1-6", "", "running"),
      ];
      taskEntries.t7 = [
        { n: 1, at: at(41), kind: "brief", text: subs[1]?.brief ?? "" },
        step(2, at(51), "bash", "ls invoices/2025/0[7-9]* invoices/2025/1*", "120 files"),
        step(3, at(55), "bash", "python3 sum.py --months 7-12", "", "running"),
        { n: 4, at: at(70), kind: "person", text: "只算含税金额，别算运费" },
        { n: 5, at: at(75), kind: "assistant", text: "收到。含税金额单独加总，运费不计入。" },
      ];
      taskEntries.t8 = [
        { n: 1, at: at(42), kind: "brief", text: subs[2]?.brief ?? "" },
        step(2, at(60), "grep", "1 月 contracts/", "7 matches"),
        { n: 3, at: at(90), kind: "question", questionId: "q8", text: "自动续约的合同算不算“1 月要续约”？" },
      ];
    },
    /** A subtask reports to its parent: the parent's conversation shows the result, its first line in the row. */
    finishSubtask(id: string, summary: string) {
      const t = tasks.find((x) => x.id === id);
      if (!t?.parent) return;
      const at = new Date().toISOString();
      Object.assign(t, { status: "done", waiting: false, finishedAt: at, summary });
      putEntry(id, { n: nextN(id), at, kind: "result", status: "done", summary });
      putEntry(t.parent, { n: nextN(t.parent), at, kind: "subtask_result", taskId: id, status: "done", text: summary });
      touch(t);
    },
    /** The parent stops a subtask at the person's request (stop_subtask). */
    stopSubtask(id: string, reason: string) {
      const t = tasks.find((x) => x.id === id);
      if (!t?.parent) return;
      const at = new Date().toISOString();
      const failure = `killed: stopped by its parent task ${t.parent} at the person's request: ${reason}`;
      Object.assign(t, { status: "failed", waiting: false, finishedAt: at, failure, stoppedByParent: true });
      putEntry(id, { n: nextN(id), at, kind: "result", status: "failed", failure, stoppedByParent: true });
      putEntry(t.parent, { n: nextN(t.parent), at, kind: "subtask_stopped", taskId: id, text: reason });
      putEntry(t.parent, { n: nextN(t.parent), at, kind: "subtask_result", taskId: id, status: "failed", text: `The task failed: ${failure}.` });
      touch(t);
    },
    /** The parent reports and finishes; its subtasks have finished (or are stopped with it). */
    finishParent(id: string) {
      const t = tasks.find((x) => x.id === id);
      if (!t) return;
      const at = new Date().toISOString();
      for (const sub of tasks.filter((x) => x.parent === id && x.status === "running")) {
        Object.assign(sub, { status: "failed", waiting: false, finishedAt: at, failure: `stopped with its parent task ${id}, which failed: done` });
      }
      Object.assign(t, { status: "done", waiting: false, finishedAt: at, summary: "都整理好了。" });
      putEntry(id, { n: nextN(id), at, kind: "result", status: "done", summary: "都整理好了。" });
      touch(t);
    },
    /** A task wrote a new skill; the daemon noticed and says so. */
    addSkill(name: string, description: string) {
      const at = new Date().toISOString();
      skills = [
        ...skills,
        {
          view: { id: `added:${name}`, name, description, source: "added", location: `/home/me/.cutiepi/pi-agent/skills/${name}/SKILL.md`, size: 120, files: [{ path: "SKILL.md", size: 120 }], hasScripts: false, modifiedAt: at, sessions: ["background"], deletable: true, author: "assistant", createdAt: at, createdByTask: "t3" },
          text: `---\nname: ${name}\ndescription: ${description}\n---\n`,
          files: [{ path: "SKILL.md", size: 120 }],
        },
      ];
      push({ type: "skills" });
    },
    /** A daemon with no skills yet. */
    clearSkills() {
      skills = [];
      skillProblems.length = 0;
    },
    setBrowser(control: BrowserState["control"], task?: string) {
      browser.control = control;
      if (task) browser.task = task;
      push({ type: "browser", control, task });
    },
  };
}

/**
 * A recorder for the tests. `mode` makes it refuse as a browser does (the person said no, there
 * is no microphone, no format the daemon takes); `bytesPerSecond` sets how fast the recording
 * grows. It records nothing: stop gives a few bytes of WebM-labelled data.
 */
export function fakeRecorder() {
  const fake = {
    mode: "ok" as "ok" | "denied" | "no_device" | "unsupported",
    bytesPerSecond: 4000,
    started: 0,
    stopped: 0,
    cancelled: 0,
    recorder: null as unknown as Recorder,
  };
  fake.recorder = {
    async start() {
      if (fake.mode !== "ok") throw new RecorderError(fake.mode);
      fake.started++;
      const began = Date.now();
      return {
        bytes: () => Math.round(((Date.now() - began) / 1000) * fake.bytesPerSecond),
        stop: async () => {
          fake.stopped++;
          return { data: new Uint8Array(1234), type: "audio/webm;codecs=opus" };
        },
        cancel: () => {
          fake.cancelled++;
        },
      };
    },
  };
  return fake;
}
