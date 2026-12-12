// Telegram as a user channel, through grammY and long polling, so the daemon
// needs no public address. It serves exactly one chat: anyone can write to a
// bot, and only the owner may reach the assistant.

import { Bot } from "grammy";
import { type ClientMessage, parseUserLine, renderServerMessage, type ServerMessage } from "./channel.ts";

export interface TelegramOptions {
	token: string;
	/** The one chat that is served. Without it nobody is, and the daemon logs who tried. */
	chatId?: number | undefined;
	/** Another Bot API server, for tests or a self-hosted one. */
	apiRoot?: string | undefined;
	log?: (line: string) => void;
}

export interface TelegramChannel {
	/** Sends text to the owner's chat. Rejects when Telegram did not take it. */
	sendText(text: string): Promise<void>;
	stop(): Promise<void>;
}

/** Telegram refuses messages longer than 4096 characters. */
const MAX_MESSAGE_CHARS = 4000;

/** Cuts a long text into pieces Telegram accepts, at line breaks where possible. */
export function splitForTelegram(text: string, max = MAX_MESSAGE_CHARS): string[] {
	const pieces: string[] = [];
	let rest = text;
	while (rest.length > max) {
		const lineBreak = rest.lastIndexOf("\n", max);
		const cut = lineBreak > max / 2 ? lineBreak : max;
		pieces.push(rest.slice(0, cut));
		rest = rest.slice(cut).replace(/^\n/, "");
	}
	if (rest) pieces.push(rest);
	return pieces;
}

export function startTelegramChannel(
	options: TelegramOptions,
	handlers: { onClientMessage(message: ClientMessage, respond: (message: ServerMessage) => void): void },
): TelegramChannel {
	const log = options.log ?? (() => {});
	const bot = new Bot(options.token, options.apiRoot ? { client: { apiRoot: options.apiRoot } } : {});
	const chatId = options.chatId;

	async function sendText(text: string): Promise<void> {
		if (chatId === undefined) throw new Error("no Telegram chat is configured");
		// Plain text: model output is not valid Telegram markup often enough to matter.
		for (const piece of splitForTelegram(text)) await bot.api.sendMessage(chatId, piece);
	}

	bot.on("message:text", (ctx) => {
		if (ctx.chat.id !== chatId) {
			// Say nothing to strangers. The owner finds their chat id in the log.
			log(`telegram: ignored a message from chat ${ctx.chat.id}, which is not CUTIEPI_TELEGRAM_CHAT_ID`);
			return;
		}
		const text = ctx.message.text;
		if (text === "/start") {
			sendText("cutiepi is listening. Commands: /tasks, /triggers, /new, /kill <id>, /fire <name>.").catch(() => {});
			return;
		}
		const message = parseUserLine(text);
		if (!message) return;
		if (message.type === "user_message") bot.api.sendChatAction(ctx.chat.id, "typing").catch(() => {});
		handlers.onClientMessage(message, (response) => {
			const rendered = renderServerMessage(response);
			if (rendered) sendText(rendered).catch((error: unknown) => log(`telegram: could not send: ${String(error)}`));
		});
	});
	bot.catch((error) => log(`telegram: ${error.message}`));

	// Long polling runs until stop(). What was sent while the daemon was down is still delivered.
	const polling = bot.start({ onStart: (me) => log(`telegram: listening as @${me.username}`) }).catch((error: unknown) => {
		log(`telegram: stopped listening: ${error instanceof Error ? error.message : String(error)}`);
	});

	return {
		sendText,
		async stop() {
			await bot.stop();
			await polling;
		},
	};
}
