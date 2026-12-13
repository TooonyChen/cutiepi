// The one place that creates Pi sessions. Front and background sessions come
// from the same function and differ only in the spec they are given.

import { existsSync, mkdirSync } from "node:fs";
import {
	type AgentSession,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionFactory,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { ModelHandle } from "./model.ts";

export interface SessionSpec {
	/** Working directory: where context files are looked up and where file tools operate. */
	cwd: string;
	/** Replaces Pi's default coding prompt when set. */
	systemPrompt?: string;
	/** Added after Pi's default coding prompt. Ignored when systemPrompt is set. */
	appendSystemPrompt?: string;
	/** Tool names to enable, extension tools included. An empty list enables none. Omit for everything. */
	tools?: string[];
	/** Whether Pi injects AGENTS.md files found from cwd upward. */
	contextFiles: boolean;
	/** Existing transcript to continue. A new one is created when missing. */
	resumeFile?: string;
	/** False keeps the session in memory only. For throwaway model calls that are not conversations. */
	persist?: boolean;
	/**
	 * False turns off Pi's automatic compaction: the front session is rotated by us instead.
	 * An object keeps it on with other budgets (Pi's `reserveTokens` and `keepRecentTokens`),
	 * which tests use to make a short conversation compact. Absent: Pi's defaults.
	 */
	compaction?: false | CompactionTuning;
	extensions?: ExtensionFactory[];
	/**
	 * Skill directories the session loads, and only these. Absent: no skills. Pi's default places
	 * (`~/.agents/skills`, a project's `.agents/skills`, ...) are never read.
	 */
	skills?: string[];
	/** Runs when the session is disposed, before it is, while its extensions still work. */
	beforeDispose?: () => Promise<void>;
}

export interface CompactionTuning {
	reserveTokens?: number;
	keepRecentTokens?: number;
}

export interface SessionFactoryDeps {
	model: ModelHandle;
	piAgentDir: string;
	sessionsDir: string;
}

export async function createSession(deps: SessionFactoryDeps, spec: SessionSpec): Promise<AgentSession> {
	mkdirSync(spec.cwd, { recursive: true });
	mkdirSync(deps.sessionsDir, { recursive: true });

	const { systemPrompt, appendSystemPrompt } = spec;
	const resourceLoader = new DefaultResourceLoader({
		cwd: spec.cwd,
		agentDir: deps.piAgentDir,
		noContextFiles: !spec.contextFiles,
		noSkills: true,
		...(spec.skills && spec.skills.length > 0 ? { additionalSkillPaths: spec.skills } : {}),
		noPromptTemplates: true,
		noThemes: true,
		extensionFactories: spec.extensions ?? [],
		...(systemPrompt !== undefined
			? { systemPromptOverride: () => systemPrompt, appendSystemPromptOverride: () => [] }
			: appendSystemPrompt !== undefined
				? { appendSystemPromptOverride: (base: string[]) => [...base, appendSystemPrompt] }
				: {}),
	});
	await resourceLoader.reload();

	const sessionManager =
		spec.persist === false
			? SessionManager.inMemory(spec.cwd)
			: spec.resumeFile && existsSync(spec.resumeFile)
				? SessionManager.open(spec.resumeFile, deps.sessionsDir)
				: SessionManager.create(spec.cwd, deps.sessionsDir);

	const { session } = await createAgentSession({
		cwd: spec.cwd,
		agentDir: deps.piAgentDir,
		model: deps.model.model,
		modelRuntime: deps.model.modelRuntime,
		// The model's effort, or "off": Pi's own default ("medium") would send a reasoning
		// effort nobody chose to a reasoning model.
		thinkingLevel: deps.model.thinkingLevel,
		resourceLoader,
		sessionManager,
		// In memory, so no settings file on this machine can change how the daemon behaves.
		settingsManager: SettingsManager.inMemory(
			spec.compaction === false ? { compaction: { enabled: false } } : spec.compaction ? { compaction: { enabled: true, ...spec.compaction } } : {},
		),
		...(spec.tools === undefined ? {} : spec.tools.length === 0 ? { noTools: "all" as const } : { tools: spec.tools }),
	});
	await session.bindExtensions({});
	if (spec.beforeDispose) runBeforeDispose(session, spec.beforeDispose);
	return session;
}

/** How long a disposed session waits for `beforeDispose`. */
const BEFORE_DISPOSE_WAIT_MS = 5000;

/**
 * `AgentSession.dispose()` does not tell extensions that the session ends (Pi's runtime emits
 * `session_shutdown` first, and the SDK path has no runtime), so what an extension opened stays
 * open. `beforeDispose` runs first, at most BEFORE_DISPOSE_WAIT_MS, while the session's extensions
 * still work; then the session is disposed. See docs/pi-facts.md, M20.
 */
function runBeforeDispose(session: AgentSession, beforeDispose: () => Promise<void>): void {
	const dispose = session.dispose.bind(session);
	let disposed = false;
	session.dispose = () => {
		if (disposed) return;
		disposed = true;
		void Promise.race([beforeDispose(), Bun.sleep(BEFORE_DISPOSE_WAIT_MS)])
			.catch(() => undefined)
			.finally(dispose);
	};
}
