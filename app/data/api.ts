// The daemon's HTTP API (docs/api.md), over a transport the caller supplies,
// so tests can answer it without a network. No UI here.

import type {
  BrowserState,
  ConnectorBody,
  ConnectorPreset,
  ConnectorView,
  GithubStatus,
  SignInStart,
  SkillDetail,
  SkillList,
  CheckTrace,
  ConversationSummary,
  FollowupCheck,
  FollowupView,
  Message,
  ModelCheckFields,
  ModelListResult,
  ModelSlot,
  ModelTestResult,
  SearchTestResult,
  Notes,
  RawMessage,
  SearchHit,
  SettingsPatch,
  SettingsView,
  Status,
  TaskConversationPage,
  TaskDetail,
  TaskMessageDelivered,
  TaskView,
  Transcription,
  TriggerView,
  VoicePatch,
  VoiceTestResult,
} from "./types";

export interface HttpResponse {
  status: number;
  text(): Promise<string>;
  blob?(): Promise<Blob>;
}

export interface HttpRequest {
  method: string;
  headers: Record<string, string>;
  /** JSON text, or a recording's bytes (voice). */
  body?: string | Blob | Uint8Array;
}

export type HttpFetch = (url: string, request: HttpRequest) => Promise<HttpResponse>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The daemon's machine-readable reason, when it gives one (such as a refused new conversation). */
    readonly code?: string,
    /** The refused setting as a dotted path (`models.main.baseUrl`), when the daemon names one. */
    readonly field?: string,
    /** More about a failure (a connector's sign-in: the provider's error code), never a secret. */
    readonly detail?: string,
  ) {
    super(message);
  }
}

export interface Connection {
  /** The daemon's address, such as http://192.168.1.5:4717. */
  address: string;
  token: string;
}

/** Validate the fields the memory view and its raw-message link use. */
function isSearchHit(value: unknown): value is SearchHit {
  if (typeof value !== "object" || value === null) return false;
  const hit = value as Record<string, unknown>;
  if (typeof hit.text !== "string" || typeof hit.session !== "string" || !hit.session || typeof hit.at !== "string") return false;
  const messageNumber = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
  if (hit.kind === "message") return typeof hit.role === "string" && messageNumber(hit.n);
  return hit.kind === "summary" && typeof hit.title === "string" && messageNumber(hit.from) && messageNumber(hit.to) && hit.to >= hit.from;
}

/** The address without a trailing slash, with a scheme. */
export function normalizeAddress(address: string): string {
  let a = address.trim().replace(/\/+$/, "");
  if (a && !/^https?:\/\//i.test(a)) a = `http://${a}`;
  return a;
}

/** The WebSocket address. The token goes in the query: a browser cannot set headers on a socket. */
export function socketUrl(connection: Connection, withToken: boolean): string {
  const base = normalizeAddress(connection.address).replace(/^http/i, "ws");
  return withToken ? `${base}/?token=${encodeURIComponent(connection.token)}` : `${base}/`;
}

export type Api = ReturnType<typeof createApi>;

export function createApi(connection: Connection, fetchImpl: HttpFetch) {
  const base = `${normalizeAddress(connection.address)}/api/v1`;

  async function call<T>(method: string, path: string, body?: unknown, raw?: { data: Blob | Uint8Array; type: string }): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${connection.token}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (raw) headers["content-type"] = raw.type;
    let response: HttpResponse;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        ...(raw ? { body: raw.data } : body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      throw new ApiError(0, error instanceof Error ? error.message : String(error));
    }
    const text = await response.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (response.status >= 400) {
      const body = (parsed && typeof parsed === "object" ? parsed : {}) as { error?: unknown; reason?: unknown; code?: unknown; field?: unknown; detail?: unknown };
      const message = body.error !== undefined ? String(body.error) : body.reason !== undefined ? String(body.reason) : text;
      throw new ApiError(
        response.status,
        message,
        typeof body.code === "string" ? body.code : undefined,
        typeof body.field === "string" ? body.field : undefined,
        typeof body.detail === "string" ? body.detail : undefined,
      );
    }
    return parsed as T;
  }

  const q = (params: Record<string, string | number | undefined>) => {
    const parts = Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
    return parts.length ? `?${parts.join("&")}` : "";
  };

  return {
    status: () => call<Status>("GET", "/status"),
    messages: (p: { limit?: number; before?: number; after?: number }) =>
      call<{ messages: Message[]; hasMore: boolean }>("GET", `/messages${q(p)}`),
    postMessage: (text: string, timezone?: string) => call<{ message: Message }>("POST", "/messages", { text, ...(timezone ? { timezone } : {}) }),
    tasks: () => call<{ tasks: TaskView[] }>("GET", "/tasks"),
    task: (id: string) => call<{ task: TaskDetail }>("GET", `/tasks/${encodeURIComponent(id)}`),
    async artifact(taskId: string, artifactId: string): Promise<Blob> {
      const response = await fetchImpl(`${base}/tasks/${encodeURIComponent(taskId)}/artifacts/${encodeURIComponent(artifactId)}`, {
        method: "GET",
        headers: { authorization: `Bearer ${connection.token}` },
      });
      if (response.status !== 200 || !response.blob) throw new ApiError(response.status, "The file is unavailable.");
      return response.blob();
    },
    /** A page of the task's own conversation. A daemon from before task conversations answers 404. */
    taskMessages: (id: string, p: { limit?: number; before?: number; after?: number }) =>
      call<TaskConversationPage>("GET", `/tasks/${encodeURIComponent(id)}/messages${q(p)}`),
    /** The person's words to the task. A refusal is an ApiError with the daemon's `code` and its `reason` as the message. */
    postTaskContinuation: (id: string, text: string) => call<TaskMessageDelivered>("POST", `/tasks/${encodeURIComponent(id)}/continue`, { text }),
    postTaskAnswer: (id: string, questionId: string, text: string) =>
      call<TaskMessageDelivered>("POST", `/tasks/${encodeURIComponent(id)}/questions/${encodeURIComponent(questionId)}/answer`, { text }),
    cancelTask: (id: string) => call<{ cancelled: boolean }>("POST", `/tasks/${encodeURIComponent(id)}/cancel`),
    triggers: () => call<{ triggers: TriggerView[] }>("GET", "/triggers"),
    fireTrigger: (name: string) => call<{ outcome: string }>("POST", `/triggers/${encodeURIComponent(name)}/fire`),
    deleteTrigger: (name: string) => call<{ removed: boolean }>("DELETE", `/triggers/${encodeURIComponent(name)}`),
    /** What the assistant keeps an eye on. A daemon from before follow-ups answers 404. */
    followups: () => call<{ followups: FollowupView[] }>("GET", "/followups"),
    /** Checks one now: 202 `{started: true}`, or an ApiError with the daemon's `code` (409, or 404 for unknown_followup). */
    checkFollowup: (id: string) => call<{ started: boolean }>("POST", `/followups/${encodeURIComponent(id)}/check`),
    snoozeFollowup: (id: string) => call<{ followup: FollowupView }>("POST", `/followups/${encodeURIComponent(id)}/snooze`),
    /** Ends an active one as cancelled; 409 `not_active` when it has ended already. */
    endFollowup: (id: string) => call<{ followup: FollowupView }>("POST", `/followups/${encodeURIComponent(id)}/end`, {}),
    /** One check with the record of what it did; 404 once the record is no longer kept, or from a daemon without records. */
    followupCheck: (id: string, n: number) =>
      call<{ check: FollowupCheck & { trace: CheckTrace } }>("GET", `/followups/${encodeURIComponent(id)}/checks/${n}`),
    deleteFollowup: (id: string) => call<{ removed: boolean }>("DELETE", `/followups/${encodeURIComponent(id)}`),
    notes: () => call<Notes>("GET", "/notes"),
    conversations: () => call<{ conversations: ConversationSummary[] }>("GET", "/memory/conversations"),
    search: async (query: string, limit = 12): Promise<{ results: SearchHit[] }> => {
      const response = await call<{ results?: unknown } | null>("GET", `/memory/search${q({ q: query, limit })}`);
      const results = response?.results;
      if (!Array.isArray(results) || !results.every(isSearchHit)) throw new Error("Invalid memory search result.");
      return { results };
    },
    memoryMessages: (session: string, from: number, to?: number) =>
      call<{ session: string; messages: RawMessage[] }>("GET", `/memory/messages${q({ session, from, to })}`),
    browser: () => call<BrowserState>("GET", "/browser"),
    takeover: () => call<{ browser: BrowserState }>("POST", "/browser/takeover"),
    handback: () => call<{ browser: BrowserState }>("POST", "/browser/handback"),
    newSession: () => call<{ started: boolean; previous?: string }>("POST", "/session/new"),
    settings: () => call<SettingsView>("GET", "/settings"),
    patchSettings: (patch: SettingsPatch) => call<SettingsView>("PATCH", "/settings", patch),
    testModel: (body: { which: ModelSlot } & ModelCheckFields) => call<ModelTestResult>("POST", "/settings/models/test", body),
    /** One question only a search can answer, to the endpoint's own web search, with these fields or the saved ones (up to 45 seconds). */
    searchTest: (body: { which: ModelSlot } & ModelCheckFields) => call<SearchTestResult>("POST", "/settings/models/search-test", body),
    listModels: (body: { which: ModelSlot; baseUrl?: string; apiKey?: string }) =>
      call<ModelListResult>("POST", "/settings/models/list", body),
    /** A short tone made by the daemon, sent to the voice provider with these fields or the saved ones. */
    testVoice: (body: VoicePatch) => call<VoiceTestResult>("POST", "/settings/voice/test", body),
    /** A recording, sent as it is with its media type; the text comes back to this client only. */
    transcribe: (data: Blob | Uint8Array, type: string) => call<Transcription>("POST", "/voice/transcriptions", undefined, { data, type }),
    /** The skills on disk. A daemon from before skills answers 404. */
    skills: () => call<SkillList>("GET", "/skills"),
    skill: (id: string) => call<SkillDetail>("GET", `/skills/${encodeURIComponent(id)}`),
    /** Deletes an added skill; a refusal carries `code` (unknown_skill, bundled, outside). */
    deleteSkill: (id: string) => call<{ removed: boolean }>("DELETE", `/skills/${encodeURIComponent(id)}`),
    /** The connectors and the presets. A daemon from before connectors answers 404. */
    connectors: () => call<{ connectors: ConnectorView[]; presets?: ConnectorPreset[] }>("GET", "/connectors"),
    addConnector: (body: ConnectorBody) => call<{ connector: ConnectorView }>("POST", "/connectors", body),
    changeConnector: (name: string, body: ConnectorBody) => call<{ connector: ConnectorView }>("PATCH", `/connectors/${encodeURIComponent(name)}`, body),
    deleteConnector: (name: string) => call<{ removed: boolean }>("DELETE", `/connectors/${encodeURIComponent(name)}`),
    reconnectConnector: (name: string) => call<{ connector: ConnectorView }>("POST", `/connectors/${encodeURIComponent(name)}/reconnect`),
    startSignIn: (name: string) => call<SignInStart>("POST", `/connectors/${encodeURIComponent(name)}/sign-in`),
    /** The address the browser ended on, pasted; never fetched by the app or the daemon. */
    completeSignIn: (name: string, url: string) => call<{ connector: ConnectorView }>("POST", `/connectors/${encodeURIComponent(name)}/sign-in/complete`, { url }),
    cancelSignIn: (name: string) => call<{ cancelled: boolean }>("DELETE", `/connectors/${encodeURIComponent(name)}/sign-in`),
    signOut: (name: string) => call<{ connector: ConnectorView }>("POST", `/connectors/${encodeURIComponent(name)}/sign-out`),
    /** The gh CLI on the daemon's machine. */
    github: () => call<GithubStatus>("GET", "/github"),
  };
}
