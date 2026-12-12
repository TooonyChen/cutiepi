// Durable notes: preferences, decisions, ongoing projects. Edited
// incrementally and never regenerated. Every write names the version it was
// based on, so a stale writer cannot clobber a newer edit. No Pi imports here.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class StaleNotesError extends Error {
	constructor(
		readonly currentVersion: number,
		readonly currentText: string,
	) {
		super(`The notes are at version ${currentVersion} now. Read them again and redo the edit against that version.`);
	}
}

export type NotesEdit =
	| { action: "append"; text: string }
	/** `oldText` must occur exactly once. An empty `newText` deletes it. */
	| { action: "replace"; oldText: string; newText: string };

export class Notes {
	private readonly textFile: string;
	private readonly versionFile: string;
	private readonly historyDir: string;

	constructor(dir: string) {
		this.textFile = join(dir, "notes.md");
		this.versionFile = join(dir, "version");
		this.historyDir = join(dir, "history");
		mkdirSync(this.historyDir, { recursive: true });
	}

	read(): { version: number; text: string } {
		if (!existsSync(this.textFile)) return { version: 0, text: "" };
		const version = Number(readFileSync(this.versionFile, "utf8").trim());
		return { version: Number.isInteger(version) ? version : 0, text: readFileSync(this.textFile, "utf8") };
	}

	/** Applies one edit. Throws StaleNotesError when `baseVersion` is not the current version. */
	edit(baseVersion: number, edit: NotesEdit): { version: number; text: string } {
		const current = this.read();
		if (baseVersion !== current.version) throw new StaleNotesError(current.version, current.text);

		let text: string;
		if (edit.action === "append") {
			if (!edit.text.trim()) throw new Error("Nothing to append.");
			text = current.text ? `${current.text.replace(/\n+$/, "")}\n${edit.text.trim()}\n` : `${edit.text.trim()}\n`;
		} else {
			const occurrences = edit.oldText ? current.text.split(edit.oldText).length - 1 : 0;
			if (occurrences !== 1) {
				throw new Error(`The text to replace must occur exactly once in the notes. It occurs ${occurrences} times.`);
			}
			text = current.text.replace(edit.oldText, () => edit.newText);
		}

		const version = current.version + 1;
		// Every version is kept, so an unwanted edit can always be undone by hand.
		writeFileSync(join(this.historyDir, `v${version}.md`), text);
		this.replaceFile(this.textFile, text);
		this.replaceFile(this.versionFile, `${version}\n`);
		return { version, text };
	}

	private replaceFile(file: string, content: string): void {
		const tmp = `${file}.tmp`;
		writeFileSync(tmp, content);
		renameSync(tmp, file);
	}
}
