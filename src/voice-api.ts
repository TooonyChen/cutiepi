// The speech to text routes of the HTTP API, under the same origin check and token as
// the rest. A recording comes in as the request body with its Content-Type, or as the
// one file of a multipart form; its text goes back to the client only. This route never
// sends anything to the assistant: the client does that once the person has read the
// text. No Pi imports here.

import type { Context, Env, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Transcription, TranscriptionCode } from "./transcriber.ts";
import { VOICE_MAX_BYTES } from "./voice-formats.ts";
import type { VoiceTestOutcome } from "./voice.ts";

export interface VoiceApiDeps {
	transcribe(audio: Uint8Array, contentType: string | null): Promise<Transcription>;
	test(body: unknown): Promise<VoiceTestOutcome>;
}

/** The path the general body limit leaves alone: a recording is larger than any other request. */
export const VOICE_TRANSCRIPTIONS_PATH = "/api/v1/voice/transcriptions";
/** Room for the parts of a multipart form around the file. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

const STATUS: Record<TranscriptionCode, 400 | 409 | 413 | 415 | 422 | 502 | 504> = {
	not_configured: 409,
	too_large: 413,
	unsupported_format: 415,
	provider_refused: 502,
	provider_unreachable: 504,
	empty: 422,
};

const refusal = (c: Context, code: TranscriptionCode, reason: string, status = STATUS[code]) => c.json({ error: reason, code, reason }, status);

export function mountVoiceRoutes<E extends Env>(api: Hono<E>, deps: VoiceApiDeps): void {
	api.post(
		"/voice/transcriptions",
		bodyLimit({
			maxSize: VOICE_MAX_BYTES + FORM_OVERHEAD_BYTES,
			onError: (c) => refusal(c, "too_large", `The recording is larger than ${VOICE_MAX_BYTES / 1024 / 1024} MB, the most one request may carry.`),
		}),
		async (c) => {
			const contentType = c.req.header("content-type") ?? null;
			let audio: Uint8Array;
			let type: string | null = contentType;
			if (contentType?.toLowerCase().startsWith("multipart/form-data")) {
				const form = await c.req.formData().catch(() => undefined);
				const files: Blob[] = [];
				form?.forEach((value: unknown) => {
					if (value instanceof Blob) files.push(value);
				});
				const file = files[0];
				if (!file || files.length > 1) return refusal(c, "empty", "Send one recording: the request body itself with its Content-Type, or one file in a multipart form.", 400);
				audio = new Uint8Array(await file.arrayBuffer());
				type = file.type || null;
			} else {
				audio = new Uint8Array(await c.req.arrayBuffer());
			}
			if (audio.length === 0) return refusal(c, "empty", "The request held no audio.", 400);
			const outcome = await deps.transcribe(audio, type);
			if (!outcome.ok) return refusal(c, outcome.code, outcome.reason);
			return c.json({ text: outcome.text, ...(outcome.language ? { language: outcome.language } : {}) });
		},
	);

	api.post("/settings/voice/test", async (c) => {
		const raw = await c.req.text();
		let body: unknown = {};
		if (raw.trim()) {
			try {
				body = JSON.parse(raw);
			} catch {
				return c.json({ error: "send a JSON object", field: "" }, 400);
			}
		}
		const outcome = await deps.test(body);
		if ("invalid" in outcome) return c.json({ error: outcome.error, field: outcome.field }, 400);
		return c.json(outcome);
	});
}
