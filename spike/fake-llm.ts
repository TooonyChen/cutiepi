// M0 spike only. A fake model server that speaks two wire protocols
// (OpenAI chat completions and Anthropic messages), records every request
// body it receives, and streams back a canned reply.

export type WireApi = "openai" | "anthropic";

export interface RecordedRequest {
	seq: number;
	api: WireApi;
	path: string;
	body: Record<string, unknown>;
}

export interface FakeLlm {
	url: string;
	requests: RecordedRequest[];
	/** Delay before the reply is streamed, to keep a session busy on purpose. */
	setDelayMs(ms: number): void;
	stop(): Promise<void>;
}

const sse = (event: string | undefined, data: unknown): string =>
	`${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;

function openAiStream(model: string, text: string): string {
	const base = { id: "chatcmpl-fake", object: "chat.completion.chunk", created: 0, model };
	return [
		sse(undefined, { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] }),
		sse(undefined, {
			...base,
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
			usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
		}),
		sse(undefined, "[DONE]"),
	].join("");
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
	let delayMs = 0;

	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		async fetch(req) {
			const path = new URL(req.url).pathname;
			if (req.method !== "POST") return new Response("not found", { status: 404 });
			const api: WireApi | undefined = path.endsWith("/chat/completions")
				? "openai"
				: path.endsWith("/messages")
					? "anthropic"
					: undefined;
			if (!api) return new Response(`unexpected path ${path}`, { status: 404 });

			const body = (await req.json()) as Record<string, unknown>;
			const seq = requests.length + 1;
			requests.push({ seq, api, path, body });
			if (delayMs > 0) await Bun.sleep(delayMs);

			const model = typeof body.model === "string" ? body.model : "fake";
			const text = `fake reply #${seq}`;
			return new Response(api === "openai" ? openAiStream(model, text) : anthropicStream(model, text), {
				headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
			});
		},
	});

	return {
		url: `http://127.0.0.1:${server.port}`,
		requests,
		setDelayMs(ms) {
			delayMs = ms;
		},
		stop: () => server.stop(true),
	};
}
