// Minimal terminal client for the user channel. Run: bun run chat
// Besides plain messages it understands a few commands, which the daemon
// handles itself and never passes to a model:
//   /tasks        list background tasks
//   /kill <id>    stop a running background task
//   /task <id> <text>  say something to a task directly: answer its question,
//                 steer it, or reopen it when it has finished
//   /new          start a new conversation now (earlier ones stay searchable)
//   /triggers     list scheduled work and webhooks
//   /fire <name>  run a trigger now
//   /browser      link to the live view of the browser
//   /takeover     operate the browser yourself; tasks wait
//   /handback     give the browser back

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseUserLine, renderServerMessage, type ServerMessage } from "./channel.ts";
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
	const message = parseUserLine(text);
	if (message) ws.send(JSON.stringify(message));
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
		case "triggers":
		case "followups":
		case "notice":
		case "task_message_outcome":
			console.log(`\n${renderServerMessage(message)}`);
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
