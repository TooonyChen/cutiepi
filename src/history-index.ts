// Search over earlier conversations, done by zg (zvec-grep): BM25 with word
// segmentation that knows Chinese, a local embedding model, and the two fused.
// zg is a command line tool that indexes a folder and cuts Markdown at headings.
// This module keeps such a folder (one heading per handoff claim, one per raw
// message), runs zg over it and maps every hit back to a claim or a message.
// No Pi imports here.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Claim, HandoffStore } from "./handoff.ts";
import { loadTranscript, sessionIdOfFile, type Transcript, type TranscriptMessage } from "./transcript.ts";

export type HistoryHit =
	| { kind: "claim"; claim: Claim; score: number }
	| { kind: "message"; session: string; message: TranscriptMessage; score: number };

export interface HistorySearchOptions {
	/**
	 * exact: BM25 only, and `score` is the raw BM25 score. zg can return weak matches
	 * with a very low score even when no word is shared, so callers filter.
	 * hybrid: BM25 fused with meaning. Always returns its best guesses, related or not.
	 */
	mode: "exact" | "hybrid";
	/** Leave out to search claims and raw messages together. */
	kind?: "claim" | "message";
	limit: number;
	/** Sessions whose claims and messages are left out. */
	excludeSessions?: readonly string[];
	/** When given, only these sessions' claims and messages are searched. */
	onlySessions?: readonly string[];
	/**
	 * true: bring the index up to date first, however long that takes.
	 * false: answer from the index as it is, or return nothing while an update is queued or running.
	 */
	upToDate: boolean;
}

export interface HistoryIndex {
	search(query: string, options: HistorySearchOptions): Promise<HistoryHit[]>;
	/** Brings the index up to date. Embedding new text takes seconds, so callers run this in the background. */
	refresh(): Promise<void>;
	/** Resolves once no zg run is in flight. */
	idle(): Promise<void>;
}

export interface ZgIndexOptions {
	/** Folder for the Markdown views and zg's index. Everything in it can be rebuilt. */
	dir: string;
	sessionsDir: string;
	handoffs: HandoffStore;
	/** zg executable, optionally with leading arguments. Defaults to the one installed with this project. */
	bin?: string | readonly [string, ...string[]];
	/**
	 * One of zg's local embedding models, or a function that says which one, read on every
	 * update. When it differs from the model the index was built with, the index is rebuilt.
	 */
	embedding?: string | (() => string);
}

/**
 * The default embedding model: small, runs on this machine, and trained on many
 * languages, which matters for a history that mixes Chinese and English. zg downloads
 * it on first use.
 */
export const DEFAULT_EMBEDDING = "local/multilingual-e5-small";
const VIEW_CHARS_PER_MESSAGE = 4000;
/** The first index run downloads the embedding model, which can take a while. */
const INDEX_TIMEOUT_MS = 300_000;
const QUERY_TIMEOUT_MS = 30_000;
/**
 * Allow a cold search more time on the HTTP server without changing other routes.
 * Bun caps per-request idle timeouts at 255 s. A slow index (up to 300 s by
 * itself), a native client or a reverse proxy can still outlast/end the request.
 */
export const HISTORY_SEARCH_IDLE_SECONDS = Math.min(255, Math.ceil((INDEX_TIMEOUT_MS + QUERY_TIMEOUT_MS) / 1000) + 15);

const DEFAULT_BIN = join(import.meta.dir, "..", "node_modules", ".bin", process.platform === "win32" ? "zg.exe" : "zg");

/**
 * Keeps text from being read as Markdown structure. zg cuts at headings, so a "#" line,
 * an underline or an unclosed code fence inside a message would move the cuts.
 */
function plain(text: string): string {
	return text.replace(/^(\s*)(#|```|~~~|=+\s*$|-+\s*$)/gm, "$1\\$2");
}

export function renderClaimsView(title: string, claims: readonly Claim[]): string {
	const parts = [`# ${title.replace(/\s+/g, " ")}`];
	claims.forEach((claim, index) => parts.push(`## c${index + 1}`, plain(claim.text)));
	return `${parts.join("\n\n")}\n`;
}

export function renderMessagesView(transcript: Transcript): string {
	const parts = [`# Session ${transcript.sessionId}`];
	for (const message of transcript.messages) {
		if (message.role === "memory") continue;
		parts.push(`## m${message.n} ${message.role}`, plain(message.text.slice(0, VIEW_CHARS_PER_MESSAGE)));
	}
	return `${parts.join("\n\n")}\n`;
}

const STOP = new Set(
	"the an of to and or is are was were be been we you it in on at for from did do does what which who when where why how about that this these those with my me our your again please tell can could would should have has had not no yes so if then than there here today now just user ok okay thanks thank 什么 怎么 现在 这个 那个 一个 我们 你们 他们 可以 还是 就是 没有 不是 好的 谢谢 一下 知道 觉得 时候 已经 因为 所以 但是 如果 还有 然后".split(
		" ",
	),
);
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

/**
 * The words of a text that say what it is about: no punctuation, no one-letter
 * words, none of the words that occur in every conversation. Lowercased, each once.
 */
export function contentWords(text: string): string[] {
	const words = new Set<string>();
	for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase())) {
		if (isWordLike && segment.length > 1 && !STOP.has(segment)) words.add(segment);
	}
	return [...words];
}

interface RawHit {
	path: string;
	heading: string;
	score: number;
}

/** Reads zg's plain output: a "#rank path:from-to" line per hit, then "key: value" lines. */
export function parseZgOutput(output: string, mode: HistorySearchOptions["mode"]): RawHit[] {
	const hits: RawHit[] = [];
	let current: RawHit | undefined;
	for (const line of output.split("\n")) {
		const head = line.match(/^#\d+ (?:score=\S+ )?(.+):\d+-\d+$/);
		if (head?.[1]) {
			current = { path: head[1], heading: "", score: 0 };
			hits.push(current);
		} else if (current && line.startsWith("heading: ")) {
			current.heading = line.slice("heading: ".length).trim();
		} else if (current && line.startsWith("trace: {")) {
			try {
				const trace = JSON.parse(line.slice("trace: ".length)) as {
					recall?: { path?: string; score?: number }[];
					ranking?: { score?: number };
				};
				const bm25 = trace.recall?.find((route) => route.path === "fts")?.score;
				current.score = (mode === "exact" ? bm25 : trace.ranking?.score) ?? 0;
			} catch {
				// A trace we cannot read leaves the score at 0.
			}
		}
	}
	return hits;
}

export function createZgIndex(options: ZgIndexOptions): HistoryIndex {
	const bin = options.bin ?? DEFAULT_BIN;
	const command = typeof bin === "string" ? [bin] : bin;
	const claimsDir = join(options.dir, "claims");
	const messagesDir = join(options.dir, "messages");
	/** A view newer than the index remains pending until zg has indexed it. */
	const pendingFile = join(options.dir, ".index-pending");
	/** One zg run at a time: an index update and a query must not overlap. */
	let queue: Promise<unknown> = Promise.resolve();
	let pendingUpdates = 0;

	async function zg(args: string[], timeout: number): Promise<string> {
		const child = Bun.spawn([...command, ...args], {
			cwd: options.dir,
			env: { ...process.env, ZVEC_GREP_MODE: "direct", NO_COLOR: "1" },
			stdin: "ignore",
			stdout: "pipe",
			stderr: "pipe",
			timeout,
		});
		const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
		if (code !== 0) throw new Error(`zg ${args[0] ?? ""} failed (exit ${code}): ${(err || out).trim().slice(-400)}`);
		return out;
	}

	function claimsBySession(): Map<string, { title: string; claims: Claim[] }> {
		const sessions = new Map<string, { title: string; claims: Claim[] }>();
		for (const claim of options.handoffs.claims()) {
			const entry = sessions.get(claim.session) ?? { title: claim.title, claims: [] };
			entry.claims.push(claim);
			sessions.set(claim.session, entry);
		}
		return sessions;
	}

	function transcriptFiles(): Map<string, string> {
		const files = new Map<string, string>();
		if (!existsSync(options.sessionsDir)) return files;
		for (const name of readdirSync(options.sessionsDir)) {
			const session = sessionIdOfFile(name);
			if (session) files.set(session, join(options.sessionsDir, name));
		}
		return files;
	}

	/** Brings the views up to date. Returns whether they still need to be indexed. */
	function syncViews(skipSessions: ReadonlySet<string>): boolean {
		mkdirSync(claimsDir, { recursive: true });
		mkdirSync(messagesDir, { recursive: true });
		let pending = existsSync(pendingFile);
		const publishView = (view: string, text: string) => {
			// Record pending work before publishing the first changed view, even if the
			// daemon stops before zg runs. Do not leave a partial view looking current.
			if (!pending) {
				writeFileSync(pendingFile, "");
				pending = true;
			}
			const temp = join(dirname(view), "." + basename(view) + ".tmp");
			writeFileSync(temp, text);
			renameSync(temp, view);
		};
		// A handoff never changes once written, so its view is written once.
		for (const [session, { title, claims }] of claimsBySession()) {
			const view = join(claimsDir, `${session}.md`);
			if (existsSync(view)) continue;
			publishView(view, renderClaimsView(title, claims));
		}
		// A transcript grows, so its view is rewritten when the file is newer. The asking
		// session is skipped: it changes on every turn and is left out of the search anyway.
		for (const [session, file] of transcriptFiles()) {
			if (skipSessions.has(session)) continue;
			const view = join(messagesDir, `${session}.md`);
			if (existsSync(view) && statSync(view).mtimeMs >= statSync(file).mtimeMs) continue;
			publishView(view, renderMessagesView(loadTranscript(file)));
		}
		return pending;
	}

	const hasViews = () => [claimsDir, messagesDir].some((dir) => readdirSync(dir).some((name) => name.endsWith(".md")));

	const indexExists = () => existsSync(join(options.dir, ".zvec-grep"));
	const embeddingOption = options.embedding ?? DEFAULT_EMBEDDING;
	/** Which model the index was built with. zg keeps the vectors of one model per index. */
	const modelFile = join(options.dir, "embedding-model");
	const indexedModel = () => (existsSync(modelFile) ? readFileSync(modelFile, "utf8").trim() : "");

	async function update(skipSessions: ReadonlySet<string>): Promise<void> {
		const hadIndex = indexExists();
		const embedding = typeof embeddingOption === "function" ? embeddingOption() : embeddingOption;
		const pending = syncViews(skipSessions);
		if (!hasViews()) return;
		if (!hadIndex || indexedModel() !== embedding) {
			// Vectors of two models cannot be compared, so a change of model embeds everything again.
			await zg(["--index", ...(hadIndex ? ["--rebuild"] : []), "--embedding", embedding], INDEX_TIMEOUT_MS);
			writeFileSync(modelFile, `${embedding}\n`);
		} else if (pending) {
			await zg(["--index"], INDEX_TIMEOUT_MS);
		} else {
			return;
		}
		rmSync(pendingFile, { force: true });
	}

	/** Runs after everything already queued, and keeps the queue alive when it fails. */
	function enqueue<T>(job: () => Promise<T>): Promise<T> {
		const result = queue.then(job);
		queue = result.catch(() => undefined);
		return result;
	}

	/** Reserve the update before enqueuing, but keep the following read in the same queue slot. */
	function enqueueUpdate<T>(excluded: ReadonlySet<string>, thenRead: () => T | Promise<T>): Promise<T> {
		pendingUpdates++;
		return enqueue(async () => {
			try {
				await update(excluded);
			} finally {
				pendingUpdates--;
			}
			return thenRead();
		});
	}

	async function run(words: string, search: HistorySearchOptions, excluded: ReadonlySet<string>, only?: ReadonlySet<string>): Promise<HistoryHit[]> {
		if (!indexExists()) return [];

		const globs: string[] = [];
		if (only) {
			for (const session of only) {
				if (search.kind !== "message") globs.push("-g", `claims/${session}.md`);
				if (search.kind !== "claim") globs.push("-g", `messages/${session}.md`);
			}
		} else if (search.kind) globs.push("-g", search.kind === "claim" ? "claims/**" : "messages/**");
		for (const session of excluded) globs.push("-g", `!claims/${session}.md`, "-g", `!messages/${session}.md`);
		const output = await zg(
			[search.mode === "exact" ? "--fts" : "--hybrid", words, "--limit", String(search.limit), "--preview", "short", "--trace", ...globs],
			QUERY_TIMEOUT_MS,
		);

		const claims = claimsBySession();
		const files = transcriptFiles();
		const transcripts = new Map<string, Transcript>();
		const seen = new Set<string>();
		const hits: HistoryHit[] = [];
		for (const raw of parseZgOutput(output, search.mode)) {
			const session = basename(raw.path, ".md");
			const key = `${raw.path}#${raw.heading}`;
			if (seen.has(key) || excluded.has(session) || (only && !only.has(session))) continue;
			seen.add(key);
			const folder = basename(dirname(raw.path));
			const claimNumber = raw.heading.match(/^c(\d+)$/);
			const messageNumber = raw.heading.match(/^m(\d+) \w+$/);
			if (folder === "claims" && claimNumber) {
				const claim = claims.get(session)?.claims[Number(claimNumber[1]) - 1];
				if (claim) hits.push({ kind: "claim", claim, score: raw.score });
			} else if (folder === "messages" && messageNumber) {
				const file = files.get(session);
				if (!file) continue;
				const transcript = transcripts.get(session) ?? loadTranscript(file);
				transcripts.set(session, transcript);
				const message = transcript.messages.find((m) => m.n === Number(messageNumber[1]));
				if (message) hits.push({ kind: "message", session, message, score: raw.score });
			}
			// Anything else is the title line of a view, which points at nothing.
		}
		return hits;
	}

	return {
		search(query, search) {
			// zg reads the query as words. Drop punctuation so it cannot become an option or query syntax.
			const words = query.replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 500);
			const only = search.onlySessions ? new Set(search.onlySessions) : undefined;
			if (!words || search.limit <= 0 || only?.size === 0) return Promise.resolve([]);

			// A search that must not wait gives up at once while an update is queued or running.
			if (!search.upToDate && pendingUpdates > 0) return Promise.resolve([]);
			const excluded = new Set(search.excludeSessions ?? []);
			const read = () => run(words, search, excluded, only);
			return search.upToDate ? enqueueUpdate(excluded, read) : enqueue(read);
		},
		refresh() {
			return enqueueUpdate(new Set(), () => undefined);
		},
		idle: () => queue.then(() => undefined),
	};
}
