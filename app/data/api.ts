// The daemon's HTTP API (docs/api.md), over a transport the caller supplies,
// so tests can answer it without a network. No UI here.

import type {
  BrowserState,
  ConversationSummary,
  Message,
  ModelCheckFields,
  ModelListResult,
  ModelTestResult,
  Notes,
  RawMessage,
  SearchHit,
  SettingsPatch,
  SettingsView,
  Status,
  TaskDetail,
  TaskView,
  TriggerView,
} from "./types";

export interface HttpResponse {
  status: number;
  text(): Promise<string>;
}

export interface HttpRequest {
  method: string;
  headers: Record<string, string>;
  body?: string;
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

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${connection.token}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    let response: HttpResponse;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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
      const body = (parsed && typeof parsed === "object" ? parsed : {}) as { error?: unknown; reason?: unknown; code?: unknown; field?: unknown };
      const message = body.error !== undefined ? String(body.error) : body.reason !== undefined ? String(body.reason) : text;
      throw new ApiError(
        response.status,
        message,
        typeof body.code === "string" ? body.code : undefined,
        typeof body.field === "string" ? body.field : undefined,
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
    postMessage: (text: string) => call<{ message: Message }>("POST", "/messages", { text }),
    tasks: () => call<{ tasks: TaskView[] }>("GET", "/tasks"),
    task: (id: string) => call<{ task: TaskDetail }>("GET", `/tasks/${encodeURIComponent(id)}`),
    cancelTask: (id: string) => call<{ cancelled: boolean }>("POST", `/tasks/${encodeURIComponent(id)}/cancel`),
    triggers: () => call<{ triggers: TriggerView[] }>("GET", "/triggers"),
    fireTrigger: (name: string) => call<{ outcome: string }>("POST", `/triggers/${encodeURIComponent(name)}/fire`),
    deleteTrigger: (name: string) => call<{ removed: boolean }>("DELETE", `/triggers/${encodeURIComponent(name)}`),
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
    testModel: (body: { which: "main" | "background" } & ModelCheckFields) => call<ModelTestResult>("POST", "/settings/models/test", body),
    listModels: (body: { which: "main" | "background"; baseUrl?: string; apiKey?: string }) =>
      call<ModelListResult>("POST", "/settings/models/list", body),
  };
}
