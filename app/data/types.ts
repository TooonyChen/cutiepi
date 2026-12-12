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
  | { type: "ready"; sessionId: string; lastMessageId: number }
  | { type: "user_message"; id: number; at: string; text: string }
  | { type: "assistant_delta"; text: string }
  | { type: "assistant_message"; id: number; at: string; text: string }
  | { type: "error"; id: number; at: string; message: string }
  | { type: "task"; task: TaskView }
  | { type: "browser"; control: BrowserControl; task?: string }
  | { type: "tasks" | "triggers" | "notice"; [key: string]: unknown };

export type ClientEvent =
  | { type: "user_message"; text: string }
  | { type: "cancel_task"; taskId: string }
  | { type: "fire_trigger"; name: string }
  | { type: "new_session" }
  | { type: "browser_takeover" }
  | { type: "browser_handback" };
