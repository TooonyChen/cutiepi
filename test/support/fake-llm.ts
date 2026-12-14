// Test support. A fake model server that speaks two wire protocols
// (OpenAI chat completions and Anthropic messages), records every request
// body it receives, and streams back a canned or scripted reply.

export type WireApi = "openai" | "anthropic";

export interface RecordedRequest {
	seq: number;
	api: WireApi;
	path: string;
	body: Record<string, unknown>;
	/** The Authorization header the request carried. */
	authorization: string | null;
	/** The request asked for the endpoint's own web search (`web_search_options`, or a `web_search` entry in `tools`). */
	asksSearch: boolean;
}

/**
 * How the fake plays an endpoint that has its own web search, for a request that asks for it:
 * `searches` answers from "search results" and reports the search in `usage` as one gateway does
 * (`magpie_searches`), with the prompt grown; `refuses` answers 400 naming the field; `ignores`
 * answers as if the field were not there (the default).
 */
export type FakeWebSearch = "searches" | "refuses" | "ignores";

/** What the fake's search finds, unless the responder says otherwise. */
export const FAKE_SEARCH_ANSWER = "Bun 9.9 was released on 1 December 2026, with a faster installer. Source: https://bun.example/blog/bun-v9.9";

/** What the fake model answers. Tool calls are only supported on the OpenAI wire. */
export interface FakeReply {
	text?: string;
	toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
	/**
	 * `cached` is the part of `input` that the provider says it read from its prompt cache.
	 * `searches` is sent as `magpie_searches`, as one gateway counts its own web searches.
	 */
	usage?: { input: number; output: number; cached?: number; searches?: number };
	/** Wait this long before answering. */
	delayMs?: number;
	/** Let a test release this reply after another session has acted. */
	waitUntil?: Promise<unknown>;
	/** Never answer. The request stays open until the client gives up or the server stops. */
	hang?: boolean;
	/** Start the stream with `text`, then go quiet without ever finishing it. OpenAI wire only. */
	stall?: boolean;
	/** Refuse the request with this status and an OpenAI-style error message. */
	refuse?: { status: number; message: string };
}

export type Responder = (request: RecordedRequest) => FakeReply | undefined;

export interface FakeLlm {
	url: string;
	requests: RecordedRequest[];
	/** Delay before the reply is streamed, to keep a session busy on purpose. */
	setDelayMs(ms: number): void;
	/** Decides the reply per request. Returning undefined falls back to "fake reply #N". */
	setResponder(responder: Responder | undefined): void;
	/** When set, a request without `Authorization: Bearer <key>` is refused with 401, as a real endpoint does. */
	setRequiredKey(key: string | undefined): void;
	/** What `GET /models` answers: a JSON body (by default `{object: "list", data: [...]}`) and a status. */
	setModelList(body: unknown, status?: number): void;
	/** The Authorization header of each `GET /models`, in order. */
	modelListCalls: Array<string | null>;
	/** How a request that asks for the endpoint's web search is answered. */
	setWebSearch(mode: FakeWebSearch): void;
	stop(): Promise<void>;
}

const sse = (event: string | undefined, data: unknown): string =>
	`${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;

function openAiStream(model: string, seq: number, reply: FakeReply): string {
	const base = { id: "chatcmpl-fake", object: "chat.completion.chunk", created: 0, model };
	const toolCalls = reply.toolCalls?.map((call, index) => ({
		index,
		id: `call_${seq}_${index}`,
		type: "function",
		function: { name: call.name, arguments: JSON.stringify(call.args) },
	}));
	const usage = reply.usage ?? { input: 10, output: 5 };
	return [
		sse(undefined, {
			...base,
			choices: [
				{
					index: 0,
					delta: { role: "assistant", content: reply.text ?? null, ...(toolCalls ? { tool_calls: toolCalls } : {}) },
					finish_reason: null,
				},
			],
		}),
		sse(undefined, {
			...base,
			choices: [{ index: 0, delta: {}, finish_reason: toolCalls ? "tool_calls" : "stop" }],
			usage: {
				prompt_tokens: usage.input,
				completion_tokens: usage.output,
				total_tokens: usage.input + usage.output,
				...(usage.cached ? { prompt_tokens_details: { cached_tokens: usage.cached } } : {}),
				...(usage.searches !== undefined ? { magpie_searches: usage.searches } : {}),
			},
		}),
		sse(undefined, "[DONE]"),
	].join("");
}

/** A whole chat completion in one JSON body, for a request with `stream` not true. */
function openAiCompletion(model: string, reply: FakeReply): Record<string, unknown> {
	const usage = reply.usage ?? { input: 10, output: 5 };
	return {
		id: "chatcmpl-fake",
		object: "chat.completion",
		created: 0,
		model,
		choices: [{ index: 0, message: { role: "assistant", content: reply.text ?? null }, finish_reason: "stop" }],
		usage: {
			prompt_tokens: usage.input,
			completion_tokens: usage.output,
			total_tokens: usage.input + usage.output,
			...(usage.cached ? { prompt_tokens_details: { cached_tokens: usage.cached } } : {}),
			...(usage.searches !== undefined ? { magpie_searches: usage.searches } : {}),
		},
	};
}

/** Whether a request body asks for the endpoint's own web search. */
export function asksForSearch(body: Record<string, unknown>): boolean {
	if (body.web_search_options !== undefined) return true;
	const tools = Array.isArray(body.tools) ? (body.tools as Array<{ type?: unknown }>) : [];
	return tools.some((tool) => tool.type === "web_search");
}

function anthropicStream(model: string, text: string): string {
	return [
		sse("message_start", {
			type: "message_start",
			message: {
				id: "msg_fake",
				type: "message",
				role: "assistant",
				model,
				content: [],
				stop_reason: null,
				stop_sequence: null,
				usage: { input_tokens: 10, output_tokens: 0 },
			},
		}),
		sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
		sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }),
		sse("content_block_stop", { type: "content_block_stop", index: 0 }),
		sse("message_delta", {
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
			usage: { output_tokens: 5 },
		}),
		sse("message_stop", { type: "message_stop" }),
	].join("");
}

export function startFakeLlm(): FakeLlm {
	const requests: RecordedRequest[] = [];
	const hanging = new Set<() => void>();
	let delayMs = 0;
	let responder: Responder | undefined;
	let requiredKey: string | undefined;
	let webSearch: FakeWebSearch = "ignores";
	let modelList: { body: unknown; status: number } = {
		body: { object: "list", data: ["fake-chat", "fake-chat-2", "fake-small"].map((id) => ({ id, object: "model", owned_by: "fake" })) },
		status: 200,
	};
	const modelListCalls: Array<string | null> = [];

	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		idleTimeout: 0,
		async fetch(req) {
			const path = new URL(req.url).pathname;
			if (req.method === "GET" && path.endsWith("/models")) {
				const authorization = req.headers.get("authorization");
				modelListCalls.push(authorization);
				if (requiredKey !== undefined && authorization !== `Bearer ${requiredKey}`) {
					// Endpoints like to quote part of the key they refused.
					const given = authorization?.replace(/^Bearer /, "") ?? "";
					return Response.json({ error: { message: `Incorrect API key provided: ${given.slice(0, 8)}***${given.slice(-4)}.` } }, { status: 401 });
				}
				return new Response(typeof modelList.body === "string" ? modelList.body : JSON.stringify(modelList.body), {
					status: modelList.status,
					headers: { "content-type": "application/json" },
				});
			}
			if (req.method !== "POST") return new Response("not found", { status: 404 });
			const api: WireApi | undefined = path.endsWith("/chat/completions")
				? "openai"
				: path.endsWith("/messages")
					? "anthropic"
					: undefined;
			if (!api) return new Response(`unexpected path ${path}`, { status: 404 });

			const body = (await req.json()) as Record<string, unknown>;
			const authorization = req.headers.get("authorization");
			if (requiredKey !== undefined && authorization !== `Bearer ${requiredKey}`) {
				return Response.json({ error: { message: "Incorrect API key provided.", type: "invalid_request_error" } }, { status: 401 });
			}
			const seq = requests.length + 1;
			const recorded: RecordedRequest = { seq, api, path, body, authorization, asksSearch: asksForSearch(body) };
			requests.push(recorded);
			if (delayMs > 0) await Bun.sleep(delayMs);

			if (recorded.asksSearch && webSearch === "refuses") {
				const field = body.web_search_options !== undefined ? "web_search_options" : "tools[].type";
				return Response.json({ error: { message: `Unrecognized request argument supplied: ${field}`, type: "invalid_request_error" } }, { status: 400 });
			}
			const scripted = responder?.(recorded);
			let reply = scripted ?? { text: `fake reply #${seq}` };
			if (recorded.asksSearch && webSearch === "searches") {
				// The gateway searched: the results went into the prompt, and usage counts the search.
				const usage = reply.usage ?? { input: 10, output: 5 };
				reply = {
					...reply,
					...(scripted ? {} : { text: FAKE_SEARCH_ANSWER }),
					usage: { ...usage, input: usage.input + 3000, searches: usage.searches ?? 1 },
				};
			}
			if (reply.waitUntil) await reply.waitUntil;
			if (reply.delayMs) await Bun.sleep(reply.delayMs);
			if (reply.refuse) return Response.json({ error: { message: reply.refuse.message, type: "invalid_request_error" } }, { status: reply.refuse.status });
			if (reply.hang) {
				await new Promise<void>((resolve) => {
					hanging.add(resolve);
					req.signal.addEventListener("abort", () => resolve(), { once: true });
				});
				return new Response("gone", { status: 499 });
			}

			const model = typeof body.model === "string" ? body.model : "fake";
			if (reply.stall) {
				const first = sse(undefined, {
					id: "chatcmpl-fake",
					object: "chat.completion.chunk",
					created: 0,
					model,
					choices: [{ index: 0, delta: { role: "assistant", content: reply.text ?? "" }, finish_reason: null }],
				});
				const open = new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(first));
						const close = () => {
							try {
								controller.close();
							} catch {
								// Already closed by the client.
							}
						};
						hanging.add(close);
						req.signal.addEventListener("abort", close, { once: true });
					},
				});
				return new Response(open, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
			}
			if (api === "openai" && body.stream !== true) return Response.json(openAiCompletion(model, reply));
			const stream = api === "openai" ? openAiStream(model, seq, reply) : anthropicStream(model, reply.text ?? "");
			return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
		},
	});

	return {
		url: `http://127.0.0.1:${server.port}`,
		requests,
		setDelayMs(ms) {
			delayMs = ms;
		},
		setResponder(next) {
			responder = next;
		},
		setRequiredKey(key) {
			requiredKey = key;
		},
		setModelList(body, status = 200) {
			modelList = { body, status };
		},
		setWebSearch(mode) {
			webSearch = mode;
		},
		modelListCalls,
		async stop() {
			for (const release of hanging) release();
			await server.stop(true);
		},
	};
}

// ---------- helpers for reading a recorded OpenAI request ----------

interface WireMessage {
	role: string;
	content: string | Array<{ text?: string }> | null;
	tool_calls?: Array<{ function: { name: string; arguments: string } }>;
}

function textOf(message: WireMessage | undefined): string {
	if (!message?.content) return "";
	return typeof message.content === "string" ? message.content : message.content.map((b) => b.text ?? "").join("");
}

export function wireMessages(request: RecordedRequest): WireMessage[] {
	return (request.body.messages ?? []) as WireMessage[];
}

export function systemPromptOf(request: RecordedRequest): string {
	return textOf(wireMessages(request).find((m) => m.role === "system" || m.role === "developer"));
}

/** The last message of the request: its role and text. */
export function lastMessageOf(request: RecordedRequest): { role: string; text: string } {
	const messages = wireMessages(request);
	const last = messages[messages.length - 1];
	return { role: last?.role ?? "", text: textOf(last) };
}

/** The non-system messages as [role, text] pairs. */
export function conversationOf(request: RecordedRequest): Array<[string, string]> {
	return wireMessages(request)
		.filter((m) => m.role !== "system" && m.role !== "developer")
		.map((m) => [m.role, textOf(m)]);
}

export function toolNamesOf(request: RecordedRequest): string[] {
	const tools = (request.body.tools ?? []) as Array<{ function?: { name?: string } }>;
	return tools.map((t) => t.function?.name ?? "?");
}
