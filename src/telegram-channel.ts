// Telegram as a user channel, through grammY and long polling, so the daemon
// needs no public address. It serves exactly one chat: anyone can write to a
// bot, and only the owner may reach the assistant.

import { Bot, type Context } from "grammy";
import { type ClientMessage, parseUserLine, renderServerMessage, type ServerMessage } from "./channel.ts";
import { handleVoiceNote, type TelegramVoice } from "./telegram-voice.ts";

export interface TelegramOptions {
	token: string;
	/** The one chat that is served, read on every message so it can be bound while the bot runs. Without it nobody is. */
	chatId: () => number | undefined;
	/** Another Bot API server, for tests or a self-hosted one. */
	apiRoot?: string | undefined;
	log?: (line: string) => void;
	/** Telegram accepted the token. */
	onReady?(username: string): void;
	/** Someone other than the bound chat wrote. They get no answer. */
	onStranger?(chat: { id: number; name: string }): void;
	/** The bot stopped listening on its own: a wrong token, a revoked one, a network that stayed down. */
	onFailed?(message: string): void;
	/** Speech to text for voice messages. Without it a voice message gets a line saying voice is not set up. */
	voice?: TelegramVoice | undefined;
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
	// The token is part of every Bot API address, so an error about a request can quote it.
	const clean = (text: string) => text.split(options.token).join("[token]");
	const log = (line: string) => options.log?.(clean(line));
	const bot = new Bot(options.token, options.apiRoot ? { client: { apiRoot: options.apiRoot } } : {});
	let stopping = false;

	async function sendText(text: string): Promise<void> {
		const chatId = options.chatId();
		if (chatId === undefined) throw new Error("no Telegram chat is configured");
		// Plain text: model output is not valid Telegram markup often enough to matter.
		for (const piece of splitForTelegram(text)) await bot.api.sendMessage(chatId, piece);
	}

	/** Only the bound chat is served. A stranger is logged, listed for the owner, and gets no answer. */
	function fromBoundChat(ctx: Context): boolean {
		const chat = ctx.chat;
		if (!chat) return false;
		if (chat.id === options.chatId()) return true;
		// Say nothing to strangers. The owner finds their chat in the app's settings, or its id in the log.
		log(`telegram: ignored a message from chat ${chat.id}, which is not the bound chat`);
		const name = chat.type === "private" ? [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "" : chat.title;
		options.onStranger?.({ id: chat.id, name: name || String(chat.id) });
		return false;
	}

	const respond = (response: ServerMessage) => {
		const rendered = renderServerMessage(response);
		if (rendered) sendText(rendered).catch((error: unknown) => log(`telegram: could not send: ${String(error)}`));
	};

	/** A file Telegram holds, into memory. Its address carries the token, so it is never logged. */
	async function download(fileId: string, maxBytes: number): Promise<Uint8Array> {
		const file = await bot.api.getFile(fileId);
		if (!file.file_path) throw new Error("Telegram gave no path for the file");
		if (file.file_size !== undefined && file.file_size > maxBytes) throw new Error("the file is larger than the limit");
		const root = (options.apiRoot ?? "https://api.telegram.org").replace(/\/+$/, "");
		const response = await fetch(`${root}/file/bot${options.token}/${file.file_path}`, { signal: AbortSignal.timeout(30_000), redirect: "error" });
		if (!response.ok) throw new Error(`Telegram answered HTTP ${response.status}`);
		if (Number(response.headers.get("content-length") ?? 0) > maxBytes) throw new Error("the file is larger than the limit");
		const audio = new Uint8Array(await response.arrayBuffer());
		if (audio.length > maxBytes) throw new Error("the file is larger than the limit");
		return audio;
	}

	// A voice message, or an audio file, is transcribed and then handled as if the person had typed
	// it. The handler is awaited, so a message sent after it reaches the assistant after it.
	bot.on(["message:voice", "message:audio"], (ctx) => {
		if (!fromBoundChat(ctx)) return;
		const voice = ctx.message.voice;
		const audio = ctx.message.audio;
		const file = voice ?? audio;
		if (!file) return;
		bot.api.sendChatAction(ctx.chat.id, "typing").catch(() => {});
		return handleVoiceNote(
			{ fileId: file.file_id, bytes: file.file_size, seconds: file.duration, contentType: file.mime_type ?? (voice ? "audio/ogg" : undefined) },
			{
				voice: options.voice,
				download,
				say: sendText,
				// A transcript is the person's words, never a command.
				deliver: (text) => handlers.onClientMessage({ type: "user_message", text }, respond),
				log,
			},
		);
	});

	bot.on("message:text", (ctx) => {
		if (!fromBoundChat(ctx)) return;
		const text = ctx.message.text;
		if (text === "/start") {
			sendText("cutiepi is listening. Commands: /tasks, /triggers, /followups, /new, /kill <id>, /fire <name>, /task <id> <text>.").catch(() => {});
			return;
		}
		const message = parseUserLine(text);
		if (!message) return;
		if (message.type === "user_message") bot.api.sendChatAction(ctx.chat.id, "typing").catch(() => {});
		handlers.onClientMessage(message, respond);
	});
	bot.catch((error) => log(`telegram: ${error.message}`));

	// Long polling runs until stop(). What was sent while the daemon was down is still delivered.
	const polling = bot
		.start({
			onStart: (me) => {
				log(`telegram: listening as @${me.username}`);
				options.onReady?.(me.username ?? String(me.id));
			},
		})
		.catch((error: unknown) => {
			if (stopping) return;
			const message = clean(error instanceof Error ? error.message : String(error));
			log(`telegram: stopped listening: ${message}`);
			options.onFailed?.(message);
		});

	return {
		sendText,
		async stop() {
			stopping = true;
			// Stopping a bot that never got going (a wrong token) throws; it is stopped all the same.
			await bot.stop().catch(() => undefined);
			await polling;
		},
	};
}
