// How the daemon talks to a connector's MCP server: the transport (used by the daemon's own
// check and by Pi's connections in the sessions alike), the server entry handed to Pi, and the
// check that finds out whether a connector answers, needs a sign-in, or fails, and which tools
// it offers with their annotations.
//
// Values are sent as written. Pi's default transport expands `${VAR}` and runs `!command` in
// header and environment values; a connector's values are secrets typed in the app, so ours
// does neither. A local server gets only the variables it is given plus a few that programs
// need to start (PATH, HOME, ...), not the daemon's environment, which holds the daemon's keys.

import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { McpServerConfig, McpTransportFactory } from "@earendil-works/pi-coding-agent";
import { McpAuthRequiredError, McpClient, McpHttpError, StdioTransport, StreamableHttpTransport, type Tool, type ToolAnnotations } from "@earendil-works/pi-mcp";
import { createMcpAuthProvider, McpOAuthAuthorizationRequiredError, type McpOAuthServerStore, type McpOAuthSettings } from "@earendil-works/pi-mcp/oauth";
import type { ConnectorAuthStore } from "./connector-auth.ts";
import { connectorFetch, withConnectorFetch } from "./connector-fetch.ts";
import { type StoredConnector, usesOAuth } from "./connectors.ts";

/** How cutiepi names itself to servers and authorization servers. */
export const CLIENT_NAME = "cutiepi";
const CLIENT_VERSION = "1.0.0";
const CHECK_TIMEOUT_MS = 20_000;

/** Variables a local server inherits from the daemon, so that a program can be found and start. Nothing else is passed on. */
export const INHERITED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SHELL", "TERM"];

export function localEnv(own: Record<string, string> | undefined): Record<string, string> {
	const env: Record<string, string> = {};
	for (const name of INHERITED_ENV) {
		const value = process.env[name];
		if (value !== undefined) env[name] = value;
	}
	return { ...env, ...(own ?? {}) };
}

/** A tool the server marks as read-only: `readOnlyHint` true and not `destructiveHint` true. Only the server's claim. */
export const isReadOnly = (annotations: ToolAnnotations | undefined) => annotations?.readOnlyHint === true && annotations.destructiveHint !== true;

/** Transports for Pi's connections and the daemon's own checks: values as written, a local server without the daemon's environment. */
export const createConnectorTransport: McpTransportFactory = (entry, cwd, authProvider) => {
	const { config } = entry;
	if ("url" in config) {
		// Every request, redirect and token refresh is held to public addresses and the connector's own origin (connector-fetch.ts).
		const guarded = connectorFetch(config.url);
		const provider = authProvider;
		return new StreamableHttpTransport({
			url: config.url,
			fetch: guarded,
			...(config.headers ? { headers: { ...config.headers } } : {}),
			...(provider
				? {
						authProvider: {
							// A token about to expire is refreshed with the global fetch, which pi-mcp takes no replacement for.
							token: () => withConnectorFetch(guarded, () => provider.token()),
							...(provider.onUnauthorized ? { onUnauthorized: (context) => withConnectorFetch(guarded, async () => provider.onUnauthorized?.(context)) } : {}),
						},
					}
				: {}),
		});
	}
	return new StdioTransport({
		command: config.command,
		...(config.args ? { args: [...config.args] } : {}),
		cwd: resolve(cwd, config.cwd ?? "."),
		env: localEnv(config.env),
		inheritEnv: false,
		stderr: "pipe",
	});
};

/** The OAuth settings of a connector, as pi-mcp takes them. */
export function oauthSettings(connector: StoredConnector): McpOAuthSettings {
	const oauth = connector.oauth ?? {};
	return {
		...(oauth.clientId ? { clientId: oauth.clientId } : {}),
		...(oauth.clientSecret ? { clientSecret: oauth.clientSecret } : {}),
		...(oauth.scope ? { scope: oauth.scope } : {}),
		...(oauth.callbackPort ? { callbackPort: oauth.callbackPort } : {}),
		// cutiepi has no Client ID Metadata Document of its own: a client is registered, or configured.
		clientRegistration: "dcr",
	};
}

/**
 * The entry Pi connects for a connector. Tools are declared to the model directly. With
 * `onlyTools`, every other tool of the server is hidden, so it is not even registered as callable.
 */
export function serverConfig(connector: StoredConnector, onlyTools?: readonly string[]): McpServerConfig {
	const exposure = onlyTools ? { exposure: "hidden" as const, toolExposure: Object.fromEntries(onlyTools.map((tool) => [tool, "direct" as const])) } : { exposure: "direct" as const };
	const description = `${connector.title}: a service the person connected.`;
	if (connector.kind === "remote") {
		const oauth = connector.oauth;
		return {
			url: connector.url as string,
			...(connector.headers ? { headers: { ...connector.headers } } : {}),
			...(oauth && usesOAuth(connector)
				? {
						oauth: {
							...(oauth.clientId ? { clientId: oauth.clientId } : {}),
							...(oauth.clientSecret ? { clientSecret: oauth.clientSecret } : {}),
							...(oauth.scope ? { scope: oauth.scope } : {}),
							...(oauth.callbackPort ? { callbackPort: oauth.callbackPort } : {}),
							clientRegistration: "dcr" as const,
						},
					}
				: {}),
			description,
			...exposure,
		} as McpServerConfig;
	}
	return { command: connector.command as string, ...(connector.args ? { args: [...connector.args] } : {}), ...(connector.env ? { env: { ...connector.env } } : {}), description, ...exposure } as McpServerConfig;
}

export interface ConnectorTool {
	name: string;
	title?: string;
	description: string;
	annotations: ToolAnnotations;
	readOnly: boolean;
}

export type CheckResult =
	| { state: "connected"; tools: ConnectorTool[] }
	| { state: "needs_sign_in"; reason: string }
	| { state: "error"; reason: string };

const firstLine = (text: string) => (text.split("\n").find((line) => line.trim()) ?? text).trim().slice(0, 300);

/** Why a check failed, in one line a person can read. Secrets are taken out by the caller. */
function describe(error: unknown): CheckResult {
	if (error instanceof McpOAuthAuthorizationRequiredError) return { state: "needs_sign_in", reason: "The server asks for a sign-in." };
	if (error instanceof McpAuthRequiredError) return { state: "error", reason: `The server refused the credentials (HTTP ${error.status}). Check the headers.` };
	if (error instanceof McpHttpError) return { state: "error", reason: `The server answered HTTP ${error.status}: ${firstLine(error.message)}` };
	const message = error instanceof Error ? error.message : String(error);
	if (/ENOENT|not found|spawn/i.test(message) && !/HTTP/.test(message)) return { state: "error", reason: `The program could not be started: ${firstLine(message)}` };
	return { state: "error", reason: firstLine(message) || "The server could not be reached." };
}

export const toConnectorTool = (tool: Tool): ConnectorTool => ({
	name: tool.name,
	...(tool.title ? { title: tool.title } : {}),
	description: tool.description ?? "",
	annotations: { ...(tool.annotations ?? {}) },
	readOnly: isReadOnly(tool.annotations),
});

/**
 * Connects once, lists the tools, and closes. A remote server that needs OAuth gets the stored
 * token (refreshed when it can be); it never starts a sign-in.
 */
export async function checkConnector(connector: StoredConnector, deps: { auth: ConnectorAuthStore; cwd: string; timeoutMs?: number }): Promise<CheckResult> {
	const entry = { name: connector.name, source: "cutiepi", scope: "extension" as const, config: serverConfig(connector) };
	const authProvider =
		connector.kind === "remote" && usesOAuth(connector)
			? createMcpAuthProvider({
					serverUrl: connector.url as string,
					store: deps.auth.forServer(connector.name, connector.url as string) as unknown as McpOAuthServerStore,
					settings: () => oauthSettings(connector),
					clientName: CLIENT_NAME,
					onChallenge: () => {},
				})
			: undefined;
	// A local server starts in the workspace, which exists only once a task has run.
	if (connector.kind === "local") mkdirSync(deps.cwd, { recursive: true });
	const client = new McpClient({ name: CLIENT_NAME, version: CLIENT_VERSION, connectTimeoutMs: deps.timeoutMs ?? CHECK_TIMEOUT_MS, requestTimeoutMs: deps.timeoutMs ?? CHECK_TIMEOUT_MS });
	try {
		await client.connect(createConnectorTransport(entry, deps.cwd, authProvider));
		const tools = await client.listTools();
		return { state: "connected", tools: tools.map(toConnectorTool) };
	} catch (error) {
		return describe(error);
	} finally {
		await client.close().catch(() => undefined);
		await authProvider?.settled().catch(() => undefined);
	}
}
