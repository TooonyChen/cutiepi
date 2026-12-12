// A stand-in for the Telegram Bot API, just enough for grammY's long polling:
// getMe, getUpdates, sendMessage, sendChatAction. Tests push messages in and
// read what the bot sent.

export interface FakeTelegram {
	/** Pass as the API root. */
	url: string;
	/** Everything the bot sent with sendMessage, oldest first. */
	sent: { chatId: number; text: string }[];
	/** While true, sendMessage fails the way Telegram does when it is down. */
	failSends: boolean;
	/** Tokens Telegram does not accept: every call with one gets 401. */
	revoked: Set<string>;
	/** Every Bot API call, with the token it came with, oldest first. */
	calls: { token: string; method: string }[];
	/** A person writes to the bot. */
	push(chatId: number, text: string, firstName?: string): void;
	stop(): Promise<void>;
}

export function startFakeTelegram(): FakeTelegram {
	const updates: { update_id: number; message: object }[] = [];
	let nextUpdate = 1;
	let nextMessage = 1;
	const ok = (result: unknown) => Response.json({ ok: true, result });

	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const [, botPart = "", method = ""] = new URL(request.url).pathname.split("/");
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
					if (fake.failSends) return Response.json({ ok: false, error_code: 502, description: "Bad Gateway" }, { status: 502 });
					fake.sent.push({ chatId: Number(body.chat_id), text: String(body.text) });
					return ok({ message_id: nextMessage++, date: 0, chat: { id: Number(body.chat_id), type: "private" }, text: body.text });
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
