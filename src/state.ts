// The small amount of daemon state that must survive a restart. No Pi imports here.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export interface DaemonState {
	/** Transcript file of the session currently bound to the user channel. */
	frontSessionFile?: string;
}

export function loadState(file: string): DaemonState {
	if (!existsSync(file)) return {};
	const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
	if (typeof parsed !== "object" || parsed === null) throw new Error(`${file} does not hold a JSON object`);
	const frontSessionFile = (parsed as Record<string, unknown>).frontSessionFile;
	return typeof frontSessionFile === "string" ? { frontSessionFile } : {};
}

/** Writes through a temporary file so a crash cannot leave a half-written state file. */
export function saveState(file: string, state: DaemonState): void {
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
	renameSync(tmp, file);
}
