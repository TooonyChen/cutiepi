// The daemon's client API as the app sees it (docs/api.md). These mirror the
// daemon's own types; the app does not import from src/.

export type Role = "user" | "assistant" | "error";

export interface Message {
  id: number;
  at: string;
  role: Role;
  text: string;
}

export interface TaskArtifact {
  id: string;
  name: string;
  size: number;
}

export interface TaskView {
  id: string;
  artifacts?: readonly TaskArtifact[];
  status: "running" | "done" | "failed";
  brief: string;
  failure?: string;
  tokens: number;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
  trigger?: string;
  waiting: boolean;
  /** Exact current question or null; absent from older daemons. */
  pendingQuestionId?: string | null;
  /** How often it was reopened after it had finished; absent when never. */
  reopened?: number;
  /** A subtask: the id of the task that started it. Absent on every other task and from a daemon from before subtasks. */
  parent?: string;
  /** The subtasks this task started, oldest first. Absent when it started none. */
  subtasks?: SubtaskView[];
  /** Its own tokens plus every subtask's; present when it started subtasks. */
  tokensWithSubtasks?: number;
  /** A failed subtask its parent stopped at the person's request. */
  stoppedByParent?: boolean;
}

/** A subtask as its parent lists it (`subtasks`). The brief is cut at 200 characters. */
export interface SubtaskView {
  id: string;
  status: "running" | "done" | "failed";
  brief: string;
  waiting: boolean;
  stoppedByParent?: boolean;
}

export interface TaskQuestion {
  id: string;
  text: string;
  askedAt: string;
  answer?: string;
  answeredAt?: string;
  /** Who answered: the session that delegated the task (normally the assistant) or the person. */
  answeredBy?: "requester" | "person";
  withPersonMessage?: boolean;
}

export interface TaskDetail extends TaskView {
  summary?: string;
  questions: TaskQuestion[];
  result?: string;
  resultTruncated?: boolean;
}

/** How a tool call stands: `interrupted` never finished, and its session no longer runs. */
export type StepStatus = "running" | "ok" | "error" | "interrupted";

/**
 * One entry of a task's conversation (GET /tasks/:id/messages). `n` counts up from 1 and never
 * changes for an entry; an entry that changes (a step that finishes) arrives again with its `n`.
 * The daemon may add kinds; the app shows one it does not know as nothing.
 */
export type TaskEntry =
  | { n: number; at: string; kind: "brief"; text: string; truncated?: boolean }
  | { n: number; at: string; kind: "assistant"; text: string; truncated?: boolean }
  | {
      n: number;
      at: string;
      kind: "step";
      id: string;
      tool: string;
      summary: string;
      status: StepStatus;
      output?: string;
      outputTruncated?: boolean;
      outputChars?: number;
      finishedAt?: string;
    }
  | { n: number; at: string; kind: "person"; text: string; truncated?: boolean }
  /** The delegating session's words, not the person's, even when the runtime attached their message. */
  | { n: number; at: string; kind: "requester"; text: string; truncated?: boolean; withPersonMessage?: true }
  | { n: number; at: string; kind: "question"; questionId?: string; text: string }
  | { n: number; at: string; kind: "answer"; questionId?: string; text: string; answeredBy: "requester" | "person" | "nobody"; withPersonMessage?: true }
  | { n: number; at: string; kind: "result"; status: "done" | "failed"; summary?: string; failure?: string; stoppedByParent?: boolean }
  | { n: number; at: string; kind: "reopened"; by?: "person" | "requester" }
  | { n: number; at: string; kind: "notice"; text: string }
  | { n: number; at: string; kind: "peer"; text: string; truncated?: boolean }
  /** The task started a subtask (`taskId`, its brief in `text`). */
  | { n: number; at: string; kind: "subtask_started"; taskId: string; text: string; truncated?: boolean }
  /** A subtask asked this task something and waits. */
  | { n: number; at: string; kind: "subtask_question"; taskId: string; questionId?: string; text: string; truncated?: boolean }
  /** The task stopped a subtask at the person's request; `text` is its short reason. */
  | { n: number; at: string; kind: "subtask_stopped"; taskId: string; text: string }
  /** A subtask's result reached this task. */
  | { n: number; at: string; kind: "subtask_result"; taskId: string; status: "done" | "failed"; text: string; truncated?: boolean };

export type StepEntry = Extract<TaskEntry, { kind: "step" }>;

/** A page of a task's conversation, oldest first. */
export interface TaskConversationPage {
  task: TaskView;
  /** The task's session runs in the daemon now. */
  live: boolean;
  entries: TaskEntry[];
  hasMore: boolean;
}

/** What a message to a task did (POST /tasks/:id/messages, 202). */
export interface TaskMessageDelivered {
  delivered: true;
  outcome: "answered" | "steered" | "reopened";
  questionId?: string;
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

/** What one check of a follow-up found out. */
export type Verdict = "unchanged" | "changed" | "done" | "unknown";

/** One check of a follow-up, as the daemon recorded it. Observations, notes and evidence come from web pages: text, never markup. */
export interface FollowupCheck {
  /** Counts the item's checks from 1; absent from a daemon from before check records. */
  n?: number;
  at: string;
  verdict: Verdict;
  observation: string;
  /** changed and done: one sentence for the person. */
  note?: string;
  /** changed and done: links and quoted lines. */
  evidence?: string[];
  /** Why it ran: the item was due, the conversation had been idle, or someone asked. */
  reason: "due" | "idle" | "now" | (string & {});
  /** The daemon could not confirm the result of attempting this check's notification. */
  notification?: "unconfirmed";
  /** The record of what the check did is kept (GET /followups/:id/checks/:n): the item's 3 most recent checks. */
  hasTrace?: boolean;
}

/** One tool call of a check session, as its record keeps it. Summary and output are untrusted text. */
export interface CheckStep {
  tool: string;
  summary: string;
  status: "ok" | "error";
  output?: string;
  outputTruncated?: boolean;
  outputChars?: number;
}

/** What a check session did (GET /api/v1/followups/:id/checks/:n). */
export interface CheckTrace {
  ended: "finished" | "timed_out" | "over_budget" | "failed" | (string & {});
  detail?: string;
  ms: number;
  tokens: number;
  /** The follow-ups the same session checked. */
  items: string[];
  steps: CheckStep[];
  /** Steps past the 30 kept. */
  stepsLeftOut?: number;
}

/** Something the assistant keeps an eye on (GET /api/v1/followups). The daemon may add fields. */
export interface FollowupView {
  id: string;
  title: string;
  /** What is watched and why. */
  goal: string;
  /** Where and how to look. */
  check: string;
  /** What ends it. */
  endWhen: string;
  everyMinutes: number;
  nextDueAt: string;
  /** When the pause on automatic checks expires; manual checks still work. */
  snoozedUntil?: string;
  lastObservation?: string;
  lastObservedAt?: string;
  lastCheckedAt?: string;
  /** The most recent checks, oldest first. */
  history: FollowupCheck[];
  /** The `n` of the latest check. */
  checksMade?: number;
  /** While an item that keeps coming back unknown is looked at less often: the interval in use. */
  backoffMinutes?: number;
  unknownStreak: number;
  unknownReported: boolean;
  /** A check session is looking at it now, whoever started it. Absent from a daemon from before it. */
  checking?: boolean;
  status: "active" | "done" | "cancelled";
  createdAt: string;
  updatedAt: string;
  endedAt?: string;
  endReason?: string;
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
  /** With `id` and `at` it is part of the conversation; without, it answers a command (an unknown task to follow). */
  | { type: "error"; id?: number; at?: string; message: string }
  | { type: "task"; task: TaskView }
  | { type: "browser"; control: BrowserControl; task?: string }
  | { type: "settings" }
  | { type: "triggers_changed" }
  | { type: "task_following"; taskId: string; lastEntry: number }
  | { type: "task_entry"; taskId: string; entry: TaskEntry }
  | { type: "task_delta"; taskId: string; text: string }
  /** The answer to list_followups, and every change to the list: the whole list each time. */
  | { type: "followups" | "followups_changed"; followups: FollowupView[] }
  /** A connector changed, or a sign-in started or ended: fetch the list again. */
  | { type: "connectors" }
  /** The skills on disk changed: fetch the list again. */
  | { type: "skills" }
  | { type: "tasks" | "triggers" | "notice" | "task_message_outcome"; [key: string]: unknown };

export type ClientEvent =
  | { type: "user_message"; text: string; timezone?: string }
  | { type: "cancel_task"; taskId: string }
  | { type: "fire_trigger"; name: string }
  | { type: "new_session" }
  | { type: "browser_takeover" }
  | { type: "browser_handback" }
  | { type: "follow_task"; taskId: string }
  | { type: "unfollow_task"; taskId: string };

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
  /**
   * Whether web searches on this model use the endpoint's own search. On the background model it
   * is the one in effect: its own, or the main model's when it has none. Absent from a daemon from
   * before endpoint search.
   */
  webSearch?: WebSearchMode;
  /**
   * Background and checker models: the fields whose value shown comes from the model followed
   * (any of baseUrl, apiKey, contextWindow, maxTokens, effort, webSearch). Absent from the main
   * model and from a daemon from before it.
   */
  inherited?: string[];
}

export type WebSearchMode = "endpoint" | "off";

/** The three model slots: the conversation, background tasks, follow-up checks. */
export type ModelSlot = "main" | "background" | "checker";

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
    /** The model of follow-up checks; null: they run on the background model. Absent from a daemon from before it. */
    checker?: ModelView | null;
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
  /** "HH:MM-HH:MM" in the selected time zone, or "off". */
  quietHours: string;
  /** Null uses daemon-local time. Absent only on older daemons. */
  quietHoursTimezone?: string | null;
  /** Speech to text; absent from a daemon from before it. */
  voice?: VoiceView;
}

export type VoiceStyle = "qwen" | "openai";

/** Speech to text as the daemon shows it. The key is never sent back. */
export interface VoiceView {
  style: VoiceStyle;
  baseUrl: string | null;
  id: string | null;
  apiKeySet: boolean;
  /** null: the model detects the language. */
  language: string | null;
  /** A recording can be transcribed. */
  ready: boolean;
  maxBytes: number;
  /** null: the server decides. */
  maxSeconds: number | null;
  /** The media types the style takes. */
  accepts: string[];
}

export interface VoicePatch {
  style?: VoiceStyle;
  baseUrl?: string | null;
  id?: string | null;
  apiKey?: string | null;
  language?: string | null;
}

/** What POST /api/v1/settings/voice/test answers. */
export type VoiceTestResult = { ok: true; ms: number } | { ok: false; code?: string; error: string };

/** What POST /api/v1/voice/transcriptions answers. */
export interface Transcription {
  text: string;
  language?: string;
}

/** The fields of a model a change may hold. Text sets; null clears (`apiKey`, `baseUrl`, `id`). */
export interface ModelPatch {
  baseUrl?: string | null;
  id?: string | null;
  apiKey?: string | null;
  /** On a background or checker model null follows the model before it again. */
  contextWindow?: number | null;
  maxTokens?: number | null;
  /** The effort to send; null asks for none (on a background or checker model, follows). */
  effort?: string | null;
  /** What the endpoint said about the model's efforts; null: not known. */
  efforts?: string[] | null;
  /** On the background model null follows the main model; on the main model it is "off". */
  webSearch?: WebSearchMode | null;
}

export interface SettingsPatch {
  models?: { main?: ModelPatch; background?: ModelPatch | null; checker?: ModelPatch | null };
  search?: { model: string };
  telegram?: { token?: string | null; chatId?: number | null };
  quietHours?: string;
  quietHoursTimezone?: string | null;
  voice?: VoicePatch;
}

/** What POST /api/v1/settings/models/search-test answers. `answer` is the endpoint's text: literal, never markup. */
export type SearchTestResult =
  | {
      ok: true;
      /** true: the endpoint's own count says it searched; false: that count is 0; null: it gave no count. */
      searched: boolean | null;
      searches: number | null;
      answer: string;
      tokens: { input: number; output: number; total: number } | null;
      ms: number;
    }
  | { ok: false; error: string };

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

// ---------- skills (GET /api/v1/skills, GET and DELETE /api/v1/skills/:id) ----------

/** One file of a skill; a link is listed as itself. */
export interface SkillFileView {
  path: string;
  size: number;
}

/**
 * A skill as the daemon lists it. Names, descriptions and file contents are written by whoever
 * wrote the skill: text, never markup. The daemon may add fields.
 */
export interface SkillView {
  /** `<source>:<folder>`; sent URL-encoded. */
  id: string;
  name: string;
  description: string;
  /** `bundled` ships with cutiepi; `added` is in the managed directory. A newer daemon may name more. */
  source: "added" | "bundled" | (string & {});
  location: string;
  size: number;
  files: SkillFileView[];
  hasScripts: boolean;
  modifiedAt: string;
  sessions: string[];
  disableModelInvocation?: boolean;
  deletable: boolean;
  /**
   * Who wrote it: `bundled`, `assistant` (a background task created it, `createdByTask`) or
   * `person` (it appeared outside any task). Absent from a daemon from before the skills index.
   */
  author?: "bundled" | "assistant" | "person" | (string & {});
  /** When the daemon first saw it. */
  createdAt?: string;
  createdByTask?: string;
  /** The latest change since: when, by whom (`assistant` or `person`), by which task. */
  changedAt?: string;
  changedBy?: "assistant" | "person" | (string & {});
  changedByTask?: string;
  /** How many earlier texts of its SKILL.md are kept. */
  versions?: number;
}

export interface SkillProblem {
  path: string;
  message: string;
}

export interface SkillList {
  directory: string;
  skills: SkillView[];
  problems: SkillProblem[];
}

/** A skill read in full: SKILL.md and its other files, text as text (cut when long), binaries named only. */
export interface SkillDetail {
  skill: SkillView;
  text: string;
  textTruncated: boolean;
  files: Array<SkillFileView & { text?: string; truncated?: boolean; binary?: boolean }>;
  /** Earlier texts of its SKILL.md, newest first: when each was replaced and who had written it. Absent from an older daemon. */
  history?: Array<{ replacedAt: string; by: string; byTask?: string; text: string }>;
}

// ---------- connectors (docs/api.md "Connectors" and "GitHub") ----------

export type ConnectorState = "connecting" | "connected" | "needs_sign_in" | "error" | "off";

export interface ConnectorTool {
  name: string;
  callName: string;
  /** Written by whoever runs the server: text, never markup. */
  description?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean; title?: string };
  readOnly: boolean;
  /** A call needs the person's own words in a background task. */
  outward: boolean;
  /** The follow-up checker gets it. */
  checker: boolean;
}

/** A header or a variable of a connector as the daemon shows it: its name, and that a value is set. */
export interface ConnectorSecretName {
  name: string;
  set: true;
}

/** A connector as the daemon shows it. Secret values are never returned: only names, and whether a secret is set. */
export interface ConnectorView {
  name: string;
  title: string;
  kind: "remote" | "local";
  url?: string;
  /** The headers it sends, by name; a value is never returned. */
  headers?: ConnectorSecretName[];
  oauth?: { clientId?: string; clientSecretSet?: boolean; scope?: string; callbackPort?: number };
  command?: string;
  args?: string[];
  /** The names of its variables. */
  env?: ConnectorSecretName[];
  enabled: boolean;
  sessions: { background: boolean; checker: boolean; front: boolean };
  outward: "annotations" | "all";
  state: ConnectorState;
  reason?: string;
  checkedAt?: string;
  usesOAuth?: boolean;
  signedIn?: boolean;
  /** While a sign-in waits for the browser. */
  signIn?: { redirectUrl: string; expiresAt: string };
  toolCount: number;
  tools: ConnectorTool[];
  createdAt: string;
  updatedAt: string;
}

/** A connector's body for POST (all of it) or PATCH (any part). Secret values are only ever sent. */
export interface ConnectorBody {
  name?: string;
  title?: string;
  kind?: "remote" | "local";
  url?: string;
  headers?: Record<string, string | null> | null;
  oauth?: { clientId?: string | null; clientSecret?: string | null; scope?: string | null; callbackPort?: number | null } | null;
  command?: string;
  args?: string[];
  env?: Record<string, string | null> | null;
  enabled?: boolean;
  sessions?: { background?: boolean; checker?: boolean };
  outward?: "annotations" | "all";
}

/** A preset fills in the form; what it makes is an ordinary remote connector. */
export interface ConnectorPreset {
  id: string;
  title: string;
  description: string;
  recommended: boolean;
  canSend: boolean;
  connector: ConnectorBody;
  /** Fields the person fills in, as dotted paths. */
  needs: string[];
  docs?: string;
}

/** What POST /connectors/:name/sign-in answers. */
export type SignInStart = { authorizationUrl: string; redirectUrl: string; expiresAt: string } | { signedIn: true };

/** GET /api/v1/github: the gh CLI on the daemon's machine. */
export interface GithubStatus {
  installed: boolean;
  version: string | null;
  loggedIn: boolean;
  accounts: Array<{ host: string; login: string; active: boolean }>;
  /** One line for the person; shown as text. */
  howToLogIn: string;
  problem?: string;
}
