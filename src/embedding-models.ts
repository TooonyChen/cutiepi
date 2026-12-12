// The embedding models history search may use: zg's local ones, as `zg --help models`
// lists them. Remote models are left out on purpose: they would send every transcript
// to a third party. No Pi imports here.

import { join } from "node:path";
import { isLocalSearchModel } from "./config.ts";

const DEFAULT_BIN = join(import.meta.dir, "..", "node_modules", ".bin", process.platform === "win32" ? "zg.exe" : "zg");
const LIST_TIMEOUT_MS = 15_000;

/** Reads the table of `zg --help models` and keeps the rows whose runtime is local. */
export function parseZgModels(output: string): string[] {
	const models: string[] = [];
	for (const line of output.split("\n")) {
		const [name, runtime] = line.trim().split(/\s+/);
		if (name && runtime === "local" && isLocalSearchModel(name)) models.push(name);
	}
	return models;
}

/** Asks zg once. An empty list when zg cannot be run; the caller then checks names only. */
export async function listLocalEmbeddingModels(bin = DEFAULT_BIN): Promise<string[]> {
	try {
		const child = Bun.spawn([bin, "--help", "models"], { stdout: "pipe", stderr: "ignore", stdin: "ignore", timeout: LIST_TIMEOUT_MS });
		const [output] = await Promise.all([new Response(child.stdout).text(), child.exited]);
		return parseZgModels(output);
	} catch {
		return [];
	}
}
