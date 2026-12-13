// Test support. The fake MCP server over stdio: newline-delimited JSON-RPC on stdin and stdout,
// the same tools and answers as the HTTP fake. Each call is appended to the file named by
// FAKE_MCP_LOG, with whether the program saw FAKE_MCP_SECRET and the daemon's own variables.

import { appendFileSync } from "node:fs";
import { handleRpc, MAIL_TOOLS } from "./fake-mcp.ts";

const logFile = process.env.FAKE_MCP_LOG;
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
	buffer += chunk;
	for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
		const line = buffer.slice(0, index).trim();
		buffer = buffer.slice(index + 1);
		if (!line) continue;
		const answer = handleRpc(
			JSON.parse(line),
			() => MAIL_TOOLS,
			(call) => {
				if (logFile) {
					appendFileSync(
						logFile,
						`${JSON.stringify({ ...call, secret: process.env.FAKE_MCP_SECRET ?? null, sawDaemonEnv: process.env.CUTIEPI_FAKE_DAEMON_SECRET !== undefined })}\n`,
					);
				}
			},
			null,
		);
		if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
	}
});
