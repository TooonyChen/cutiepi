// A minimal MCP client for the streamable HTTP transport: enough to call the tools of
// the browser tool server from the daemon itself. No Pi imports here.

export class McpToolError extends Error {}

interface RpcResponse {
	id?: number;
	result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean };
	error?: { message?: string };
}

export class McpClient {
	private sessionId: string | undefined;
	private nextId = 1;
	private starting: Promise<void> | undefined;

	constructor(
		private readonly url: string,
		private readonly send: typeof fetch = fetch,
	) {}

	/** Calls one tool and returns the text of its result. Throws an McpToolError when the tool reports an error. */
	async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
		for (let attempt = 0; ; attempt++) {
			await this.start(signal);
			try {
				const response = await this.request("tools/call", { name, arguments: args }, signal);
				const text = (response.result?.content ?? [])
					.filter((part) => part.type === "text")
					.map((part) => part.text ?? "")
					.join("\n");
				if (response.result?.isError) throw new McpToolError(text || `${name} failed`);
				return text;
			} catch (error) {
				// The server forgets a session when it restarts. One new session is tried.
				if (error instanceof SessionGone && attempt === 0) continue;
				throw error;
			}
		}
	}

	private start(signal?: AbortSignal): Promise<void> {
		if (this.sessionId) return Promise.resolve();
		this.starting ??= (async () => {
			await this.request(
				"initialize",
				{ protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "cutiepi", version: "1" } },
				signal,
			);
			await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, signal).then((response) => response.body?.cancel());
		})().finally(() => {
			this.starting = undefined;
		});
		return this.starting;
	}

	private post(body: unknown, signal?: AbortSignal): Promise<Response> {
		return this.send(this.url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
			},
			body: JSON.stringify(body),
			...(signal ? { signal } : {}),
		});
	}

	private async request(method: string, params: unknown, signal?: AbortSignal): Promise<RpcResponse> {
		const id = this.nextId++;
		const response = await this.post({ jsonrpc: "2.0", id, method, params }, signal);
		if (response.status === 404 && this.sessionId) {
			await response.body?.cancel().catch(() => {});
			this.sessionId = undefined;
			throw new SessionGone();
		}
		if (!response.ok) {
			await response.body?.cancel().catch(() => {});
			throw new Error(`the tool server answered ${response.status}`);
		}
		const session = response.headers.get("mcp-session-id");
		if (session) this.sessionId = session;
		const raw = await response.text();
		// An event stream carries one JSON message per data line; a plain answer is that message.
		const messages = (response.headers.get("content-type") ?? "").includes("text/event-stream")
			? raw
					.split(/\r?\n/)
					.filter((line) => line.startsWith("data:"))
					.map((line) => line.slice(5).trim())
			: [raw];
		for (const message of messages) {
			let parsed: RpcResponse;
			try {
				parsed = JSON.parse(message) as RpcResponse;
			} catch {
				continue;
			}
			if (parsed.id !== id) continue;
			if (parsed.error) throw new Error(parsed.error.message ?? "the tool server reported an error");
			return parsed;
		}
		throw new Error("the tool server sent no answer");
	}
}

class SessionGone extends Error {}
