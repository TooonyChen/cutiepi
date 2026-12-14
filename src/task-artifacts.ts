// Explicit, bounded downloads of task output. A task submits flat filenames (not paths); the
// ledger grants access to only the snapshots it published. This is not a workspace file server.

import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface TaskArtifact {
	id: string;
	name: string;
	size: number;
}

export const ARTIFACT_COUNT = 5;
const FILE_BYTES = 5 * 1024 * 1024;
const TASK_BYTES = 20 * 1024 * 1024;
const TASK_ID = /^t[1-9][0-9]*$/;
const ARTIFACT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// Only ordinary, single-component names. Exclude separators, Windows streams, control
// characters, ambiguous trailing dots/spaces, and Windows device names on all hosts.
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _().+-]*$/u;
const DEVICE = /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:[ .]|$)/i;

function validName(name: string): boolean {
	return NAME.test(name) && !/[ .]$/.test(name) && !DEVICE.test(name) && Buffer.byteLength(name) <= 150;
}

export function taskExportPath(results: string, taskId: string): string {
	if (!TASK_ID.test(taskId)) throw new Error("Invalid task ID.");
	return join(results, ".exports", taskId);
}

function directory(path: string, create: boolean): void {
	if (create) {
		try {
			mkdirSync(path, { mode: 0o700 });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
	if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error("Not a private task directory.");
}

function taskDirectory(results: string, kind: ".exports" | ".artifacts", taskId: string, create: boolean): string {
	if (!TASK_ID.test(taskId)) throw new Error("Invalid task ID.");
	const root = join(realpathSync(results), kind);
	directory(root, create);
	const path = join(root, taskId);
	directory(path, create);
	return path;
}

function regularBytes(path: string, limit: number): Uint8Array<ArrayBuffer> {
	const expected = lstatSync(path);
	if (!expected.isFile() || expected.nlink !== 1) throw new Error("Not a regular file.");
	if (expected.size > limit) throw new Error("File exceeds the artifact size limit.");
	const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
	try {
		const opened = fstatSync(fd);
		if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== expected.dev || opened.ino !== expected.ino || realpathSync(path) !== path) {
			throw new Error("File changed before it could be read.");
		}
		if (opened.size > limit) throw new Error("File exceeds the artifact size limit.");
		const bytes = new Uint8Array(opened.size);
		let at = 0;
		while (at < bytes.length) {
			const count = readSync(fd, bytes, at, bytes.length - at, at);
			if (!count) throw new Error("File changed while it was being read.");
			at += count;
		}
		const after = fstatSync(fd);
		if (after.size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) {
			throw new Error("File changed while it was being read.");
		}
		return bytes;
	} finally {
		closeSync(fd);
	}
}

/** A task writes deliverables here; this path itself is never served. */
export function prepareTaskExports(results: string, taskId: string): string {
	taskDirectory(results, ".exports", taskId, true);
	return taskExportPath(results, taskId);
}

/** Either all requested snapshots can be published, or none is returned. */
export function snapshotTaskArtifacts(results: string, taskId: string, names: readonly string[], previous: readonly TaskArtifact[]): TaskArtifact[] {
	if (!names.length) return [];
	if (names.length + previous.length > ARTIFACT_COUNT) throw new Error("Each task can publish at most five artifacts, including earlier reports.");
	if (new Set(names).size !== names.length || names.some((name) => !validName(name))) {
		throw new Error("Artifacts must be distinct, ordinary filenames from your task's export directory, not paths.");
	}
	const exports = taskDirectory(results, ".exports", taskId, false);
	const snapshots = taskDirectory(results, ".artifacts", taskId, true);
	const saved: TaskArtifact[] = [];
	let remaining = TASK_BYTES - previous.reduce((sum, artifact) => sum + artifact.size, 0);
	try {
		for (const name of names) {
			const bytes = regularBytes(join(exports, name), Math.min(FILE_BYTES, remaining));
			const id = randomUUID();
			const snapshot = openSync(join(snapshots, id), "wx", 0o600);
			saved.push({ id, name, size: bytes.length });
			try {
				writeFileSync(snapshot, bytes);
			} finally {
				closeSync(snapshot);
			}
			remaining -= bytes.length;
		}
		return saved;
	} catch {
		discardTaskArtifacts(results, taskId, saved);
		throw new Error("Could not publish the requested files. Use regular, complete files in your export directory (up to 5 MiB each and 20 MiB per task).");
	}
}

/** Remove only this report's uncommitted snapshots; never touch previous reports. */
export function discardTaskArtifacts(results: string, taskId: string, artifacts: readonly TaskArtifact[]): void {
	if (!artifacts.length) return;
	try {
		const snapshots = taskDirectory(results, ".artifacts", taskId, false);
		for (const { id } of artifacts) {
			if (!ARTIFACT_ID.test(id)) continue;
			try {
				unlinkSync(join(snapshots, id));
			} catch { /* No ledger entry exposes the file, even if it could not be removed. */ }
		}
	} catch { /* The directory might already have gone away. */ }
}

export function readTaskArtifact(results: string, taskId: string, artifact: TaskArtifact): Uint8Array<ArrayBuffer> | undefined {
	if (!ARTIFACT_ID.test(artifact.id) || !validName(artifact.name) || !Number.isSafeInteger(artifact.size) || artifact.size < 0 || artifact.size > FILE_BYTES) return undefined;
	try {
		const snapshots = taskDirectory(results, ".artifacts", taskId, false);
		const bytes = regularBytes(join(snapshots, artifact.id), artifact.size);
		return bytes.length === artifact.size ? bytes : undefined;
	} catch {
		return undefined;
	}
}

/** Download as a file, never executable content on the daemon's origin. */
export function artifactResponse(name: string, bytes: Uint8Array<ArrayBuffer>): Response {
	const utf8 = encodeURIComponent(name).replace(/[!'()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase());
	const ascii = name.replace(/[^A-Za-z0-9 _().+-]/g, "_");
	return new Response(bytes, {
		headers: {
			"Content-Type": "application/octet-stream",
			"Content-Disposition": "attachment; filename=" + JSON.stringify(ascii) + "; filename*=UTF-8''" + utf8,
			"Content-Length": String(bytes.byteLength),
			"X-Content-Type-Options": "nosniff",
			"Cache-Control": "private, no-store",
		},
	});
}
