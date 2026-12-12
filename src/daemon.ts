// The long-running process: one front session bound to one user channel.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { UserChannel } from "./channel.ts";
import { type Config, dataPaths } from "./config.ts";
import { FRONT_SYSTEM_PROMPT } from "./front-prompt.ts";
import { createModel } from "./model.ts";
import { requestLogExtension } from "./request-log.ts";
import { createSession } from "./session-factory.ts";
import { loadState, saveState } from "./state.ts";
import { ensureChannelToken, startWsChannel } from "./ws-channel.ts";

export interface Daemon {
	readonly port: number;
	readonly frontSessionId: string;
	readonly frontSessionFile: string | undefined;
	stop(): Promise<void>;
}

/** Forwards what the front session says to the user channel. Nothing else writes to it. */
function bindFrontToChannel(front: AgentSession, channel: UserChannel): () => void {
	return front.subscribe((event) => {
		if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
			channel.send({ type: "assistant_delta", text: event.assistantMessageEvent.delta });
			return;
		}
		if (event.type !== "message_end" || event.message.role !== "assistant") return;
		const message = event.message;
		if (message.stopReason === "error") {
			channel.send({ type: "error", message: message.errorMessage ?? "the model request failed" });
			return;
		}
		const text = message.content
			.filter((block) => block.type === "text")
			.map((block) => block.text)
			.join("");
		if (text) channel.send({ type: "assistant_message", text });
	});
}

export async function startDaemon(config: Config): Promise<Daemon> {
	const paths = dataPaths(config.dataDir);
	mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
	mkdirSync(paths.piAgentDir, { recursive: true });

	const model = await createModel(config.model, paths.piAgentDir);
	const state = loadState(paths.stateFile);

	const front = await createSession(
		{ model, piAgentDir: paths.piAgentDir, sessionsDir: paths.sessionsDir },
		{
			cwd: paths.frontCwd,
			systemPrompt: FRONT_SYSTEM_PROMPT,
			tools: [],
			contextFiles: false,
			...(state.frontSessionFile ? { resumeFile: state.frontSessionFile } : {}),
			extensions: config.logRequests ? [requestLogExtension(join(paths.logsDir, "requests.jsonl"), "front")] : [],
		},
	);
	if (front.sessionFile) saveState(paths.stateFile, { frontSessionFile: front.sessionFile });

	const channel = startWsChannel(
		{ host: config.host, port: config.port, token: ensureChannelToken(paths.channelTokenFile) },
		{
			greeting: () => ({ type: "ready", sessionId: front.sessionId }),
			onUserMessage(text) {
				// A message that arrives while the session is replying is queued behind the
				// current turn. Templates and slash commands are a Pi CLI feature, not ours.
				front.prompt(text, { expandPromptTemplates: false, streamingBehavior: "steer" }).catch((error: unknown) => {
					channel.send({ type: "error", message: error instanceof Error ? error.message : String(error) });
				});
			},
		},
	);
	const unbind = bindFrontToChannel(front, channel);

	return {
		port: channel.port,
		frontSessionId: front.sessionId,
		frontSessionFile: front.sessionFile,
		async stop() {
			unbind();
			await channel.stop();
			await front.abort();
			front.dispose();
		},
	};
}
