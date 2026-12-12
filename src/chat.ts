// Minimal terminal client for the user channel. Run: bun run chat
// Besides plain messages it understands three commands, which the daemon
// handles itself and never passes to a model:
//   /tasks        list background tasks
//   /kill <id>    stop a running background task
//   /new          start a new conversation now (earlier ones stay searchable)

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

function sendLine(text: string): void {
	const kill = text.match(/^\/kill\s+(\S+)$/);
	const message: ClientMessage =
		text === "/tasks"
			? { type: "list_tasks" }
			: text === "/new"
				? { type: "new_session" }
			: kill?.[1]
				? { type: "cancel_task", taskId: kill[1] }
				: { type: "user_message", text };
	ws.send(JSON.stringify(message));
}

ws.addEventListener("message", (event) => {
	const message = JSON.parse(String(event.data)) as ServerMessage;
	switch (message.type) {
		case "ready":
			console.log(`connected to front session ${message.sessionId}`);
			for (const text of pending ?? []) sendLine(text);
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
		case "tasks":
			if (message.tasks.length === 0) console.log("\nno tasks yet");
			for (const task of message.tasks) {
				const failure = task.failure ? ` (${task.failure})` : "";
				console.log(`\n${task.id} [${task.status}]${failure} ${task.tokens} tokens: ${task.brief.slice(0, 100).replace(/\s+/g, " ")}`);
			}
			rl.prompt();
			break;
		case "notice":
			console.log(`\n${message.text}`);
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
	else sendLine(text);
});
rl.on("close", () => ws.close());
