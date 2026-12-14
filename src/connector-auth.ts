// Where the OAuth state of remote connectors lives: <dataDir>/connectors-auth.json, readable
// by the owner only and replaced in one step. Per connector name and URL it holds what Pi's MCP
// client keeps for a server: the client it registered, the tokens, and the verifier of a
// sign-in in progress. The same store serves the daemon's own sign-in and connection checks and
// Pi's connections in the sessions (passed as `credentials` to `createMcpExtension`), so a
// token refreshed by one is seen by the others. Tokens are secrets: nothing here is returned
// by a route or logged. No Pi imports here: the state's shape is pi-mcp's `McpOAuthState`,
// kept as plain data.

import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** pi-mcp's per-server OAuth state, as far as this store needs to know it. */
export interface StoredOAuthState {
	serverUrl: string;
	tokens?: { access_token: string; refresh_token?: string; [key: string]: unknown };
	clientInformation?: { client_id: string; client_secret?: string; [key: string]: unknown };
	[key: string]: unknown;
}

/** What pi-mcp's sign-in and auth provider need for one server: its state and a refresh lock. */
export interface ServerStateStore {
	load(): StoredOAuthState | undefined;
	save(state: StoredOAuthState): void;
	withRefreshLock<T>(fn: () => Promise<T>): Promise<T>;
}

const keyOf = (name: string, serverUrl: string) => `${name}|${new URL(serverUrl).href}`;

export class ConnectorAuthStore {
	private readonly locks = new Map<string, Promise<unknown>>();
	private readonly listeners = new Set<(name: string) => void>();

	constructor(
		private readonly file: string,
		private readonly log: (line: string) => void = () => {},
	) {}

	/** Only this process writes the file, so what was read or written last is current. */
	private cache: Record<string, StoredOAuthState> | undefined;

	private read(): Record<string, StoredOAuthState> {
		if (this.cache) return structuredClone(this.cache);
		let states: Record<string, StoredOAuthState> = {};
		if (existsSync(this.file)) {
			try {
				const parsed: unknown = JSON.parse(readFileSync(this.file, "utf8"));
				if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) states = parsed as Record<string, StoredOAuthState>;
			} catch {
				// Never quotes the file: it holds tokens.
				this.log(`connectors: ${this.file} could not be read, so remote connectors need a new sign-in`);
			}
		}
		this.cache = states;
		return structuredClone(states);
	}

	private write(states: Record<string, StoredOAuthState>): void {
		this.cache = structuredClone(states);
		const temp = `${this.file}.${process.pid}.tmp`;
		writeFileSync(temp, `${JSON.stringify(states, null, "\t")}\n`, { mode: 0o600 });
		chmodSync(temp, 0o600);
		renameSync(temp, this.file);
	}

	/** The store pi-mcp's sign-in and auth provider use for one server. */
	forServer(name: string, serverUrl: string): ServerStateStore {
		const key = keyOf(name, serverUrl);
		return {
			load: () => this.read()[key],
			save: (state) => {
				const states = this.read();
				const hadTokens = states[key]?.tokens?.access_token;
				states[key] = state;
				this.write(states);
				if (state.tokens?.access_token !== hadTokens) for (const listener of this.listeners) listener(name);
			},
			// One daemon process holds this file, so refreshes are serialised in memory.
			withRefreshLock: async <T>(fn: () => Promise<T>): Promise<T> => {
				const previous = this.locks.get(key) ?? Promise.resolve();
				const run = previous.then(fn, fn);
				this.locks.set(
					key,
					run.catch(() => undefined),
				);
				return run;
			},
		};
	}

	/** The stored tokens, which Pi's MCP extension compares to notice a sign-in done elsewhere. */
	tokens(name: string, serverUrl: string): StoredOAuthState["tokens"] {
		return this.read()[keyOf(name, serverUrl)]?.tokens;
	}

	/** Whether tokens are stored for the connector at that URL. */
	signedIn(name: string, serverUrl: string): boolean {
		return Boolean(this.tokens(name, serverUrl)?.access_token);
	}

	/** Forgets the connector's state at that URL: tokens and the client it registered. Returns whether there was any. */
	remove(name: string, serverUrl: string): boolean {
		const states = this.read();
		const key = keyOf(name, serverUrl);
		if (!(key in states)) return false;
		delete states[key];
		this.write(states);
		for (const listener of this.listeners) listener(name);
		return true;
	}

	/** Forgets every state of a connector, whatever URL it had. */
	removeAll(name: string): void {
		const states = this.read();
		const keys = Object.keys(states).filter((key) => key.startsWith(`${name}|`));
		if (keys.length === 0) return;
		for (const key of keys) delete states[key];
		this.write(states);
	}

	/** Every token and client secret held, for redaction. */
	secrets(): string[] {
		return Object.values(this.read()).flatMap((state) => [state.tokens?.access_token, state.tokens?.refresh_token, state.clientInformation?.client_secret].filter((value): value is string => typeof value === "string" && value.length > 0));
	}

	/** Called with the connector's name when its tokens change: a sign-in, a refresh, a sign-out. */
	onTokens(listener: (name: string) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}
}
