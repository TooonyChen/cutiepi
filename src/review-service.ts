// The reviews of finished tasks wired into the daemon (M22): the store, the runner that decides
// when a review runs, and how one runs. A review is a detached session under the supervisor (a
// place under the cap on live sessions, its own time limit and token budget, its tokens its own
// and never charged to the task), created by reviewerSessionSpec on the model a background task
// gets. What it writes in the skills directory is put down to the review of that task by the
// skill tracker, which also tells the front session, as for any task's skill change.

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { traceRecorder } from "./followup-trace.ts";
import type { Ledger, Task } from "./ledger.ts";
import type { ModelLog } from "./model-log.ts";
import { renderReviewConversation, renderReviewPrompt, renderReviewSkills, reviewInputChars } from "./review-conversation.ts";
import { type ReviewLimits, type ReviewRun, ReviewRunner } from "./review-runner.ts";
import { reviewReasons, treeSignals } from "./review-signals.ts";
import { ReviewVerdict, reviewerSessionSpec } from "./reviewer.ts";
import { type Review, type ReviewedSkill, ReviewStore, reviewsFile } from "./reviews.ts";
import { createSession, type SessionFactoryDeps } from "./session-factory.ts";
import type { SkillChange, SkillTracker } from "./skill-tracker.ts";
import type { Skills, SkillView } from "./skills.ts";
import type { Supervisor } from "./supervisor.ts";
import { taskConversation } from "./task-conversation.ts";
import { readSessionFile } from "./transcript.ts";

export interface ReviewServiceDeps {
	dataDir: string;
	workspaceDir: string;
	skillsDir: string;
	limits: ReviewLimits;
	/** The follow-up runner's: a message from the person this recent means they are talking. */
	recentMs: number;
	ledger: Ledger;
	supervisor: Supervisor;
	skills: Skills;
	tracker: SkillTracker;
	/** The skills with who wrote them, as the API lists them. */
	skillViews: () => SkillView[];
	/** A model for one review session: the one a background task gets. */
	sessionDeps: () => Promise<SessionFactoryDeps>;
	/** The context window of that model, for the review's input budget. */
	contextWindow: () => number;
	calls: (label: string) => ModelLog;
	requestLog: (label: string) => ExtensionFactory[];
	front: () => { busy: boolean };
	lastPersonAt: () => Date | undefined;
	ready: () => boolean;
	redact: (text: string) => string;
	log: (line: string) => void;
	now?: () => Date;
}

export interface Reviews {
	store: ReviewStore;
	runner: ReviewRunner;
}

const entriesOf = (task: Task) => (task.transcript ? readSessionFile(task.transcript).filter((entry) => entry.type !== "session") : []);

export function startReviews(deps: ReviewServiceDeps): Reviews {
	const now = deps.now ?? (() => new Date());
	const store = new ReviewStore(reviewsFile(deps.dataDir), deps.log, now());

	/** Removes a skill for a review: only one a task or a review wrote, and only in the skills directory. */
	const remove = (name: string): string => {
		const id = `added:${name}`;
		const skill = deps.skillViews().find((candidate) => candidate.id === id);
		if (!skill) throw new Error(`There is no skill ${name} in the skills directory.`);
		if (skill.author !== "assistant") throw new Error(`The skill ${name} was added by the person; a review does not remove it.`);
		const outcome = deps.skills.delete(id);
		if ("refused" in outcome) throw new Error(`The skill ${name} was not removed (${outcome.refused}).`);
		return `Removed the skill ${name}.`;
	};

	/** The author rule of `remove`, for the reviewer's write guard: a skill the person added is not the review's to change. */
	const personSkill = (folder: string): boolean => {
		const skill = deps.skillViews().find((candidate) => candidate.id === `added:${folder}`);
		return skill !== undefined && skill.author !== "assistant";
	};

	async function runReview(review: Review, started: () => void): Promise<ReviewRun> {
		const task = deps.ledger.get(review.task);
		if (!task) return { ended: "failed", detail: "the task is gone", skills: [], trace: { ended: "failed", detail: "the task is gone", ms: 0, tokens: 0, steps: [] } };
		const conversationOf = (of: Task) => ({ task: of, entries: taskConversation(of, { live: false, redact: deps.redact, subtasks: deps.ledger.subtasksOf(of.id) }) });
		const conversation = renderReviewConversation(conversationOf(task), deps.ledger.subtasksOf(task.id).map(conversationOf), {
			budget: reviewInputChars(deps.contextWindow()),
			...(review.before ? { before: review.before } : {}),
		});
		const prompt = renderReviewPrompt(conversation, renderReviewSkills(deps.skillViews()), deps.skillsDir, task.id);
		const verdict = new ReviewVerdict();
		const label = `review ${task.id}`;
		const calls = deps.calls(label);
		const trace = traceRecorder(deps.redact);
		const changes: SkillChange[] = [];
		const stopListening = deps.tracker.onChange((seen) => changes.push(...seen.filter((change) => change.review && change.task === task.id)));
		const startedAt = Date.now();
		/** Whether the review's session came to exist. A failure before that reviewed nothing. */
		let created = false;
		let outcome: Awaited<ReturnType<Supervisor["runDetached"]>>;
		try {
			outcome = await deps.supervisor.runDetached({
				label,
				spawn: async () => {
					const session = await createSession(
						await deps.sessionDeps(),
						reviewerSessionSpec({
							workspace: deps.workspaceDir,
							skillsDir: deps.skillsDir,
							verdict,
							remove,
							personSkill,
							watch: deps.tracker.watch(task.id, { review: true }),
							observers: [calls.extension, ...deps.requestLog(label)],
						}),
					);
					created = true;
					calls.attach(session);
					trace.attach(session);
					started();
					return session;
				},
				prompt,
				timeoutMs: deps.limits.timeoutMs,
				tokenBudget: deps.limits.tokenBudget,
			});
		} finally {
			stopListening();
		}
		if (outcome.ended === "refused") return { ended: "refused", detail: outcome.reason, skills: [] };
		// The session could not be created (a model that could not be set up or reached just then): nothing was reviewed.
		if (outcome.ended === "failed" && !created) return { ended: "not_created", detail: deps.redact(outcome.error), skills: [] };
		const detail = outcome.ended === "failed" ? deps.redact(outcome.error) : undefined;
		const skills = netSkills(changes);
		// The skills index is the record of what changed; the store keeps the reviewer's sentence only beside a change it saw.
		const note = verdict.outcome?.kept === "saved" ? verdict.outcome.note : undefined;
		return {
			ended: outcome.ended,
			...(detail ? { detail } : {}),
			skills,
			...(note ? { note } : {}),
			trace: { ended: outcome.ended, ...(detail ? { detail } : {}), ms: Date.now() - startedAt, tokens: outcome.tokens, steps: trace.steps() },
		};
	}

	const runner = new ReviewRunner({
		store,
		limits: deps.limits,
		recentMs: deps.recentMs,
		signals: (task, since) => {
			try {
				const tree = [task, ...deps.ledger.subtasksOf(task.id)].map((of) => ({ task: of, entries: entriesOf(of) }));
				return treeSignals(tree, { ...(since ? { since } : {}), skillsDir: deps.skillsDir, cwd: deps.workspaceDir });
			} catch (error) {
				deps.log(`reviews: the session files of ${task.id} could not be read: ${error instanceof Error ? error.message : String(error)}`);
				return undefined;
			}
		},
		reasons: reviewReasons,
		task: (id) => deps.ledger.get(id),
		runReview,
		frontBusy: () => deps.front().busy,
		lastPersonAt: deps.lastPersonAt,
		ready: deps.ready,
		now,
		log: deps.log,
	});
	deps.ledger.onChange((task) => runner.taskChanged(task));
	return { store, runner };
}

/** One entry per skill: what the review did to it in the end (created then changed is created; created then removed is nothing). */
export function netSkills(changes: readonly SkillChange[]): ReviewedSkill[] {
	const byId = new Map<string, ReviewedSkill>();
	for (const change of changes) {
		const before = byId.get(change.id);
		if (!before) byId.set(change.id, { kind: change.kind, id: change.id, name: change.name });
		else if (change.kind === "removed") {
			if (before.kind === "created") byId.delete(change.id);
			else byId.set(change.id, { kind: "removed", id: change.id, name: change.name });
		} else if (before.kind === "removed") byId.set(change.id, { kind: "changed", id: change.id, name: change.name });
		else byId.set(change.id, { ...before, name: change.name });
	}
	return [...byId.values()];
}
