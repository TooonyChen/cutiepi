// The Telegram bot while the daemon runs: started when a token is set, stopped when
// it is cleared, restarted when it changes. It keeps the state the settings window
// shows, and the chats that wrote while none was bound, so the owner can pick theirs.
// Only the bound chat is ever served. No Pi imports here.

import type { ClientMessage, ServerMessage } from "./channel.ts";
import type { TelegramStatus } from "./settings.ts";
import { startTelegramChannel, type TelegramChannel } from "./telegram-channel.ts";
import type { TelegramVoice } from "./telegram-voice.ts";

/** How many chats that wrote without being bound are remembered. Memory only. */
const WAITING_MAX = 5;

export interface TelegramLinkOptions {
	/** Another Bot API server, for tests or a self-hosted one. */
	apiRoot?: string | undefined;
	log: (line: string) => void;
	onClientMessage(message: ClientMessage, respond: (message: ServerMessage) => void): void;
	/** The state, the bot's name or the waiting list changed. */
	onChange(): void;
	/** Speech to text for voice messages from the bound chat. */
	voice?: TelegramVoice;
}

export class TelegramLink {
	private channel: TelegramChannel | undefined;
	private token: string | null = null;
	private chatId: number | null = null;
	private current: Omit<TelegramStatus, "waiting"> = { state: "off" };
	private waiting: TelegramStatus["waiting"] = [];
	/** Bumped on every start, so a late callback of a bot that was replaced changes nothing. */
	private generation = 0;
	private queue: Promise<void> = Promise.resolve();

	constructor(private readonly options: TelegramLinkOptions) {}

	status(): TelegramStatus {
		return { ...this.current, waiting: this.waiting.map((entry) => ({ ...entry })) };
	}

	/** Messages go out through Telegram: a bot is up or coming up, and a chat is bound. */
	delivers(): boolean {
		return this.channel !== undefined && this.current.state !== "error" && this.chatId !== null;
	}

	/** Sends to the bound chat. Rejects when Telegram did not take it. */
	sendText(text: string): Promise<void> {
		if (!this.channel) return Promise.reject(new Error("Telegram is not set up"));
		return this.channel.sendText(text);
	}

	/** Applies a token and a chat. Calls run one after another. */
	configure(token: string | null, chatId: number | null): Promise<void> {
		const job = this.queue.then(() => this.apply(token, chatId));
		this.queue = job.catch(() => undefined);
		return job;
	}

	stop(): Promise<void> {
		return this.configure(null, this.chatId);
	}

	private async apply(token: string | null, chatId: number | null): Promise<void> {
		const tokenChanged = token !== this.token;
		const chatChanged = chatId !== this.chatId;
		this.chatId = chatId;
		if (chatChanged && chatId !== null) {
			// The chat that was picked is not waiting any more.
			this.waiting = this.waiting.filter((entry) => entry.chatId !== chatId);
		}
		if (tokenChanged) {
			const old = this.channel;
			this.channel = undefined;
			this.generation++;
			this.token = token;
			// Another bot means other people may write to it.
			this.waiting = [];
			this.current = { state: token ? "starting" : "off" };
			this.options.onChange();
			if (old) await old.stop();
			if (token) this.start(token);
		} else if (chatChanged) {
			this.options.onChange();
		}
		if ((tokenChanged || chatChanged) && token && chatId === null) {
			this.options.log("telegram: no CUTIEPI_TELEGRAM_CHAT_ID is set, so nobody is served. Write to the bot, then bind your chat in the app's settings, or look for your chat id in this log.");
		}
	}

	private start(token: string): void {
		const generation = this.generation;
		const live = () => generation === this.generation;
		this.channel = startTelegramChannel(
			{
				token,
				chatId: () => this.chatId ?? undefined,
				...(this.options.apiRoot ? { apiRoot: this.options.apiRoot } : {}),
				log: this.options.log,
				voice: this.options.voice,
				onReady: (username) => {
					if (!live()) return;
					this.current = { state: "running", bot: username };
					this.options.onChange();
				},
				onFailed: (message) => {
					if (!live()) return;
					this.current = { state: "error", error: readable(message), ...(this.current.bot ? { bot: this.current.bot } : {}) };
					this.options.onChange();
				},
				onStranger: (chat) => {
					if (!live() || this.chatId !== null) return;
					this.waiting = [{ chatId: chat.id, name: chat.name, at: new Date().toISOString() }, ...this.waiting.filter((entry) => entry.chatId !== chat.id)].slice(0, WAITING_MAX);
					this.options.onChange();
				},
			},
			{ onClientMessage: this.options.onClientMessage },
		);
	}
}

/** grammY's errors name the API call. The person wants to know what to do. */
function readable(message: string): string {
	if (/\b401\b|unauthorized/i.test(message)) return `Telegram did not accept the bot token. Check it with BotFather. (${message})`;
	if (/\b409\b|conflict/i.test(message)) return `Another program is already reading this bot's messages. (${message})`;
	return message;
}
