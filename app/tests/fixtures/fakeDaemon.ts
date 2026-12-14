// An in-memory cutiepi daemon for the screen tests: it answers the HTTP API
// and plays the WebSocket, with a little scripted behaviour (an echo and a
// reply for every message). `calls` records what the app asked for; a settings
// change is recorded with its body, every secret in it replaced by "<typed>".

import type { HttpFetch } from "../../data/api";
import type { OpenSocket, SocketHandlers } from "../../data/store";
import type { BrowserState, ConversationSummary, ListedModel, Message, ModelView, SettingsView, TaskDetail, TriggerView } from "../../data/types";

export function iso(daysAgo: number, hour = 10, minute = 0, second = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, second, 0);
  return d.toISOString();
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
      questions: [],
    },
  ];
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
  const state: { refuseNewSession?: string; noSettings?: boolean; noModelList?: boolean; listGone?: boolean } = {};
  /** What POST /settings/models/list answers for an endpoint; `failing` endpoints answer an error. */
  const endpointModels: ListedModel[] = [
    { id: "example-large", efforts: ["low", "medium", "high"], contextWindow: 200000, maxTokens: 32000 },
    { id: "example-small", efforts: [], contextWindow: 64000, maxTokens: 4096 },
    { id: "example-reasoner", name: "Example Reasoner", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], contextWindow: 1000000, maxTokens: 128000 },
    { id: "example-vision", efforts: ["none", "low", "high"] },
    ...Array.from({ length: 40 }, (_, i) => ({ id: `example-extra-${String(i + 1).padStart(2, "0")}` })),
  ];
  const fallbackEfforts = ["minimal", "low", "medium", "high", "xhigh", "max"];
  const isEffort = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(v);
  // The daemon's settings, as docs/api.md describes them. The keys are kept here only, as the
  // daemon keeps them: GET says whether one is set. Made-up values, never a real key.
  const secrets: { main: string | null; background: string | null; telegram: string | null } = {
    main: "fake-main-key",
    background: null,
    telegram: "123456:fake-telegram-token-for-tests",
  };
  const settings: SettingsView = {
    models: {
      main: { baseUrl: "https://llm.example.test/v1", id: "example-large", apiKeySet: true, contextWindow: 128000, maxTokens: 8192, effort: null, efforts: null },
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
  };
  const refreshReady = () => {
    const main = settings.models.main;
    settings.models.ready = !!(main.baseUrl && main.id && secrets.main);
    main.apiKeySet = secrets.main !== null;
  };
  let nextId = history.length + 1;

  const push = (event: unknown) => socket?.onMessage(JSON.stringify(event));
  const view = (t: TaskDetail) => {
    const { summary: _s, questions: _q, ...rest } = t;
    return rest;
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
    const bad = only(raw, state.noModelList ? ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens"] : ["baseUrl", "id", "apiKey", "contextWindow", "maxTokens", "effort", "efforts"], path);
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
    return null;
  };
  const applyModel = (target: ModelView, raw: Record<string, unknown>, which: "main" | "background") => {
    if ("baseUrl" in raw) target.baseUrl = raw.baseUrl as string | null;
    if ("id" in raw) target.id = raw.id as string | null;
    if ("apiKey" in raw) secrets[which] = raw.apiKey as string | null;
    if ("contextWindow" in raw) target.contextWindow = raw.contextWindow as number;
    if ("maxTokens" in raw) target.maxTokens = raw.maxTokens as number;
    if ("effort" in raw) target.effort = raw.effort as string | null;
    if ("efforts" in raw) target.efforts = raw.efforts as string[] | null;
    else if ("id" in raw) target.efforts = null;
    // A model without thinking levels is never given an effort.
    if (target.efforts?.length === 0) target.effort = null;
  };
  /** PATCH /settings: all or nothing, the first wrong field named. */
  const patchSettings = (body: unknown): Refusal | null => {
    if (!isObject(body)) return { error: "send a JSON object with the settings to change", field: "" };
    const bad = only(body, ["models", "search", "telegram", "quietHours"], "");
    if (bad) return bad;
    const models = body.models;
    if (models !== undefined) {
      if (!isObject(models)) return { error: "models must be an object", field: "models" };
      const m = only(models, ["main", "background"], "models") ?? ("main" in models ? checkModel(models.main, "models.main") : null);
      if (m) return m;
      if ("background" in models && models.background !== null) {
        const b = checkModel(models.background, "models.background");
        if (b) return b;
        const id = (models.background as Record<string, unknown>).id ?? settings.models.background?.id;
        if (!id) return { error: "models.background.id must name the model background sessions run on", field: "models.background.id" };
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
    if (isObject(body.search)) {
      if (!settings.search.available.includes(String(body.search.model))) return { error: "search.model must be one of zg's local embedding models", field: "search.model" };
    }
    // Every part is valid: apply.
    if (isObject(models)) {
      if (isObject(models.main)) applyModel(settings.models.main, models.main, "main");
      if (models.background === null) {
        settings.models.background = null;
        secrets.background = null;
      } else if (isObject(models.background)) {
        const main = settings.models.main;
        const own = settings.models.background ?? { baseUrl: null, id: null, apiKeySet: false, contextWindow: main.contextWindow, maxTokens: main.maxTokens, effort: null, efforts: null };
        applyModel(own, models.background, "background");
        settings.models.background = {
          ...own,
          baseUrl: own.baseUrl ?? main.baseUrl,
          apiKeySet: secrets.background !== null || main.apiKeySet,
          effort: own.effort ?? main.effort ?? null,
        };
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
    if (typeof body.quietHours === "string") settings.quietHours = body.quietHours;
    if (isObject(body.search)) settings.search.model = String(body.search.model);
    return null;
  };
  /** POST /settings/models/test: a model named "broken-model" does not answer; any other does. */
  const testModel = (body: unknown): [number, unknown] => {
    if (!isObject(body)) return [400, { error: "send a JSON object", field: "" }];
    if (body.which !== "main" && body.which !== "background") return [400, { error: 'which must be "main" or "background"', field: "which" }];
    const { which: _w, ...fields } = body;
    const bad = checkModel(fields, "");
    if (bad) return [400, { error: bad.error.replace(/^\./, ""), field: bad.field.replace(/^\./, "") }];
    const saved = body.which === "background" ? (settings.models.background ?? settings.models.main) : settings.models.main;
    const id = (fields.id as string | undefined) ?? saved.id;
    if (id === "broken-model") return [200, { ok: false, error: "the endpoint refused the API key (HTTP 401)" }];
    return [200, { ok: true, ms: 840 }];
  };
  /** POST /settings/models/list: an endpoint whose address has "down" in it cannot be reached; any other lists `endpointModels`. */
  const listModels = (body: unknown): [number, unknown] => {
    if (!isObject(body)) return [400, { error: "send a JSON object", field: "" }];
    if (body.which !== "main" && body.which !== "background") return [400, { error: 'which must be "main" or "background"', field: "which" }];
    const { which: _w, ...fields } = body;
    const bad = only(fields, ["baseUrl", "apiKey"], "") ?? checkModel(fields, "");
    if (bad) return [400, { error: bad.error.replace(/^\./, ""), field: bad.field.replace(/^\./, "") }];
    const saved = body.which === "background" ? (settings.models.background ?? settings.models.main) : settings.models.main;
    const baseUrl = (fields.baseUrl as string | undefined) ?? saved.baseUrl;
    if (baseUrl?.includes("down")) return [200, { ok: false, error: "could not reach the endpoint: Unable to connect" }];
    return [200, { ok: true, models: endpointModels }];
  };

  /** The view as a daemon from before efforts shows it. */
  const withoutEfforts = (view: SettingsView): SettingsView => {
    const strip = (model: ModelView): ModelView => {
      const { effort: _e, efforts: _l, ...rest } = model;
      return rest;
    };
    const { efforts: _e, fallbackEfforts: _f, ...models } = view.models;
    return { ...view, models: { ...models, main: strip(models.main), background: models.background ? strip(models.background) : null } };
  };

  const fetchImpl: HttpFetch = async (url, request) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1", "");
    calls.push(`${request.method} ${path}`);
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
    const task = path.match(/^\/tasks\/(\w+)(\/cancel)?$/);
    if (task) {
      const t = tasks.find((x) => x.id === task[1]);
      if (!t) return json(404, { error: "no such task" });
      if (task[2]) {
        t.status = "failed";
        t.waiting = false;
        t.failure = "cancelled by the user";
        t.finishedAt = new Date().toISOString();
        setTimeout(() => push({ type: "task", task: view(t) }), 0);
        return json(200, { cancelled: true });
      }
      if (heldTaskDetail?.id === t.id) {
        const hold = heldTaskDetail;
        heldTaskDetail = undefined;
        const snapshot = JSON.stringify({ task: t });
        calls.push("Held task details " + t.id);
        await hold.until;
        calls.push("Released task details " + t.id);
        return { status: 200, text: async () => snapshot };
      }
      return json(200, { task: t });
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
    if (path === "/settings" || path === "/settings/models/test" || path === "/settings/models/list") {
      if (state.noSettings) return json(404, { error: `no route ${path}` });
      if ((state.noModelList || state.listGone) && path === "/settings/models/list") return json(404, { error: `no route ${path}` });
      if (path === "/settings" && request.method === "GET") return json(200, state.noModelList ? withoutEfforts(settings) : settings);
      const body: unknown = request.body ? JSON.parse(request.body) : undefined;
      calls[calls.length - 1] = `${request.method} ${path} ${redact(request.body ?? "")}`;
      if (path === "/settings/models/test") return json(...testModel(body));
      if (path === "/settings/models/list") return json(...listModels(body));
      const refused = patchSettings(body);
      if (refused) return json(400, refused);
      setTimeout(() => push({ type: "settings" }), 0);
      return json(200, state.noModelList ? withoutEfforts(settings) : settings);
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
        const event = JSON.parse(text) as { type: string; text?: string };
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
    fetchImpl,
    openSocket,
    setBrowser(control: BrowserState["control"], task?: string) {
      browser.control = control;
      if (task) browser.task = task;
      push({ type: "browser", control, task });
    },
  };
}
