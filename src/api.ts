// The HTTP side of the daemon, for a client with a screen: the conversation so far,
// tasks, triggers, notes and the browser's live view. What changes while a client is
// open is pushed over the WebSocket; this is what it asks for. No Pi imports here.

import { type Context, Hono } from "hono";
import { bearerAuth } from "hono/bearer-auth";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { requestHost } from "./app-files.ts";
import { HISTORY_SEARCH_IDLE_SECONDS } from "./history-index.ts";
import type { BrowserView, ConversationView, MemoryHitView, MessageView, TaskDetail, TaskEntryView, TaskView, TriggerView } from "./channel.ts";
import { TALK_REFUSAL_REASONS, type TalkResult } from "./task-talk.ts";
import { TriggerError, type TriggerInput } from "./triggers.ts";
import { mountSettingsRoutes, type SettingsApiDeps } from "./settings-api.ts";
import { mountVoiceRoutes, VOICE_TRANSCRIPTIONS_PATH, type VoiceApiDeps } from "./voice-api.ts";
import { type FollowupApiDeps, mountFollowupRoutes } from "./followup-api.ts";
import { type ConnectorApiDeps, mountConnectorRoutes, mountOAuthCallback } from "./connector-api.ts";
import { mountSkillRoutes, type SkillsApiDeps } from "./skills-api.ts";
import type { Review } from "./reviews.ts";
import { clientTimezone } from "./timezone.ts";

export const API_VERSION = 1;
const WEBHOOK_MAX_BYTES = 256 * 1024;
const BODY_MAX_BYTES = 256 * 1024;

export interface StatusView {
	api: number;
	/** The front session's current conversation. It changes when the conversation is replaced. */
	sessionId: string;
	/** The assistant is in the middle of a turn. */
	busy: boolean;
	runningTasks: number;
	/** Id of the newest entry of the conversation history. */
	lastMessageId: number;
	/** Messages held back until quiet hours end or a channel takes them. */
	heldMessages: number;
	browser: { enabled: boolean; liveView: boolean; control: BrowserView["control"] };
	time: string;
}

/** Why the conversation could not be replaced just now. One value per cause; clients may rely on them. */
export type NewSessionRefusal = "turn_in_progress" | "task_starting" | "rotation_in_progress" | "nothing_to_hand_off";

const REFUSAL_REASONS: Record<NewSessionRefusal, string> = {
	turn_in_progress: "The assistant is in the middle of a reply.",
	task_starting: "A task is being started, or a message to a task is being handled, right now. Try again in a moment.",
	rotation_in_progress: "A new conversation is already being started.",
	nothing_to_hand_off: "Nothing has been said in this conversation yet.",
};

/** What the API needs from the daemon. */
export interface ApiDeps {
	token: string;
	/** Web origins whose pages may call the API. A request from any other page is refused. */
	allowedOrigins: readonly string[];
	/** Answers a request for a file of the web app, undefined when there is none. Absent when no app is served. */
	appFiles?: (request: Request) => Response | undefined;
	status(): StatusView;
	messages(options: { limit: number; before?: number; after?: number }): { entries: MessageView[]; hasMore: boolean };
	/** Records what the user wrote and hands it to the assistant. */
	sendUserMessage(text: string, timezone?: string): MessageView;
	tasks(): TaskView[];
	task(id: string): TaskDetail | undefined;
	/** A published download, scoped to the person and the task. */
	taskArtifact?(taskId: string, artifactId: string): Response | undefined;
	cancelTask(id: string): Promise<boolean>;
	/** A page of a task's conversation. Undefined when there is no such task. */
	taskConversation(id: string, options: { limit: number; before?: number; after?: number }): { task: TaskView; live: boolean; entries: TaskEntryView[]; hasMore: boolean } | undefined;
	/** The person's own words to a task: they answer its question, steer it, or reopen it. */
	talkToTask(id: string, text: string, expectedQuestionId?: string | null): Promise<TalkResult>;
	/**
	 * The review of a finished task (M22), with the record of its steps. Undefined when there is no
	 * such task, null when the task was not reviewed. Absent: no review route.
	 */
	taskReview?(id: string): Review | null | undefined;
	triggers(): TriggerView[];
	/** Creates or replaces a trigger. Throws TriggerError when the input is not valid. */
	setTrigger(input: TriggerInput): { view: TriggerView; secret?: string };
	removeTrigger(name: string): boolean;
	fireTrigger(name: string): Promise<string>;
	fireWebhook(name: string, secret: string, payload: string): Promise<string>;
	notes(): { version: number; text: string };
	browser(): BrowserView;
	/** The user takes the browser over, or hands it back. Undefined when there is no browser. */
	takeOverBrowser(): BrowserView | undefined;
	handBackBrowser(): BrowserView | undefined;
	/** Earlier conversations as their handoffs summarised them, newest first. */
	conversations(): ConversationView[];
	/** Searches the conversation the person had: the front sessions' summaries and what was said in them. */
	searchMemory(query: string, limit: number): Promise<MemoryHitView[]>;
	/** The raw messages behind a pointer. Undefined when the session is not known. */
	readMemory(session: string, from: number, to: number): { session: string; messages: Array<{ n: number; role: string; text: string; at: string }> } | undefined;
	/** Replaces the conversation now, or says why that is not possible at the moment. */
	newSession(): Promise<{ title: string } | { refused: NewSessionRefusal }>;
	/** The settings the app can change. Absent: no settings routes. */
	settings?: SettingsApiDeps;
	/** Speech to text. Absent: no voice routes. */
	voice?: VoiceApiDeps;
	/** The follow-ups: list, end, delete, check now. Absent: no follow-up routes. */
	followups?: FollowupApiDeps;
	/** Connectors (MCP servers the person connects) and the GitHub CLI's status. Absent: no connector routes. */
	connectors?: ConnectorApiDeps;
	/** Skills: list, read, delete. Absent: no skill routes. */
	skills?: SkillsApiDeps;
}

/** A page in a browser names itself in Origin. Other programs send none. */
export function originAllowed(request: Request, allowedOrigins: readonly string[]): boolean {
	const origin = request.headers.get("origin");
	return !origin || allowedOrigins.includes(origin) || sameOrigin(origin, request);
}

/**
 * The page was loaded from the address this request goes to: the app the daemon serves.
 * A browser sets Host from the address it connects to and Origin from the page, and a
 * page can set neither, so a page on another site always names a host other than the
 * one in Host. A program can send both, but a program needs no Origin to get in.
 * A site that rebinds its own name to this machine passes, as it would anywhere: the
 * token, which such a page does not have, still guards everything.
 */
export function sameOrigin(origin: string, request: Request): boolean {
	const host = requestHost(request);
	if (!host) return false;
	let page: URL;
	try {
		page = new URL(origin);
	} catch {
		return false;
	}
	if ((page.protocol !== "http:" && page.protocol !== "https:") || page.origin !== origin) return false;
	try {
		// The same scheme on both sides, so that a port left out means the same default port.
		return new URL(`${page.protocol}//${host}`).host === page.host;
	} catch {
		return false;
	}
}

const fail = (message: string) => ({ error: message });

function wholeNumber(raw: string | undefined): number | undefined {
	if (raw === undefined || raw === "") return undefined;
	const value = Number(raw);
	return Number.isInteger(value) && value >= 0 ? value : Number.NaN;
}

/** Provided by the live HTTP transport; direct API fixtures need not set it. */
type ApiEnvironment = { Bindings: { setIdleTimeout?: (seconds: number) => void } };

export function createApi(deps: ApiDeps): Hono<ApiEnvironment> {
	const app = new Hono<ApiEnvironment>();

	// The web app's files hold no secret, and a browser cannot send a header on a page
	// load, so they are served without the token. The API and the webhooks come first.
	const appFiles = deps.appFiles;
	if (appFiles) {
		app.use("*", async (c, next) => {
			const path = c.req.path;
			if ((c.req.method !== "GET" && c.req.method !== "HEAD") || path === "/api/v1" || path.startsWith("/api/v1/") || path.startsWith("/hooks/") || path === "/oauth/callback") return next();
			return appFiles(c.req.raw) ?? c.text("not found", 404);
		});
	}

	// Webhooks carry their own secret and are called by other programs, not by the user.
	app.post("/hooks/:name", bodyLimit({ maxSize: WEBHOOK_MAX_BYTES, onError: (c) => c.text("payload too large", 413) }), async (c) => {
		const name = c.req.param("name");
		if (!/^[a-z0-9-]+$/.test(name)) return c.text("not found", 404);
		const bearer = c.req.header("authorization");
		const secret = bearer?.startsWith("Bearer ") ? bearer.slice("Bearer ".length) : (c.req.query("token") ?? "");
		const outcome = await deps.fireWebhook(name, secret, await c.req.text());
		// A wrong name and a wrong secret look the same from outside.
		if (outcome === "refused") return c.text("not found", 404);
		return c.json({ outcome }, outcome === "started" ? 202 : 200);
	});
	app.all("/hooks/:name", (c) => c.text("method not allowed", 405));
	// A browser returning from a connector's sign-in carries the flow's state, not the token.
	if (deps.connectors) mountOAuthCallback(app, deps.connectors);

	// Everything else belongs to the user. A page from an unknown site is turned away
	// before the token is even looked at, so a web page cannot probe a daemon on localhost.
	const guarded = new Hono<ApiEnvironment>();
	guarded.use("*", async (c, next) => {
		if (!originAllowed(c.req.raw, deps.allowedOrigins)) return c.json(fail("this origin is not allowed"), 403);
		return next();
	});
	guarded.use(
		"*",
		cors({
			origin: (origin) => (deps.allowedOrigins.includes(origin) ? origin : null),
			allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
			allowHeaders: ["authorization", "content-type"],
		}),
	);
	guarded.use("*", bearerAuth({ token: deps.token, noAuthenticationHeader: { message: fail("unauthorized") }, invalidToken: { message: fail("unauthorized") } }));
	const generalLimit = bodyLimit({ maxSize: BODY_MAX_BYTES, onError: (c) => c.json(fail("the request is too large"), 413) });
	// A recording has a larger limit of its own, set on its route.
	guarded.use("*", (c, next) => (deps.voice && c.req.path === VOICE_TRANSCRIPTIONS_PATH ? next() : generalLimit(c, next)));

	const api = new Hono<ApiEnvironment>();

	api.get("/status", (c) => c.json(deps.status()));

	api.get("/messages", (c) => {
		const limit = wholeNumber(c.req.query("limit")) ?? 50;
		const before = wholeNumber(c.req.query("before"));
		const after = wholeNumber(c.req.query("after"));
		if ([limit, before, after].some((value) => Number.isNaN(value)) || limit < 1) return c.json(fail("limit, before and after must be whole numbers"), 400);
		if (before !== undefined && after !== undefined) return c.json(fail("give before or after, not both"), 400);
		const page = deps.messages({ limit, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
		return c.json({ messages: page.entries, hasMore: page.hasMore });
	});

	api.post("/messages", async (c) => {
		const body = (await c.req.json().catch(() => undefined)) as { text?: unknown; timezone?: unknown } | undefined;
		if (typeof body?.text !== "string" || body.text.trim() === "") return c.json(fail('send {"text": "..."}'), 400);
		// The reply arrives over the WebSocket and in the history, not in this answer.
		return c.json({ message: deps.sendUserMessage(body.text, clientTimezone(body.timezone)) }, 202);
	});

	api.get("/tasks", (c) => c.json({ tasks: deps.tasks() }));
	api.get("/tasks/:id", (c) => {
		const task = deps.task(c.req.param("id"));
		return task ? c.json({ task }) : c.json(fail("there is no such task"), 404);
	});
	api.get("/tasks/:id/artifacts/:artifactId", (c) => {
		return deps.taskArtifact?.(c.req.param("id"), c.req.param("artifactId")) ?? c.json(fail("there is no such task artifact"), 404);
	});
	api.get("/tasks/:id/messages", (c) => {
		const limit = wholeNumber(c.req.query("limit")) ?? 50;
		const before = wholeNumber(c.req.query("before"));
		const after = wholeNumber(c.req.query("after"));
		if ([limit, before, after].some((value) => Number.isNaN(value)) || limit < 1) return c.json(fail("limit, before and after must be whole numbers"), 400);
		if (before !== undefined && after !== undefined) return c.json(fail("give before or after, not both"), 400);
		const page = deps.taskConversation(c.req.param("id"), { limit, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) });
		return page ? c.json(page) : c.json(fail("there is no such task"), 404);
	});
	const postTaskText = async (c: Context, id: string, expectedQuestionId?: string | null) => {
		const body = (await c.req.json().catch(() => undefined)) as { text?: unknown } | undefined;
		if (typeof body?.text !== "string" || body.text.trim() === "") return c.json(fail('send {"text": "..."}'), 400);
		const result = await deps.talkToTask(id, body.text, expectedQuestionId);
		if ("outcome" in result) return c.json({ delivered: true, ...result }, 202);
		const refusal = { delivered: false, code: result.refused, reason: TALK_REFUSAL_REASONS[result.refused] };
		return result.refused === "unknown_task" ? c.json({ ...fail("there is no such task"), ...refusal }, 404) : c.json(refusal, 409);
	};
	api.post("/tasks/:id/messages", (c) => postTaskText(c, c.req.param("id")));
	api.post("/tasks/:id/continue", (c) => postTaskText(c, c.req.param("id"), null));
	api.post("/tasks/:id/questions/:questionId/answer", (c) => postTaskText(c, c.req.param("id"), c.req.param("questionId")));
	api.get("/tasks/:id/review", (c) => {
		const review = deps.taskReview?.(c.req.param("id"));
		return review === undefined ? c.json(fail("there is no such task"), 404) : c.json({ review });
	});
	api.post("/tasks/:id/cancel", async (c) => {
		const id = c.req.param("id");
		if (!deps.task(id)) return c.json(fail("there is no such task"), 404);
		return c.json({ cancelled: await deps.cancelTask(id) });
	});

	api.get("/triggers", (c) => c.json({ triggers: deps.triggers() }));
	api.put("/triggers/:name", async (c) => {
		const body = (await c.req.json().catch(() => undefined)) as Record<string, unknown> | undefined;
		if (!body || typeof body !== "object") return c.json(fail("send a JSON object"), 400);
		const { kind, schedule, timezone, brief, title, minIntervalMinutes } = body;
		if (kind !== "cron" && kind !== "at" && kind !== "webhook") return c.json(fail('kind must be "cron", "at" or "webhook"'), 400);
		if (typeof brief !== "string" || brief.trim() === "") return c.json(fail("brief must say what the background session should do"), 400);
		if (schedule !== undefined && typeof schedule !== "string") return c.json(fail("schedule must be text"), 400);
		if (timezone !== undefined && typeof timezone !== "string") return c.json(fail("timezone must be an IANA timezone name"), 400);
		if (title !== undefined && title !== null && typeof title !== "string") return c.json(fail("title must be text"), 400);
		if (minIntervalMinutes !== undefined && (typeof minIntervalMinutes !== "number" || !(minIntervalMinutes >= 0))) {
			return c.json(fail("minIntervalMinutes must be a number of at least 0"), 400);
		}
		try {
			const { view, secret } = deps.setTrigger({
				name: c.req.param("name"),
				kind,
				brief,
				...(schedule !== undefined ? { schedule } : {}),
				...(typeof timezone === "string" ? { timezone } : {}),
				...(typeof title === "string" ? { title } : {}),
				...(minIntervalMinutes !== undefined ? { minIntervalS: Math.round(minIntervalMinutes * 60) } : {}),
			});
			// The secret of a webhook is shown to its owner here and nowhere else.
			return c.json({ trigger: view, ...(secret ? { secret, path: `/hooks/${view.name}` } : {}) });
		} catch (error) {
			if (error instanceof TriggerError) return c.json(fail(error.message), 400);
			throw error;
		}
	});
	api.delete("/triggers/:name", (c) => (deps.removeTrigger(c.req.param("name")) ? c.json({ removed: true }) : c.json(fail("there is no such trigger"), 404)));
	api.post("/triggers/:name/fire", async (c) => {
		const outcome = await deps.fireTrigger(c.req.param("name"));
		return outcome === "unknown trigger" ? c.json(fail("there is no such trigger"), 404) : c.json({ outcome });
	});

	api.get("/notes", (c) => c.json(deps.notes()));
	api.get("/browser", (c) => c.json(deps.browser()));
	api.post("/browser/takeover", (c) => {
		const browser = deps.takeOverBrowser();
		return browser ? c.json({ browser }) : c.json(fail("the browser is not turned on"), 409);
	});
	api.post("/browser/handback", (c) => {
		const browser = deps.handBackBrowser();
		return browser ? c.json({ browser }) : c.json(fail("the browser is not turned on"), 409);
	});

	api.get("/memory/conversations", (c) => c.json({ conversations: deps.conversations() }));
	api.get("/memory/search", async (c) => {
		const query = (c.req.query("q") ?? "").trim();
		const limit = wholeNumber(c.req.query("limit")) ?? 8;
		if (!query || query.length > 500) return c.json(fail("q must hold 1 to 500 characters"), 400);
		if (Number.isNaN(limit) || limit < 1 || limit > 30) return c.json(fail("limit must be a whole number from 1 to 30"), 400);
		// No bytes are sent while a cold local index downloads its model. Only this
		// authenticated, validated request may wait longer than the transport default.
		c.env?.setIdleTimeout?.(HISTORY_SEARCH_IDLE_SECONDS);
		return c.json({ results: await deps.searchMemory(query, limit) });
	});
	api.get("/memory/messages", (c) => {
		const session = (c.req.query("session") ?? "").trim();
		const from = wholeNumber(c.req.query("from"));
		const to = wholeNumber(c.req.query("to")) ?? from;
		if (!session || from === undefined || to === undefined || Number.isNaN(from) || Number.isNaN(to) || from < 1 || to < from) {
			return c.json(fail("give session, from and optionally to, as in the pointer m<from> to m<to>"), 400);
		}
		const range = deps.readMemory(session, from, to);
		return range ? c.json(range) : c.json(fail("there is no such conversation"), 404);
	});

	api.post("/session/new", async (c) => {
		const outcome = await deps.newSession();
		if ("refused" in outcome) return c.json({ started: false, code: outcome.refused, reason: REFUSAL_REASONS[outcome.refused] }, 409);
		return c.json({ started: true, previous: outcome.title });
	});

	if (deps.settings) mountSettingsRoutes(api, deps.settings);
	if (deps.voice) mountVoiceRoutes(api, deps.voice);
	if (deps.followups) mountFollowupRoutes(api, deps.followups);
	if (deps.connectors) mountConnectorRoutes(api, deps.connectors);
	if (deps.skills) mountSkillRoutes(api, deps.skills);

	guarded.route("/api/v1", api);
	// A plain request to the root reaches the address the WebSocket lives at.
	guarded.all("/", (c) => c.text("expected a WebSocket upgrade", 426));
	guarded.notFound((c) => c.json(fail("not found"), 404));
	app.route("/", guarded);

	app.onError((error, c) => {
		// A refusal by a middleware (no token, a wrong one) already carries its answer.
		if (error instanceof HTTPException) return error.getResponse();
		return c.json(fail(error instanceof Error ? error.message : String(error)), 500);
	});
	return app;
}
