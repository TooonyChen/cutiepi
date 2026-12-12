// Entry point of the daemon. Run: bun run start

import { ConfigError, loadConfig } from "./config.ts";
import { startDaemon } from "./daemon.ts";

try {
	const config = loadConfig();
	const daemon = await startDaemon(config, (line) => console.log(line));
	console.log(`cutiepi daemon listening on ws://${config.host}:${daemon.port}`);
	console.log(`front session ${daemon.frontSessionId}`);
	console.log(`transcript ${daemon.frontSessionFile ?? "(not persisted)"}`);

	let stopping = false;
	const shutdown = (signal: string) => {
		if (stopping) return;
		stopping = true;
		console.log(`${signal} received, stopping`);
		daemon.stop().then(
			() => process.exit(0),
			(error: unknown) => {
				console.error(error);
				process.exit(1);
			},
		);
	};
	process.on("SIGINT", () => shutdown("SIGINT"));
	process.on("SIGTERM", () => shutdown("SIGTERM"));
} catch (error) {
	if (error instanceof ConfigError) {
		console.error(error.message);
		process.exit(2);
	}
	throw error;
}
