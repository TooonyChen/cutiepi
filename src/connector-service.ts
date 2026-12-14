// The connectors of a running daemon: the store, the token store, the daemon's own check of each
// connector (state and tools), the sign-in flows, the sessions that use them, and the view the
// API returns. A change takes effect without a restart: running background tasks are brought up
// to date at once (connector-sessions.ts), follow-up checks started afterwards use the new list,
// and the connector is checked again.

import { join } from "node:path";
import { ConnectorAuthStore } from "./connector-auth.ts";
import { type CheckResult, type ConnectorTool, checkConnector, isReadOnly } from "./connector-client.ts";
import { ConnectorSignIn, SIGN_IN_REASONS, type SignInRefusal, type SignInStarted } from "./connector-oauth.ts";
import { CONNECTOR_PRESETS, type ConnectorPreset } from "./connector-presets.ts";
import { ConnectorSessions } from "./connector-sessions.ts";
import { ConnectorError, ConnectorStore, connectorSecrets, type StoredConnector, toolPrefix, usesOAuth } from "./connectors.ts";
import { type GithubStatus, githubStatus } from "./gh-status.ts";

export type ConnectorState = "off" | "connecting" | "connected" | "needs_sign_in" | "error";

export interface ConnectorToolView {
	name: string;
	/** The name a session calls it by. */
	callName: string;
	title?: string;
	description: string;
	/** The server's annotations, as it sent them. */
	annotations: Record<string, boolean | string | undefined>;
	/** The server marks it read-only (readOnlyHint true, destructiveHint not true). Its claim, not checked. */
	readOnly: boolean;
	/** A call is an outward step in a background task: it needs the person's own words. */
	outward: boolean;
	/** The follow-up checker gets it. */
	checker: boolean;
}

export interface ConnectorView {
	name: string;
	title: string;
	kind: "remote" | "local";
	url?: string;
	headers?: Array<{ name: string; set: true }>;
	oauth?: { clientId?: string; clientSecretSet: boolean; scope?: string; callbackPort?: number };
	command?: string;
	args?: string[];
	env?: Array<{ name: string; set: true }>;
	enabled: boolean;
	sessions: { background: boolean; checker: boolean; front: false };
	outward: "annotations" | "all";
	state: ConnectorState;
	/** Why it is in `error` or `needs_sign_in`, in one line. */
	reason?: string;
	checkedAt?: string;
	/** Whether it signs in with OAuth (a remote connector without an Authorization header). */
	usesOAuth: boolean;
	/** Whether tokens are stored for it. */
	signedIn: boolean;
	/** The sign-in in progress, if any. */
	signIn?: { redirectUrl: string; expiresAt: string };
	toolCount: number;
	tools: ConnectorToolView[];
	createdAt: string;
	updatedAt: string;
}

interface Status {
	state: ConnectorState;
	reason?: string;
	tools?: ConnectorTool[];
	checkedAt?: string;
	/** Counts checks, so an older one that ends late does not overwrite a newer one. */
	generation: number;
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string; field: string };

export interface ConnectorsDeps {
	dataDir: string;
	logsDir: string;
	/** Where a local server runs, and the cwd of the daemon's checks. */
	workspaceDir: string;
	/** The daemon's own OAuth callback address (CUTIEPI_OAUTH_REDIRECT_URL), when set. */
	redirectUrl?: string;
	/** Where the `gh` program is. */
	gh?: string;
	/** Something a client shows changed. */
	changed: () => void;
	log: (line: string) => void;
	/** Replaces the check (tests). */
	check?: typeof checkConnector;
}

export class Connectors {
	readonly store: ConnectorStore;
	readonly auth: ConnectorAuthStore;
	readonly sessions: ConnectorSessions;
	readonly signIn: ConnectorSignIn;
	private readonly status = new Map<string, Status>();
	private stopped = false;

	constructor(private readonly deps: ConnectorsDeps) {
		this.store = new ConnectorStore(join(deps.dataDir, "connectors.json"), deps.log);
		this.auth = new ConnectorAuthStore(join(deps.dataDir, "connectors-auth.json"), deps.log);
		this.sessions = new ConnectorSessions({
			connectors: () => this.store.list(),
			toolsOf: (name) => this.status.get(name)?.tools,
			auth: this.auth,
			logPath: join(deps.logsDir, "mcp.log"),
		});
		this.signIn = new ConnectorSignIn({
			auth: this.auth,
			connector: (name) => this.store.get(name),
			...(deps.redirectUrl ? { redirectUrl: deps.redirectUrl } : {}),
			signedIn: (name) => {
				// A running task reconnects at its next turn (Pi notices the new tokens); the list is checked now.
				void this.check(name);
			},
			changed: () => deps.changed(),
			redact: (text) => this.redact(text),
			log: deps.log,
		});
		this.store.onChange(() => {
			this.sessions.sync();
			deps.changed();
		});
	}

	/** Checks every enabled connector once, at start. */
	start(): void {
		for (const connector of this.store.list()) void this.check(connector.name);
	}

	/** Every secret the connectors hold: header and environment values, client secrets, tokens. */
	secrets(): string[] {
		return [...this.store.list().flatMap(connectorSecrets), ...this.auth.secrets()];
	}

	redact(text: string): string {
		let out = text;
		for (const secret of this.secrets()) if (secret.length >= 4) out = out.split(secret).join("[redacted]");
		return out;
	}

	/** Checks a connector again: whether it answers, needs a sign-in, or fails, and its tools. */
	async check(name: string): Promise<void> {
		const connector = this.store.get(name);
		const previous = this.status.get(name);
		const generation = (previous?.generation ?? 0) + 1;
		if (!connector) {
			this.status.delete(name);
			return;
		}
		if (!connector.enabled) {
			this.status.set(name, { state: "off", generation, ...(previous?.tools ? { tools: previous.tools } : {}) });
			this.deps.changed();
			return;
		}
		this.status.set(name, { state: "connecting", generation, ...(previous?.tools ? { tools: previous.tools } : {}) });
		this.deps.changed();
		let result: CheckResult;
		try {
			result = await (this.deps.check ?? checkConnector)(connector, { auth: this.auth, cwd: this.deps.workspaceDir });
		} catch (error) {
			result = { state: "error", reason: error instanceof Error ? error.message : String(error) };
		}
		if (this.stopped || this.status.get(name)?.generation !== generation) return;
		const checkedAt = new Date().toISOString();
		if (result.state === "connected") this.status.set(name, { state: "connected", tools: result.tools, checkedAt, generation });
		else {
			const reason = this.redact(result.reason);
			this.status.set(name, { state: result.state, reason, checkedAt, generation, ...(previous?.tools ? { tools: previous.tools } : {}) });
			this.deps.log(`connectors: ${name} ${result.state === "needs_sign_in" ? "needs a sign-in" : `failed its check: ${reason}`}`);
		}
		this.deps.changed();
	}

	view(connector: StoredConnector): ConnectorView {
		const status = this.status.get(connector.name);
		const tools = (status?.tools ?? []).map((tool) => {
			const outward = connector.outward === "all" || !isReadOnly(tool.annotations);
			return {
				name: tool.name,
				callName: `${toolPrefix(connector.name)}${tool.name}`,
				...(tool.title ? { title: tool.title } : {}),
				description: tool.description,
				annotations: { ...tool.annotations } as Record<string, boolean | string | undefined>,
				readOnly: tool.readOnly,
				outward,
				checker: connector.checker && connector.enabled && !outward,
			};
		});
		const oauth = connector.oauth;
		const pending = this.signIn.pending(connector.name);
		return {
			name: connector.name,
			title: connector.title,
			kind: connector.kind,
			...(connector.url ? { url: connector.url } : {}),
			...(connector.kind === "remote" ? { headers: Object.keys(connector.headers ?? {}).map((name) => ({ name, set: true as const })) } : {}),
			...(connector.kind === "remote"
				? { oauth: { ...(oauth?.clientId ? { clientId: oauth.clientId } : {}), clientSecretSet: Boolean(oauth?.clientSecret), ...(oauth?.scope ? { scope: oauth.scope } : {}), ...(oauth?.callbackPort ? { callbackPort: oauth.callbackPort } : {}) } }
				: {}),
			...(connector.command ? { command: connector.command, args: connector.args ?? [], env: Object.keys(connector.env ?? {}).map((name) => ({ name, set: true as const })) } : {}),
			enabled: connector.enabled,
			sessions: { background: connector.background, checker: connector.checker, front: false },
			outward: connector.outward,
			state: connector.enabled ? (status?.state ?? "connecting") : "off",
			...(connector.enabled && status?.reason ? { reason: status.reason } : {}),
			...(status?.checkedAt ? { checkedAt: status.checkedAt } : {}),
			usesOAuth: usesOAuth(connector),
			signedIn: connector.kind === "remote" && connector.url ? this.auth.signedIn(connector.name, connector.url) : false,
			...(pending ? { signIn: pending } : {}),
			toolCount: tools.length,
			tools,
			createdAt: connector.createdAt,
			updatedAt: connector.updatedAt,
		};
	}

	list(): { connectors: ConnectorView[]; presets: readonly ConnectorPreset[] } {
		return { connectors: this.store.list().map((connector) => this.view(connector)), presets: CONNECTOR_PRESETS };
	}

	get(name: string): ConnectorView | undefined {
		const connector = this.store.get(name);
		return connector ? this.view(connector) : undefined;
	}

	add(body: unknown): Outcome<ConnectorView> {
		try {
			const connector = this.store.add(body);
			void this.check(connector.name);
			return { ok: true, value: this.view(connector) };
		} catch (error) {
			if (error instanceof ConnectorError) return { ok: false, error: error.message, field: error.field };
			throw error;
		}
	}

	change(name: string, body: unknown): Outcome<ConnectorView> | undefined {
		const before = this.store.get(name);
		if (!before) return undefined;
		try {
			const connector = this.store.change(name, body);
			if (!connector) return undefined;
			// Tokens belong to a server name and URL: a new URL needs a new sign-in, and the old tokens are forgotten.
			if (before.url && before.url !== connector.url) {
				this.signIn.cancel(name);
				this.auth.remove(name, before.url);
			}
			void this.check(name);
			return { ok: true, value: this.view(connector) };
		} catch (error) {
			if (error instanceof ConnectorError) return { ok: false, error: error.message, field: error.field };
			throw error;
		}
	}

	remove(name: string): boolean {
		this.signIn.cancel(name);
		const removed = this.store.remove(name);
		if (removed) {
			this.auth.removeAll(name);
			this.status.delete(name);
		}
		return removed;
	}

	async reconnect(name: string): Promise<ConnectorView | undefined> {
		if (!this.store.get(name)) return undefined;
		this.sessions.reconnect(name);
		await this.check(name);
		return this.get(name);
	}

	async startSignIn(name: string): Promise<SignInStarted | { signedIn: true } | { refused: SignInRefusal; reason: string; detail?: string }> {
		const outcome = await this.signIn.start(name);
		return "refused" in outcome ? { ...outcome, reason: SIGN_IN_REASONS[outcome.refused] } : outcome;
	}

	async completeSignIn(name: string, url: unknown): Promise<{ connector: ConnectorView } | { refused: SignInRefusal; reason: string; detail?: string }> {
		const outcome = await this.signIn.complete(name, url);
		if ("refused" in outcome) return { ...outcome, reason: SIGN_IN_REASONS[outcome.refused] };
		await this.check(name);
		return { connector: this.view(this.store.get(name) as StoredConnector) };
	}

	/** Forgets the connector's tokens and the client it registered. Running tasks reconnect and then need a sign-in. */
	async signOut(name: string): Promise<ConnectorView | undefined> {
		const connector = this.store.get(name);
		if (!connector) return undefined;
		this.signIn.cancel(name);
		if (connector.url) this.auth.remove(name, connector.url);
		this.sessions.reconnect(name);
		await this.check(name);
		return this.get(name);
	}

	github(): Promise<GithubStatus> {
		return githubStatus(this.deps.gh);
	}

	stop(): void {
		this.stopped = true;
		this.signIn.stop();
	}
}
