// Minimal terminal client for the user channel. Run: bun run chat

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { ClientMessage, ServerMessage } from "./channel.ts";
import { dataPaths } from "./config.ts";

const dataDir = resolve(process.env.CUTIEPI_DATA_DIR?.trim() || join(homedir(), ".cutiepi"));
const host = process.env.CUTIEPI_HOST?.trim() || "127.0.0.1";
const port = process.env.CUTIEPI_PORT?.trim() || "4717";
const tokenFile = dataPaths(dataDir).channelTokenFile;

if (!existsSync(tokenFile)) {
	console.error(`No channel token at ${tokenFile}. Start the daemon first: bun run start`);
	process.exit(2);
}
const token = readFileSync(tokenFile, "utf8").trim();

const ws = new WebSocket(`ws://${host}:${port}`, { headers: { authorization: `Bearer ${token}` } });
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "you> " });
let streaming = false;
/** Lines typed before the daemon said it is ready. */
let pending: string[] | undefined = [];

function sendUserMessage(text: string): void {
	ws.send(JSON.stringify({ type: "user_message", text } satisfies ClientMessage));
}

ws.addEventListener("message", (event) => {
	const message = JSON.parse(String(event.data)) as ServerMessage;
	switch (message.type) {
		case "ready":
			console.log(`connected to front session ${message.sessionId}`);
			for (const text of pending ?? []) sendUserMessage(text);
			pending = undefined;
			rl.prompt();
			break;
		case "assistant_delta":
			if (!streaming) process.stdout.write("\ncutiepi> ");
			streaming = true;
			process.stdout.write(message.text);
			break;
		case "assistant_message":
			if (!streaming) process.stdout.write(`\ncutiepi> ${message.text}`);
			streaming = false;
			process.stdout.write("\n");
			rl.prompt();
			break;
		case "error":
			streaming = false;
			console.error(`\nerror: ${message.message}`);
			rl.prompt();
			break;
	}
});
ws.addEventListener("close", () => {
	console.log("\ndisconnected");
	process.exit(0);
});
ws.addEventListener("error", () => {
	console.error(`could not reach the daemon at ws://${host}:${port}`);
	process.exit(1);
});

rl.on("line", (line) => {
	const text = line.trim();
	if (!text) rl.prompt();
	else if (pending) pending.push(text);
	else sendUserMessage(text);
});
rl.on("close", () => ws.close());
