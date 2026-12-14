// A ledger entry as the person sees it: in the task list, in a task's detail, and in the
// `task` and `tasks` events. A subtask names its parent; a parent lists its subtasks and
// the tokens it spent with them. No Pi imports here.

import { existsSync, readFileSync } from "node:fs";
import type { SubtaskView, TaskDetail, TaskView } from "./channel.ts";
import type { Ledger, Task } from "./ledger.ts";
import type { ReviewView } from "./reviews.ts";

/** A result longer than this is cut in the detail view. The file has all of it. */
const RESULT_VIEW_CHARS = 100_000;

/** A subtask's brief is cut to this in its parent's list: enough for a label. */
export const SUBTASK_BRIEF_CHARS = 200;

const reopenings = (task: Task) => task.events?.filter((event) => event.kind === "reopened").length ?? 0;

type PendingQuestionFor = (taskId: string) => string | undefined;
const pendingOf = (task: Task, pendingQuestionFor: PendingQuestionFor) =>
	task.status === "running" ? pendingQuestionFor(task.id) ?? null : null;

/** `review`: what the review of the task did, when it was reviewed (M22). */
export function taskView(ledger: Ledger, task: Task, pendingQuestionFor: PendingQuestionFor, review?: ReviewView): TaskView {
	const subtasks = ledger.subtasksOf(task.id);
	const pendingQuestionId = pendingOf(task, pendingQuestionFor);
	return {
		id: task.id,
		status: task.status,
		brief: task.brief,
		...(task.artifacts?.length ? { artifacts: task.artifacts.map(({ id, name, size }) => ({ id, name, size })) } : {}),
		...(task.failure ? { failure: task.failure } : {}),
		tokens: task.tokens.input + task.tokens.output,
		createdAt: task.createdAt,
		updatedAt: task.updatedAt,
		...(task.finishedAt ? { finishedAt: task.finishedAt } : {}),
		...(task.origin ? { trigger: task.origin } : {}),
		waiting: pendingQuestionId !== null,
		pendingQuestionId,
		...(reopenings(task) > 0 ? { reopened: reopenings(task) } : {}),
		...(task.status === "running" && task.progress ? { progress: { ...task.progress } } : {}),
		...(task.parent ? { parent: task.parent } : {}),
		...(task.stoppedByParent ? { stoppedByParent: true as const } : {}),
		...(subtasks.length > 0 ? { subtasks: subtasks.map((subtask) => subtaskView(subtask, pendingQuestionFor)), tokensWithSubtasks: ledger.treeTokens(task.id) } : {}),
		...(review ? { review } : {}),
	};
}

function subtaskView(task: Task, pendingQuestionFor: PendingQuestionFor): SubtaskView {
	return {
		id: task.id,
		status: task.status,
		brief: task.brief.length > SUBTASK_BRIEF_CHARS ? `${task.brief.slice(0, SUBTASK_BRIEF_CHARS - 3)}...` : task.brief,
		waiting: pendingOf(task, pendingQuestionFor) !== null,
		...(task.stoppedByParent ? { stoppedByParent: true as const } : {}),
	};
}

export function taskDetail(ledger: Ledger, task: Task, pendingQuestionFor: PendingQuestionFor, review?: ReviewView): TaskDetail {
	const result = existsSync(task.resultPath) ? readFileSync(task.resultPath, "utf8") : undefined;
	return {
		...taskView(ledger, task, pendingQuestionFor, review),
		...(task.summary ? { summary: task.summary } : {}),
		questions: task.questions.map((question) => ({ ...question })),
		...(result !== undefined ? { result: result.slice(0, RESULT_VIEW_CHARS), ...(result.length > RESULT_VIEW_CHARS ? { resultTruncated: true } : {}) } : {}),
	};
}
