// Subtasks: a background task the front session (or a trigger) started may split its work
// with delegate. There is one level: a subtask cannot start tasks of its own. A subtask's
// result and questions go to the task that started it, its spending counts against that
// task's token budget, and it never runs while that task does not. What sessions are told
// about it, and what the runtime answers when it refuses. No Pi imports here.

/** Added to the instructions of a background session that may start subtasks (one the front session or a trigger started). */
export const SUBTASKS_NOTE = `With delegate you can split your task into subtasks, each in a new background session whose result and questions come back to you, not to the person; it is worth it only when the work has independent parts that can run at the same time, and otherwise you do the work yourself. There is one level: a subtask cannot start tasks of its own, and what your subtasks spend counts against your task's token budget and time limit. You still write the combined result file yourself and finish with report; while subtasks run, end your turn to wait for their results, and answer their questions with reply.`;

/** What delegate answers a session that works on a subtask. */
export const subtaskDepthRefusal = (taskId: string, parentId: string) =>
	`You work on task ${taskId}, which is a subtask of task ${parentId}. A subtask cannot start tasks of its own: there is one level only. Do this part of the work yourself, or say in your report what is left undone.`;

/** What delegate answers a background session that is not working on a task. */
export const DELEGATE_WITHOUT_TASK = "delegate is only available to a background session while it works on its task.";

/** What delegate answers a task's session when the cap on live sessions leaves no place for a subtask. */
export const subtaskCapRefusal = (live: number) =>
	`${live} background sessions are already running, which is the limit, so no subtask can start now. Do this part of the work yourself, or delegate it again once one of your subtasks has finished.`;

/** What report answers while subtasks of the task are still running. */
export const subtasksRunning = (ids: readonly string[]) =>
	`Your ${ids.length === 1 ? `subtask ${ids[0]} is` : `subtasks ${ids.join(", ")} are`} still running, so the task cannot be closed yet. ${ids.length === 1 ? "Its result comes" : "Their results come"} to you as a peer message: end your turn to wait, and answer a question from a subtask with reply. Then write the combined result and call report.`;

/** What report answers while a subtask's result has arrived and has not been read yet. */
export const UNREAD_SUBTASK_RESULT =
	'The result of one of your subtasks has just arrived, in a peer message of type "result", and you have not read it yet. It comes right after this. Read it, put it into your result, then call report again.';

/** Why a subtask stopped because the task that started it ended. */
export const stoppedWithParent = (parentId: string, parentOutcome: { status: "done" } | { status: "failed"; failure: string }) =>
	`stopped with its parent task ${parentId}, which ${parentOutcome.status === "done" ? "had finished" : `failed: ${parentOutcome.failure}`}`;
