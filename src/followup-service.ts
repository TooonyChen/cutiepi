// Follow-ups wired into the daemon: the store, the runner that decides when to check, and
// how one check runs. A check is a detached session under the supervisor (the cap on
// live sessions, its own time limit and token budget), created read-only by
// checkerSessionSpec. What it hands in reaches the front session as a peer result built
// by the bus, never as a user message.

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { type Bus, renderFollowupCheck } from "./bus.ts";
import { checkerSessionSpec, VerdictCollector } from "./followup-checker.ts";
import { type CheckRun, type FollowupLimits, FollowupRunner } from "./followup-runner.ts";
import { type Followup, followupsFile, FollowupStore, type FollowupView, followupView } from "./followups.ts";
import { traceRecorder } from "./followup-trace.ts";
import type { ModelLog } from "./model-log.ts";
import { createSession, type SessionFactoryDeps } from "./session-factory.ts";
import type { Supervisor } from "./supervisor.ts";
import { localTime } from "./triggers.ts";
import type { Usage } from "./supervisor.ts";
import { createWebTools, type WebSearchToolOptions, type WebToolsOptions } from "./web-tools.ts";

/** The `from` of a follow-up finding on the bus. The session that checked is gone by the time it is read. */
export const CHECKER_PEER_ID = "followup-checker";

export interface FollowupServiceDeps {
	dataDir: string;
	/** Where the checker's file tools may look. */
	workspaceDir: string;
	limits: FollowupLimits;
	supervisor: Supervisor;
	bus: Bus;
	/** A model for one check session: the checker model (or the background model, or the main model). */
	sessionDeps: () => Promise<SessionFactoryDeps>;
	/** The web tools' options, without the browser. */
	web: Omit<WebToolsOptions, "browserRead" | "search">;
	/**
	 * What a check's web_search searches with (the endpoint's own search, the search API as its
	 * fallback), given how to count its cost against the check's budget and the check's call log.
	 * Undefined: no web_search. Absent: web_search with the search API alone when its key is set.
	 */
	search?: (use: { charge: (usage: Usage) => void; calls: ModelLog }) => WebSearchToolOptions | undefined;
	/** The model call log of a session, by label. */
	calls: (label: string) => ModelLog;
	/** Extensions that record requests in development. */
	requestLog: (label: string) => ExtensionFactory[];
	front: () => { sessionId: string; busy: boolean };
	lastPersonAt: () => Date | undefined;
	ready: () => boolean;
	/** Whether the outbox holds or has sent the message about a finding; undefined while there is no outbox yet. */
	delivered: (key: string) => boolean | undefined;
	/** The connector tools a check gets, read when it starts: only those their server annotates as read-only. */
	connectors?: () => { tools: string[]; extensions: ExtensionFactory[]; note: string; close?: () => Promise<void> } | undefined;
	/** Replaces the daemon's secrets in what a check's record keeps, as in a task's conversation. */
	redact: (text: string) => string;
	/**
	 * The time zone the person selected in the settings (the one of quiet hours). The daily cap's
	 * day and the times in a check prompt and a finding follow it. Undefined: the daemon's clock.
	 */
	timezone?: () => string | undefined;
	log: (line: string) => void;
	now?: () => Date;
}

export interface Followups {
	store: FollowupStore;
	runner: FollowupRunner;
	/** An empty in-process marker is the only bridge from the front turn back to a finding in flight. */
	presentationKey(marker: unknown): string | undefined;
	/** How long a second message about one finding of this item counts as a duplicate in the outbox: half its interval. */
	duplicateWindowMs(id: string): number;
	/** An item as a client sees it, with whether a check is looking at it now. */
	view(item: Followup): FollowupView;
}

export function startFollowups(deps: FollowupServiceDeps): Followups {
	const now = deps.now ?? (() => new Date());
	const store = new FollowupStore(followupsFile(deps.dataDir), deps.log, deps.timezone);
	const presentations = new WeakMap<object, string>();

	async function runCheck(items: Parameters<typeof renderFollowupCheck>[0], label: string, started: () => void): Promise<CheckRun> {
		const collector = new VerdictCollector(items.map((item) => item.id));
		const calls = deps.calls(label);
		const trace = traceRecorder(deps.redact);
		const startedAt = Date.now();
		const outcome = await deps.supervisor.runDetached({
			label,
			spawn: async (charge) => {
				// The same web_search name as before: the checker's tool list and guard know it already.
				const search = deps.search ? deps.search({ charge, calls }) : undefined;
				const connectors = deps.connectors?.();
				const session = await createSession(
					await deps.sessionDeps(),
					checkerSessionSpec({
						workspace: deps.workspaceDir,
						web: createWebTools({ ...deps.web, ...(search ? { search } : {}), ...(deps.search && !search ? { braveApiKey: undefined } : {}) }),
						search: deps.search ? search !== undefined : Boolean(deps.web.braveApiKey),
						collector,
						observers: [calls.extension, ...deps.requestLog(label)],
						...(connectors ? { connectors } : {}),
					}),
				);
				calls.attach(session);
				trace.attach(session);
				// The session exists and holds its place under the cap: the items are being checked.
				started();
				return session;
			},
			prompt: renderFollowupCheck(items, localTime(now(), deps.timezone?.())),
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
		tell: (report, key) => {
			const presentation = Object.freeze({});
			presentations.set(presentation, key);
			return deps.bus.send({ type: "result", followup: report, from: CHECKER_PEER_ID, to: deps.front().sessionId, presentation });
		},
		delivered: deps.delivered,
		...(deps.timezone ? { timezone: deps.timezone } : {}),
		now,
		log: deps.log,
	});

	return {
		store,
		runner,
		presentationKey: (marker) => (typeof marker === "object" && marker !== null ? presentations.get(marker) : undefined),
		duplicateWindowMs: (id) => (store.get(id)?.everyMinutes ?? 60) * 30_000,
		view: (item) => followupView(item, runner.isChecking(item.id)),
	};
}
