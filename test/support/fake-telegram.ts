// A stand-in for the Telegram Bot API, just enough for grammY's long polling:
// getMe, getUpdates, sendMessage, sendChatAction, and getFile with the file
// download for voice messages. Tests push messages in and read what the bot sent.

/** A voice message (or an audio file) a person sends. */
export interface FakeVoice {
	bytes: Uint8Array;
	/** "voice" is a voice message (ogg/opus); "audio" an audio file. */
	kind?: "voice" | "audio";
	mimeType?: string;
	duration?: number;
	/** The size Telegram reports. The real size unless given. */
	fileSize?: number;
}

export interface FakeTelegram {
	/** Pass as the API root. */
	url: string;
	/** Everything the bot sent with sendMessage, oldest first. */
	sent: { chatId: number; text: string }[];
	/** While true, sendMessage fails the way Telegram does when it is down. */
	failSends: boolean;
	/** A fixture can pause one outgoing call independently of long polling. */
	beforeSend?: (text: string) => Promise<void>;
	/** Tokens Telegram does not accept: every call with one gets 401. */
	revoked: Set<string>;
	/** Every Bot API call, with the token it came with, oldest first. */
	calls: { token: string; method: string }[];
	/** A person writes to the bot. */
	push(chatId: number, text: string, firstName?: string): void;
	/** A person sends a voice message. Returns its file id. */
	pushVoice(chatId: number, voice: FakeVoice, firstName?: string): string;
	/** Every file the bot downloaded, by file path, oldest first. */
	downloads: string[];
	stop(): Promise<void>;
}

export function startFakeTelegram(): FakeTelegram {
	const updates: { update_id: number; message: object }[] = [];
	let nextUpdate = 1;
	let nextMessage = 1;
	const ok = (result: unknown) => Response.json({ ok: true, result });
	const files = new Map<string, { path: string; bytes: Uint8Array; size: number }>();
	let nextFile = 1;

	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const pathname = new URL(request.url).pathname;
			// A file download: /file/bot<token>/<file path>.
			const download = /^\/file\/bot([^/]+)\/(.+)$/.exec(pathname);
			if (download) {
				const file = [...files.values()].find((entry) => entry.path === download[2]);
				if (fake.revoked.has(download[1] ?? "") || !file) return new Response("not found", { status: 404 });
				fake.downloads.push(file.path);
				return new Response(file.bytes, { headers: { "content-type": "application/octet-stream" } });
			}
			const [, botPart = "", method = ""] = pathname.split("/");
			const token = botPart.replace(/^bot/, "");
			fake.calls.push({ token, method });
			if (fake.revoked.has(token)) return Response.json({ ok: false, error_code: 401, description: "Unauthorized" }, { status: 401 });
			const body = (request.method === "POST" ? await request.json().catch(() => ({})) : {}) as Record<string, unknown>;
			switch (method) {
				case "getMe":
					// Each bot has its own name, so a test can tell which token is in use.
					return ok({ id: 1, is_bot: true, first_name: "cutiepi", username: token === "123:TEST" ? "cutiepi_test_bot" : `bot_${token.split(":")[0]}` });
				case "getUpdates": {
					const offset = Number(body.offset ?? 0);
					while (updates.length > 0 && (updates[0]?.update_id ?? 0) < offset) updates.shift();
					// A short long-poll: answer at once when something is waiting.
					for (let waited = 0; updates.length === 0 && waited < 20; waited++) await Bun.sleep(10);
					return ok([...updates]);
				}
				case "sendMessage":
					await fake.beforeSend?.(String(body.text));
					if (fake.failSends) return Response.json({ ok: false, error_code: 502, description: "Bad Gateway" }, { status: 502 });
					fake.sent.push({ chatId: Number(body.chat_id), text: String(body.text) });
					return ok({ message_id: nextMessage++, date: 0, chat: { id: Number(body.chat_id), type: "private" }, text: body.text });
				case "getFile": {
					const file = files.get(String(body.file_id));
					if (!file) return Response.json({ ok: false, error_code: 400, description: "Bad Request: invalid file_id" }, { status: 400 });
					return ok({ file_id: body.file_id, file_unique_id: `u${body.file_id}`, file_size: file.size, file_path: file.path });
				}
				default:
					return ok(true);
			}
		},
	});

	const fake: FakeTelegram = {
		url: `http://127.0.0.1:${server.port}`,
		sent: [],
		failSends: false,
		revoked: new Set(),
		calls: [],
		downloads: [],
		pushVoice(chatId, voice, firstName = "Someone") {
			const kind = voice.kind ?? "voice";
			const fileId = `file-${nextFile++}`;
			const size = voice.fileSize ?? voice.bytes.length;
			files.set(fileId, { path: `${kind}/${fileId}.${kind === "voice" ? "oga" : "bin"}`, bytes: voice.bytes, size });
			updates.push({
				update_id: nextUpdate++,
				message: {
					message_id: nextMessage++,
					date: Math.floor(Date.now() / 1000),
					chat: { id: chatId, type: "private", first_name: firstName },
					from: { id: chatId, is_bot: false, first_name: firstName },
					[kind]: {
						file_id: fileId,
						file_unique_id: `u${fileId}`,
						duration: voice.duration ?? 2,
						mime_type: voice.mimeType ?? (kind === "voice" ? "audio/ogg" : "audio/mpeg"),
						file_size: size,
					},
				},
			});
			return fileId;
		},
		push(chatId, text, firstName = "Someone") {
			updates.push({
				update_id: nextUpdate++,
				message: {
					message_id: nextMessage++,
					date: Math.floor(Date.now() / 1000),
					chat: { id: chatId, type: "private", first_name: firstName },
					from: { id: chatId, is_bot: false, first_name: firstName },
					text,
				},
			});
		},
		stop: () => server.stop(true),
	};
	return fake;
}
