// A subprocess fixture for recovering from a failed incremental index.
// Searches only the last snapshot, never the live views.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const state = ".zvec-grep";
const snapshot = join(state, "snapshot.json");
const [mode, query] = process.argv.slice(2);

if (mode === "--index") {
	mkdirSync(state, { recursive: true });
	appendFileSync(join(state, "attempts"), "index\n");
	const fail = join(state, "fail-once");
	if (existsSync(fail)) {
		rmSync(fail);
		console.error("injected zg index failure");
		process.exit(1);
	}
	const files = readdirSync("messages").filter((file) => file.endsWith(".md"));
	const views = files.map((file) => [file, readFileSync(join("messages", file), "utf8")]);
	writeFileSync(snapshot, JSON.stringify(views));
} else if (mode === "--fts" && query) {
	const views = JSON.parse(readFileSync(snapshot, "utf8")) as [string, string][];
	for (const [file, view] of views) {
		if (!view.includes(query)) continue;
		console.log(
			'#1 messages/' + file + ':3-5\nheading: m1 user\ntrace: {"recall":[{"path":"fts","score":2}]}',
		);
	}
} else {
	throw new Error("unexpected zg fixture arguments: " + process.argv.slice(2).join(" "));
}
