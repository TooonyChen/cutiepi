// Connectors: MCP servers the person connects from the app. The store is
// <dataDir>/connectors.json, readable by the owner only and replaced in one step, like the
// settings. Header and environment values and an OAuth client secret are secrets: they go in
// and never come back out, so the view only says whether each is set. This module checks the
// shape of what the API sends; it does not connect to anything. No Pi imports here.

import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** remote: a Streamable HTTP server at a URL. local: a program started on the daemon's machine, as the daemon's user. */
export type ConnectorKind = "remote" | "local";

/**
 * Which tools of a connector count as outward steps. `annotations`: every tool the server does not
 * annotate as read-only. `all`: every tool, also those it annotates as read-only (for a server
 * whose annotations are not trusted). There is no setting in the other direction.
 */
export type OutwardRule = "annotations" | "all";

export interface ConnectorOAuth {
	/** A client registered with the provider. Without it, sign-in registers a client (dynamic client registration). */
	clientId?: string;
	clientSecret?: string;
	/** Scopes to ask for, separated by spaces. Without it, those the server advertises. */
	scope?: string;
	/** A fixed port for the loopback redirect URI `http://127.0.0.1:<port>/callback`, for a client registered with that URI. */
	callbackPort?: number;
}

export interface StoredConnector {
	name: string;
	title: string;
	kind: ConnectorKind;
	url?: string;
	/** Header name to value. The values are secrets. */
	headers?: Record<string, string>;
	oauth?: ConnectorOAuth;
	command?: string;
	args?: string[];
	/** Variable name to value. The values are secrets. */
	env?: Record<string, string>;
	enabled: boolean;
	/** Background tasks get the connector's tools. */
	background: boolean;
	/** The follow-up checker gets the tools the server annotates as read-only. */
	checker: boolean;
	outward: OutwardRule;
	createdAt: string;
	updatedAt: string;
}

/** A name another part of the daemon uses for its own MCP server. */
export const RESERVED_NAMES = ["browser"];
export const NAME_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const NAME_MAX = 32;
const TITLE_MAX = 60;
const URL_MAX = 2048;
const HEADERS_MAX = 20;
const HEADER_VALUE_MAX = 8192;
const COMMAND_MAX = 1024;
const ARGS_MAX = 64;
const ARG_MAX = 4096;
const ENV_MAX = 50;
const ENV_VALUE_MAX = 8192;
const SCOPE_MAX = 1024;
const CLIENT_FIELD_MAX = 2048;
export const CONNECTORS_MAX = 50;

/** The name of a connector's tools as Pi registers them: `mcp__<name with - as _>__<tool>`. */
export const toolPrefix = (name: string) => `mcp__${name.replace(/-/g, "_")}__`;

export class ConnectorError extends Error {
	constructor(
		message: string,
		readonly field: string,
	) {
		super(message);
	}
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const fail = (field: string, message: string): never => {
	throw new ConnectorError(message, field);
};
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Control characters other than a tab never belong in a header, an argument or a variable. */
const hasControl = (value: string) => /[\u0000-\u0008\u000a-\u001f\u007f]/.test(value);

function text(raw: unknown, field: string, max: number, options: { allowEmpty?: boolean } = {}): string {
	if (typeof raw !== "string") return fail(field, `${field} must be text`);
	const value = raw.trim();
	if (!value && !options.allowEmpty) return fail(field, `${field} must not be empty`);
	if (value.length > max) return fail(field, `${field} may hold at most ${max} characters`);
	if (hasControl(value)) return fail(field, `${field} must be one line without control characters`);
	return value;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** https, or http to this machine only: header values and tokens must not cross a network in the clear. */
export function checkUrl(raw: unknown, field = "url"): string {
	const value = text(raw, field, URL_MAX);
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return fail(field, `${field} is not a URL`);
	}
	if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
		return fail(field, `${field} must use https (http only for localhost or 127.0.0.1)`);
	}
	if (url.username || url.password) return fail(field, `${field} must not carry a user name or password; use a header`);
	if (url.hash) return fail(field, `${field} must not have a fragment`);
	// The URL is shown in the app and may appear in a log or an error; a key in it would be too.
	if (url.search) return fail(field, `${field} must not carry a query string (the part after "?"): the address is shown and logged as it is. Send a key in a header instead`);
	return url.href;
}

/** Applies a change to a map of secrets: text sets, null removes, absent keeps. */
function secretMap(
	current: Record<string, string> | undefined,
	raw: unknown,
	field: string,
	limits: { name: RegExp; nameHint: string; count: number; value: number },
): Record<string, string> | undefined {
	if (raw === undefined) return current;
	if (raw === null) return undefined;
	if (!isObject(raw)) return fail(field, `${field} must be an object of names to values`);
	const next: Record<string, string> = { ...(current ?? {}) };
	for (const [name, value] of Object.entries(raw)) {
		if (!limits.name.test(name)) return fail(`${field}.${name}`, `${name} is not a valid name: ${limits.nameHint}`);
		const existing = Object.keys(next).find((key) => key.toLowerCase() === name.toLowerCase() && key !== name);
		if (existing && field === "headers") delete next[existing];
		if (value === null) {
			delete next[name];
			continue;
		}
		if (typeof value !== "string" || value.length === 0) return fail(`${field}.${name}`, `the value of ${name} must be text, or null to remove it`);
		if (value.length > limits.value) return fail(`${field}.${name}`, `the value of ${name} may hold at most ${limits.value} characters`);
		if (hasControl(value)) return fail(`${field}.${name}`, `the value of ${name} must not hold control characters`);
		next[name] = value;
	}
	if (Object.keys(next).length > limits.count) return fail(field, `at most ${limits.count} entries`);
	return Object.keys(next).length > 0 ? next : undefined;
}

function oauthChange(current: ConnectorOAuth | undefined, raw: unknown): ConnectorOAuth | undefined {
	if (raw === undefined) return current;
	if (raw === null) return undefined;
	if (!isObject(raw)) return fail("oauth", "oauth must be an object, or null to remove it");
	const next: ConnectorOAuth = { ...(current ?? {}) };
	for (const key of Object.keys(raw)) {
		if (!["clientId", "clientSecret", "scope", "callbackPort"].includes(key)) fail(`oauth.${key}`, `oauth.${key} is not a known field`);
	}
	for (const key of ["clientId", "clientSecret", "scope"] as const) {
		const value = raw[key];
		if (value === undefined) continue;
		if (value === null) delete next[key];
		else next[key] = text(value, `oauth.${key}`, key === "scope" ? SCOPE_MAX : CLIENT_FIELD_MAX);
	}
	const port = raw.callbackPort;
	if (port === null) delete next.callbackPort;
	else if (port !== undefined) {
		if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) fail("oauth.callbackPort", "oauth.callbackPort must be a port from 1024 to 65535");
		next.callbackPort = port as number;
	}
	if (next.clientSecret && !next.clientId) fail("oauth.clientSecret", "a client secret needs the client id it belongs to");
	return Object.keys(next).length > 0 ? next : undefined;
}

const KNOWN_FIELDS = ["name", "title", "kind", "url", "headers", "oauth", "command", "args", "env", "enabled", "sessions", "outward"];

function sessionsChange(current: { background: boolean; checker: boolean }, raw: unknown): { background: boolean; checker: boolean } {
	if (raw === undefined) return current;
	if (!isObject(raw)) return fail("sessions", "sessions must be an object such as {\"background\": true, \"checker\": false}");
	const next = { ...current };
	for (const [key, value] of Object.entries(raw)) {
		if (key === "front") {
			// The front session stays thin: it gets no connector tools and delegates.
			if (value !== false) fail("sessions.front", "the front session gets no connector tools; it delegates to a background task");
			continue;
		}
		if (key !== "background" && key !== "checker") fail(`sessions.${key}`, `sessions.${key} is not a known session`);
		if (typeof value !== "boolean") fail(`sessions.${key}`, `sessions.${key} must be true or false`);
		next[key as "background" | "checker"] = value as boolean;
	}
	return next;
}

/** A new connector from what the API sent. Throws ConnectorError naming the first wrong field. */
export function connectorFromInput(raw: unknown, existing: readonly StoredConnector[], now: Date): StoredConnector {
	if (!isObject(raw)) return fail("", "send a JSON object with the connector");
	for (const key of Object.keys(raw)) if (!KNOWN_FIELDS.includes(key)) fail(key, `${key} is not a known field`);
	const name = text(raw.name, "name", NAME_MAX);
	if (!NAME_PATTERN.test(name)) fail("name", "name must be lowercase letters and digits, words joined by single hyphens, starting with a letter");
	if (RESERVED_NAMES.includes(name)) fail("name", `${name} is used by the daemon itself`);
	if (existing.some((connector) => connector.name === name)) fail("name", `there is a connector named ${name} already`);
	if (existing.length >= CONNECTORS_MAX) fail("", `at most ${CONNECTORS_MAX} connectors`);
	const kind = raw.kind;
	if (kind !== "remote" && kind !== "local") return fail("kind", 'kind must be "remote" or "local"');
	const at = now.toISOString();
	const base: StoredConnector = {
		name,
		title: raw.title === undefined ? name : text(raw.title, "title", TITLE_MAX),
		kind,
		enabled: true,
		background: true,
		checker: false,
		outward: "annotations",
		createdAt: at,
		updatedAt: at,
	};
	if (kind === "remote") {
		if (raw.url === undefined) fail("url", "a remote connector needs a url");
		if (raw.command !== undefined || raw.args !== undefined || raw.env !== undefined) fail("command", "command, args and env belong to a local connector");
	} else {
		if (raw.command === undefined) fail("command", "a local connector needs a command");
		if (raw.url !== undefined || raw.headers !== undefined || raw.oauth !== undefined) fail("url", "url, headers and oauth belong to a remote connector");
	}
	const { name: _name, kind: _kind, ...change } = raw;
	return applyChange(base, change, now, true);
}

/** A connector with a change from the API applied. Throws ConnectorError naming the first wrong field. */
export function changeConnector(current: StoredConnector, raw: unknown, now: Date): StoredConnector {
	if (!isObject(raw)) return fail("", "send a JSON object with the fields to change");
	for (const key of Object.keys(raw)) if (!KNOWN_FIELDS.includes(key)) fail(key, `${key} is not a known field`);
	if (raw.name !== undefined && raw.name !== current.name) fail("name", "the name cannot change; remove the connector and add it again");
	if (raw.kind !== undefined && raw.kind !== current.kind) fail("kind", "the kind cannot change; remove the connector and add it again");
	const { name: _name, kind: _kind, ...change } = raw;
	return applyChange(current, change, now, false);
}

function applyChange(current: StoredConnector, raw: Record<string, unknown>, now: Date, creating: boolean): StoredConnector {
	const next: StoredConnector = { ...current, updatedAt: now.toISOString() };
	if (raw.title !== undefined) next.title = text(raw.title, "title", TITLE_MAX);
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean") fail("enabled", "enabled must be true or false");
		next.enabled = raw.enabled as boolean;
	}
	const sessions = sessionsChange({ background: current.background, checker: current.checker }, raw.sessions);
	next.background = sessions.background;
	next.checker = sessions.checker;
	if (raw.outward !== undefined) {
		if (raw.outward !== "annotations" && raw.outward !== "all") fail("outward", 'outward must be "annotations" or "all"');
		next.outward = raw.outward as OutwardRule;
	}
	if (current.kind === "remote") {
		for (const key of ["command", "args", "env"]) if (raw[key] !== undefined) fail(key, `${key} belongs to a local connector`);
		if (raw.url !== undefined) next.url = checkUrl(raw.url);
		const headers = secretMap(current.headers, raw.headers, "headers", { name: HEADER_NAME, nameHint: "letters, digits and - only", count: HEADERS_MAX, value: HEADER_VALUE_MAX });
		if (headers) next.headers = headers;
		else delete next.headers;
		const oauth = oauthChange(current.oauth, raw.oauth);
		if (oauth) next.oauth = oauth;
		else delete next.oauth;
	} else {
		for (const key of ["url", "headers", "oauth"]) if (raw[key] !== undefined) fail(key, `${key} belongs to a remote connector`);
		if (raw.command !== undefined) next.command = text(raw.command, "command", COMMAND_MAX);
		if (raw.args !== undefined) {
			if (!Array.isArray(raw.args) || raw.args.length > ARGS_MAX) fail("args", `args must be a list of at most ${ARGS_MAX} texts`);
			next.args = (raw.args as unknown[]).map((arg, index) => {
				if (typeof arg !== "string" || arg.length > ARG_MAX || hasControl(arg)) return fail(`args.${index}`, `args.${index} must be text of at most ${ARG_MAX} characters`);
				return arg;
			});
			if (next.args.length === 0) delete next.args;
		}
		const env = secretMap(current.env, raw.env, "env", { name: ENV_NAME, nameHint: "letters, digits and _, not starting with a digit", count: ENV_MAX, value: ENV_VALUE_MAX });
		if (env) next.env = env;
		else delete next.env;
	}
	if (creating && current.kind === "remote" && !next.url) fail("url", "a remote connector needs a url");
	return next;
}

/** Whether sign-in with OAuth applies: a remote connector without an Authorization header (Pi's rule). */
export const usesOAuth = (connector: StoredConnector) =>
	connector.kind === "remote" && !Object.keys(connector.headers ?? {}).some((name) => name.toLowerCase() === "authorization");

/** The values of a URL's query string: a connector saved before the URL had to be without one may hold a key there. */
function queryValues(url: string | undefined): string[] {
	try {
		return url ? [...new URL(url).searchParams.values()].filter(Boolean) : [];
	} catch {
		return [];
	}
}

/** Every secret value a connector holds, for redaction. */
export const connectorSecrets = (connector: StoredConnector): string[] => [
	...queryValues(connector.url),
	...Object.values(connector.headers ?? {}),
	...Object.values(connector.env ?? {}),
	...(connector.oauth?.clientSecret ? [connector.oauth.clientSecret] : []),
];

function cleanConnector(raw: unknown): StoredConnector | undefined {
	if (!isObject(raw) || typeof raw.name !== "string" || !NAME_PATTERN.test(raw.name)) return undefined;
	if (raw.kind !== "remote" && raw.kind !== "local") return undefined;
	const strings = (value: unknown) => (isObject(value) && Object.values(value).every((item) => typeof item === "string") ? (value as Record<string, string>) : undefined);
	const connector: StoredConnector = {
		name: raw.name,
		title: typeof raw.title === "string" ? raw.title : raw.name,
		kind: raw.kind,
		enabled: raw.enabled !== false,
		background: raw.background !== false,
		checker: raw.checker === true,
		outward: raw.outward === "all" ? "all" : "annotations",
		createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date(0).toISOString(),
		updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(0).toISOString(),
	};
	if (raw.kind === "remote") {
		if (typeof raw.url !== "string") return undefined;
		connector.url = raw.url;
		const headers = strings(raw.headers);
		if (headers) connector.headers = headers;
		if (isObject(raw.oauth)) {
			const oauth: ConnectorOAuth = {};
			for (const key of ["clientId", "clientSecret", "scope"] as const) if (typeof raw.oauth[key] === "string") oauth[key] = raw.oauth[key] as string;
			if (typeof raw.oauth.callbackPort === "number") oauth.callbackPort = raw.oauth.callbackPort;
			connector.oauth = oauth;
		}
	} else {
		if (typeof raw.command !== "string") return undefined;
		connector.command = raw.command;
		if (Array.isArray(raw.args) && raw.args.every((arg) => typeof arg === "string")) connector.args = raw.args as string[];
		const env = strings(raw.env);
		if (env) connector.env = env;
	}
	return connector;
}

/** The connectors file. A torn or hand-broken file is reported once and read as no connectors. */
export class ConnectorStore {
	private connectors: StoredConnector[];
	private readonly listeners = new Set<() => void>();

	constructor(
		private readonly file: string,
		private readonly log: (line: string) => void = () => {},
	) {
		this.connectors = this.read();
	}

	private read(): StoredConnector[] {
		if (!existsSync(this.file)) return [];
		try {
			const parsed = JSON.parse(readFileSync(this.file, "utf8")) as { connectors?: unknown };
			return Array.isArray(parsed.connectors) ? parsed.connectors.flatMap((raw) => cleanConnector(raw) ?? []) : [];
		} catch (error) {
			this.log(`connectors: ${this.file} could not be read (${error instanceof SyntaxError ? "not valid JSON" : "unreadable"}), so no connector is used until one is saved again`);
			return [];
		}
	}

	private write(): void {
		const temp = `${this.file}.${process.pid}.tmp`;
		writeFileSync(temp, `${JSON.stringify({ connectors: this.connectors }, null, "\t")}\n`, { mode: 0o600 });
		chmodSync(temp, 0o600);
		renameSync(temp, this.file);
		for (const listener of this.listeners) listener();
	}

	list(): StoredConnector[] {
		return this.connectors.map((connector) => ({ ...connector }));
	}

	get(name: string): StoredConnector | undefined {
		const found = this.connectors.find((connector) => connector.name === name);
		return found ? { ...found } : undefined;
	}

	add(raw: unknown, now = new Date()): StoredConnector {
		const connector = connectorFromInput(raw, this.connectors, now);
		this.connectors = [...this.connectors, connector];
		this.write();
		return { ...connector };
	}

	change(name: string, raw: unknown, now = new Date()): StoredConnector | undefined {
		const current = this.connectors.find((connector) => connector.name === name);
		if (!current) return undefined;
		const next = changeConnector(current, raw, now);
		this.connectors = this.connectors.map((connector) => (connector.name === name ? next : connector));
		this.write();
		return { ...next };
	}

	remove(name: string): boolean {
		const before = this.connectors.length;
		this.connectors = this.connectors.filter((connector) => connector.name !== name);
		if (this.connectors.length === before) return false;
		this.write();
		return true;
	}

	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
}
