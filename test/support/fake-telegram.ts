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
	/** A person writes to the bot. */
	push(chatId: number, text: string): void;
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
			const method = new URL(request.url).pathname.split("/").pop();
			const body = (request.method === "POST" ? await request.json().catch(() => ({})) : {}) as Record<string, unknown>;
			switch (method) {
				case "getMe":
					return ok({ id: 1, is_bot: true, first_name: "cutiepi", username: "cutiepi_test_bot" });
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
		push(chatId, text) {
			updates.push({
				update_id: nextUpdate++,
				message: {
					message_id: nextMessage++,
					date: Math.floor(Date.now() / 1000),
					chat: { id: chatId, type: "private", first_name: "Someone" },
					from: { id: chatId, is_bot: false, first_name: "Someone" },
					text,
				},
			});
		},
		stop: () => server.stop(true),
	};
	return fake;
}
