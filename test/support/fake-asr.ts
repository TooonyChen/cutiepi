// A stand-in for a speech to text provider, in both request styles the daemon speaks:
// Qwen3-ASR-Flash through OpenAI-compatible chat completions (the audio in a Base64
// data URI) and the OpenAI /audio/transcriptions multipart upload (as vLLM serves the
// open Qwen3-ASR weights). It checks the shape of every request and answers 400 when
// the shape is wrong, so a test fails on a malformed request as a real provider would.

export interface AsrRequest {
	path: string;
	authorization: string | null;
	contentType: string | null;
	/** The qwen body as sent. */
	json?: Record<string, any>;
	/** The parts of an openai upload. */
	form?: { model?: string; language?: string; responseFormat?: string; fileName?: string; fileType?: string };
	/** The recording as it arrived, decoded from the data URI or taken from the file part. */
	audio?: Uint8Array;
	/** The media type in the data URI, or the type of the file part. */
	audioType?: string;
	/** What was wrong with the request's shape. Empty for a good request. */
	problems: string[];
}

export interface FakeAsr {
	/** The base URL, as a setting takes it: http://127.0.0.1:<port>/v1 */
	url: string;
	requests: AsrRequest[];
	/** Requests without exactly this bearer key get 401. null: no key needed. */
	requiredKey: string | null;
	/** The transcript and the language the next answers carry. */
	reply: { text: string; language?: string };
	/** When set, every request gets this status and JSON body instead. */
	failWith: { status: number; body: unknown } | null;
	/** Wait this long before answering. */
	delayMs: number;
	/** Extra fields put in a qwen answer, to check that nothing but the transcript and language is used. */
	extra: Record<string, unknown>;
	stop(): Promise<void>;
}

const DATA_URI = /^data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/;

export function startFakeAsr(): FakeAsr {
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			const recorded: AsrRequest = { path, authorization: request.headers.get("authorization"), contentType: request.headers.get("content-type"), problems: [] };
			fake.requests.push(recorded);
			if (fake.delayMs > 0) await Bun.sleep(fake.delayMs);
			if (request.method !== "POST") recorded.problems.push(`method ${request.method}`);

			if (path === "/v1/chat/completions") {
				const body = (await request.json().catch(() => undefined)) as Record<string, any> | undefined;
				if (body) recorded.json = body;
				checkQwen(body, recorded);
			} else if (path === "/v1/audio/transcriptions") {
				// Bun's form parser guesses a file's type from its name, so the type sent is read from the raw part.
				const raw = new Uint8Array(await request.clone().arrayBuffer());
				const sentType = /name="file"; filename="[^"]*"\r\nContent-Type: ([^\r]+)/.exec(Buffer.from(raw).toString("latin1"))?.[1];
				const form = await request.formData().catch(() => undefined);
				checkOpenai(form, recorded, sentType);
				const file = form?.get("file");
				if (file instanceof Blob) recorded.audio = new Uint8Array(await file.arrayBuffer());
			} else {
				return Response.json({ error: { message: "not found" } }, { status: 404 });
			}

			if (fake.requiredKey !== null && recorded.authorization !== `Bearer ${fake.requiredKey}`) {
				// Providers like to quote part of a wrong key.
				const given = recorded.authorization?.replace(/^Bearer /, "") ?? "";
				return Response.json({ error: { message: `Incorrect API key provided: ${given.slice(0, 10)}***. `, code: "invalid_api_key" } }, { status: 401 });
			}
			if (fake.failWith) return Response.json(fake.failWith.body, { status: fake.failWith.status });
			if (recorded.problems.length > 0) return Response.json({ error: { message: `bad request: ${recorded.problems.join("; ")}` } }, { status: 400 });

			if (path === "/v1/chat/completions") {
				return Response.json({
					...fake.extra,
					id: "chatcmpl-test",
					object: "chat.completion",
					model: recorded.json?.model,
					choices: [
						{
							finish_reason: "stop",
							index: 0,
							message: {
								role: "assistant",
								content: fake.reply.text,
								annotations: fake.reply.language ? [{ type: "audio_info", language: fake.reply.language, emotion: "neutral" }] : [],
							},
						},
					],
					usage: { seconds: 1 },
				});
			}
			return Response.json({ text: fake.reply.text, ...(fake.reply.language ? { language: fake.reply.language } : {}) });
		},
	});

	const fake: FakeAsr = {
		url: `http://127.0.0.1:${server.port}/v1`,
		requests: [],
		requiredKey: null,
		reply: { text: "hello there" },
		failWith: null,
		delayMs: 0,
		extra: {},
		stop: () => server.stop(true),
	};
	return fake;
}

/** The documented qwen shape: one user message with one input_audio part holding a data URI. */
function checkQwen(body: Record<string, any> | undefined, recorded: AsrRequest): void {
	const problems = recorded.problems;
	if (!recorded.contentType?.startsWith("application/json")) problems.push("content-type is not JSON");
	if (!body) return void problems.push("body is not JSON");
	if (typeof body.model !== "string" || !body.model) problems.push("no model");
	if (body.stream !== false) problems.push("stream is not false");
	if (typeof body.asr_options !== "object" || body.asr_options === null) problems.push("no asr_options");
	const messages = Array.isArray(body.messages) ? body.messages : [];
	const user = messages.at(-1);
	if (!user || user.role !== "user") problems.push("the last message is not the user's");
	const parts = Array.isArray(user?.content) ? user.content : [];
	if (parts.length !== 1 || parts[0]?.type !== "input_audio") return void problems.push("the user message is not one input_audio part");
	const data = parts[0]?.input_audio?.data;
	const match = typeof data === "string" ? DATA_URI.exec(data) : null;
	if (!match?.[1] || !match[2]) return void problems.push("input_audio.data is not a data URI");
	recorded.audioType = match[1];
	recorded.audio = new Uint8Array(Buffer.from(match[2], "base64"));
}

/** The OpenAI upload: a file part with a name and a model part. */
function checkOpenai(form: { get(name: string): unknown } | undefined, recorded: AsrRequest, sentType: string | undefined): void {
	const problems = recorded.problems;
	if (!recorded.contentType?.startsWith("multipart/form-data")) problems.push("content-type is not multipart");
	if (!form) return void problems.push("body is not a form");
	const file = form.get("file") as unknown;
	const model = form.get("model");
	const language = form.get("language");
	const responseFormat = form.get("response_format");
	recorded.form = {
		...(typeof model === "string" ? { model } : {}),
		...(typeof language === "string" ? { language } : {}),
		...(typeof responseFormat === "string" ? { responseFormat } : {}),
		...(file instanceof File ? { fileName: file.name, fileType: sentType ?? file.type } : {}),
	};
	if (!(file instanceof Blob)) problems.push("no file part");
	else recorded.audioType = sentType ?? file.type;
	if (typeof model !== "string" || !model) problems.push("no model part");
}
