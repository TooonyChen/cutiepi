// Follow-ups wired into the daemon: the store, the runner that decides when to check, and
// how one check runs. A check is a detached session under the supervisor (the cap on
// live sessions, its own time limit and token budget), created read-only by
// checkerSessionSpec. What it hands in reaches the front session as a peer result built
// by the bus, never as a user message.

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { type Bus, renderFollowupCheck } from "./bus.ts";
import { checkerSessionSpec, VerdictCollector } from "./followup-checker.ts";
import { type CheckRun, type FollowupLimits, FollowupRunner } from "./followup-runner.ts";
import { followupsFile, FollowupStore } from "./followups.ts";
import { traceRecorder } from "./followup-trace.ts";
import type { ModelLog } from "./model-log.ts";
import { createSession, type SessionFactoryDeps } from "./session-factory.ts";
import type { Supervisor } from "./supervisor.ts";
import { localTime } from "./triggers.ts";
import { createWebTools, type WebToolsOptions } from "./web-tools.ts";

/** The `from` of a follow-up finding on the bus. The session that checked is gone by the time it is read. */
export const CHECKER_PEER_ID = "followup-checker";

export interface FollowupServiceDeps {
	dataDir: string;
	/** Where the checker's file tools may look. */
	workspaceDir: string;
	limits: FollowupLimits;
	supervisor: Supervisor;
	bus: Bus;
	/** A model for one check session: the background model. */
	sessionDeps: () => Promise<SessionFactoryDeps>;
	/** The web tools' options, without the browser. */
	web: Omit<WebToolsOptions, "browserRead">;
	/** The model call log of a session, by label. */
	calls: (label: string) => ModelLog;
	/** Extensions that record requests in development. */
	requestLog: (label: string) => ExtensionFactory[];
	front: () => { sessionId: string; busy: boolean };
	lastPersonAt: () => Date | undefined;
	ready: () => boolean;
	/** Replaces the daemon's secrets in what a check's record keeps, as in a task's conversation. */
	redact: (text: string) => string;
	log: (line: string) => void;
	now?: () => Date;
}

export interface Followups {
	store: FollowupStore;
	runner: FollowupRunner;
	/** How long a second message about this item counts as a duplicate in the outbox: half its interval. */
	duplicateWindowMs(id: string): number;
}

export function startFollowups(deps: FollowupServiceDeps): Followups {
	const now = deps.now ?? (() => new Date());
	const store = new FollowupStore(followupsFile(deps.dataDir), deps.log);

	async function runCheck(items: Parameters<typeof renderFollowupCheck>[0], label: string): Promise<CheckRun> {
		const collector = new VerdictCollector(items.map((item) => item.id));
		const calls = deps.calls(label);
		const trace = traceRecorder(deps.redact);
		const startedAt = Date.now();
		const outcome = await deps.supervisor.runDetached({
			label,
			spawn: async () => {
				const session = await createSession(
					await deps.sessionDeps(),
					checkerSessionSpec({
						workspace: deps.workspaceDir,
						web: createWebTools(deps.web),
						search: Boolean(deps.web.braveApiKey),
						collector,
						observers: [calls.extension, ...deps.requestLog(label)],
					}),
				);
				calls.attach(session);
				trace.attach(session);
				return session;
			},
			prompt: renderFollowupCheck(items, localTime(now())),
			timeoutMs: deps.limits.timeoutMs,
			tokenBudget: deps.limits.tokenBudget,
		});
		const detail = outcome.ended === "failed" ? outcome.error : outcome.ended === "refused" ? outcome.reason : undefined;
		if (outcome.ended === "refused") return { ended: "refused", ...(detail ? { detail } : {}), verdicts: collector.verdicts };
		return {
			ended: outcome.ended,
			...(detail ? { detail } : {}),
			verdicts: collector.verdicts,
			trace: {
				ended: outcome.ended,
				...(detail ? { detail: deps.redact(detail) } : {}),
				ms: Date.now() - startedAt,
				tokens: outcome.tokens,
				items: items.map((item) => item.id),
				steps: trace.steps(),
			},
		};
	}

	const runner = new FollowupRunner({
		store,
		limits: deps.limits,
		runCheck,
		frontBusy: () => deps.front().busy,
		lastPersonAt: deps.lastPersonAt,
		ready: deps.ready,
		tell: (report) => deps.bus.send({ type: "result", followup: report, from: CHECKER_PEER_ID, to: deps.front().sessionId }),
		now,
		log: deps.log,
	});

	return {
		store,
		runner,
		duplicateWindowMs: (id) => (store.get(id)?.everyMinutes ?? 60) * 30_000,
	};
}
