// The daemon's client API as the app sees it (docs/api.md). These mirror the
// daemon's own types; the app does not import from src/.

export type Role = "user" | "assistant" | "error";

export interface Message {
  id: number;
  at: string;
  role: Role;
  text: string;
}

export interface TaskView {
  id: string;
  status: "running" | "done" | "failed";
  brief: string;
  failure?: string;
  tokens: number;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
  trigger?: string;
  waiting: boolean;
}

export interface TaskQuestion {
  id: string;
  text: string;
  askedAt: string;
  answer?: string;
  answeredAt?: string;
}

export interface TaskDetail extends TaskView {
  summary?: string;
  questions: TaskQuestion[];
  result?: string;
  resultTruncated?: boolean;
}

export interface TriggerView {
  name: string;
  /** A few words naming it for the person; absent when it has none. */
  title?: string;
  kind: "cron" | "at" | "webhook";
  schedule?: string;
  timezone?: string;
  /** UTC instant reported by the live recurring scheduler. */
  nextRunAt?: string;
  brief: string;
  fired: number;
  dropped: number;
  lastFiredAt?: string;
  minIntervalMinutes?: number;
}

export type BrowserControl = "nobody" | "assistant" | "user";

export interface BrowserState {
  enabled: boolean;
  viewLink?: string;
  control: BrowserControl;
  task?: string;
}

export interface Notes {
  version: number;
  text: string;
}

export interface ConversationSummary {
  session: string;
  title: string;
  endedAt: string;
  messages: number;
  points: Array<{ text: string; from: number; to: number }>;
}

export type SearchHit =
  | { kind: "summary"; text: string; title: string; session: string; from: number; to: number; at: string }
  | { kind: "message"; role: string; text: string; session: string; n: number; at: string };

export interface RawMessage {
  n: number;
  role: string;
  text: string;
  at: string;
}

export interface Status {
  api: number;
  /** The daemon's version, from daemons that report it. */
  version?: string;
  sessionId: string;
  busy: boolean;
  runningTasks: number;
  lastMessageId: number;
  heldMessages: number;
  browser: { enabled: boolean; liveView: boolean; control: BrowserControl };
  time: string;
}

/** What the daemon pushes on the WebSocket. */
export type ServerEvent =
  | { type: "ready"; sessionId: string; lastMessageId: number; busy?: boolean }
  | { type: "user_message"; id: number; at: string; text: string }
  | { type: "assistant_delta"; text: string }
  | { type: "assistant_message"; id: number; at: string; text: string }
  | { type: "error"; id: number; at: string; message: string }
  | { type: "task"; task: TaskView }
  | { type: "browser"; control: BrowserControl; task?: string }
  | { type: "settings" }
  | { type: "triggers_changed" }
  | { type: "tasks" | "triggers" | "notice"; [key: string]: unknown };

export type ClientEvent =
  | { type: "user_message"; text: string }
  | { type: "cancel_task"; taskId: string }
  | { type: "fire_trigger"; name: string }
  | { type: "new_session" }
  | { type: "browser_takeover" }
  | { type: "browser_handback" };

// ---------- settings (GET and PATCH /api/v1/settings) ----------

/** A model as the daemon shows it. The key is never sent back, only whether one is set. */
export interface ModelView {
  baseUrl: string | null;
  id: string | null;
  apiKeySet: boolean;
  contextWindow: number;
  maxTokens: number;
  /** The thinking effort asked of the model; null asks for none. Absent from a daemon that has no efforts. */
  effort?: string | null;
  /** The efforts the endpoint said this model has, in its order; [] when it has none; null when not known. */
  efforts?: string[] | null;
}

export type TelegramState = "off" | "starting" | "running" | "error";

/** A chat that wrote to the bot while no chat was bound. */
export interface WaitingChat {
  chatId: number;
  name: string;
  at: string;
}

export interface SettingsView {
  models: {
    main: ModelView;
    /** null: background sessions run on the main model. */
    background: ModelView | null;
    /** false while no usable main model is configured (endpoint, name and key). */
    ready: boolean;
    /** The efforts offered for a model whose own are not known. Absent from a daemon too old to have them. */
    fallbackEfforts?: string[];
    /** A daemon between the two (one effort list for every model): its list, used as the fallback. */
    efforts?: string[];
  };
  /** `available` is empty when the daemon could not ask zg. */
  search: { model: string; available: string[] };
  telegram: {
    tokenSet: boolean;
    chatId: number | null;
    state: TelegramState;
    error?: string;
    bot?: string;
    waiting: WaitingChat[];
  };
  /** "HH:MM-HH:MM" in the daemon's local time, or "off". */
  quietHours: string;
}

/** The fields of a model a change may hold. Text sets; null clears (`apiKey`, `baseUrl`, `id`). */
export interface ModelPatch {
  baseUrl?: string | null;
  id?: string | null;
  apiKey?: string | null;
  contextWindow?: number;
  maxTokens?: number;
  /** The effort to send; null asks for none. */
  effort?: string | null;
  /** What the endpoint said about the model's efforts; null: not known. */
  efforts?: string[] | null;
}

export interface SettingsPatch {
  models?: { main?: ModelPatch; background?: ModelPatch | null };
  search?: { model: string };
  telegram?: { token?: string | null; chatId?: number | null };
  quietHours?: string;
}

/** What POST /api/v1/settings/models/test answers. */
export type ModelTestResult = { ok: true; ms: number } | { ok: false; error: string };

/** One model an endpoint lists. */
export interface ListedModel {
  id: string;
  name?: string;
  /** Its efforts in the endpoint's order; [] when it does not reason; absent when the endpoint said nothing. */
  efforts?: string[];
  contextWindow?: number;
  maxTokens?: number;
}

/** What POST /api/v1/settings/models/list answers. */
export type ModelListResult = { ok: true; models: ListedModel[] } | { ok: false; error: string };

/** The fields of a model test or list request; those left out are the saved ones. */
export interface ModelCheckFields {
  baseUrl?: string;
  id?: string;
  apiKey?: string;
  effort?: string | null;
}
