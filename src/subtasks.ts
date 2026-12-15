// Subtasks: a background task the front session (or a trigger) started may split its work
// with delegate. There is one level: a subtask cannot start tasks of its own. A subtask's
// result and questions go to the task that started it, its spending counts against that
// task's token budget, and it never runs while that task does not. What sessions are told
// about it, and what the runtime answers when it refuses. No Pi imports here.

/** Added to the instructions of a background session that may start subtasks (one the front session or a trigger started). */
export const SUBTASKS_NOTE = `Your task is not a subtask, so the delegate tool works for you. With delegate you can split your task into subtasks, each in a new background session whose result and questions come back to you, not to the person; it is worth it only when the work has independent parts that can run at the same time, and otherwise you do the work yourself. There is one level: the subtasks you start cannot start tasks of their own, and what your subtasks spend counts against your task's token budget and time limit. You still write the combined result file yourself and finish with report; while subtasks run, end your turn to wait for their results, and answer their questions with reply. Only the person can call a part off: when their own words (a message from them to you, or a <person_message> the runtime attached) have just asked you to drop a part, stop_subtask stops that subtask, and otherwise it is refused, so ask them or wait.`;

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

/** What report answers while a subtask of the task is being started or reopened: it is not in the ledger as running yet. */
export const SUBTASK_STARTING =
	"One of your subtasks is being started or reopened right now, so the task cannot be closed yet. Its result comes to you as a peer message: end your turn to wait for it, then write the combined result and call report.";

/** What delegate answers when the caller's task ended while the subtask's session was being created. */
export const parentEndedMeanwhile = (parentId: string) => `Your task ${parentId} ended while the subtask was being started, so no subtask was started.`;

/** What report answers while a subtask's result has arrived and has not been read yet. */
export const UNREAD_SUBTASK_RESULT =
	'The result of one of your subtasks has just arrived, in a peer message of type "result", and you have not read it yet. It comes right after this. Read it, put it into your result, then call report again.';

/** Why a subtask stopped because the task that started it ended. */
export const stoppedWithParent = (parentId: string, parentOutcome: { status: "done" } | { status: "failed"; failure: string }) =>
	`stopped with its parent task ${parentId}, which ${parentOutcome.status === "done" ? "had finished" : `failed: ${parentOutcome.failure}`}`;

/** The description of the stop_subtask tool, offered only to a session that may start subtasks. */
export const STOP_SUBTASK_DESCRIPTION =
	"Stop a running subtask that you started, because the person asked you to drop that part. It works only when your latest input is the person's own words: a message from them in your task's conversation, or a <person_message> the runtime attached to a message or to an answer to your question. Otherwise it is refused: only the person can stop a subtask, so ask them with ask, or wait for its result. Stop only the part the person asked to drop. The subtask's failed result is recorded in your conversation; you need not wait for it, and you report as usual.";

/** A stop's reason is one line, cut to this. */
export const STOP_REASON_CHARS = 200;

/** Why a subtask failed when its parent stopped it at the person's request. */
export const stoppedByParent = (parentId: string, reason: string) => `killed: stopped by its parent task ${parentId} at the person's request: ${reason}`;

/** What stop_subtask answers without the person's own words. */
export const stopNeedsPerson = (taskId: string) =>
	`Only the person can stop a subtask, and your latest input is not their own words, so subtask ${taskId} keeps running. If the person should decide, ask them with ask, naming the subtask and why; otherwise wait for its result.`;

/** What stop_subtask answers for a task that is not a subtask of the caller's task. */
export const notYourSubtask = (taskId: string, ownId: string) => `Task ${taskId} is not a subtask of your task ${ownId}, so you cannot stop it.`;

/** What stop_subtask answers a session that has no subtasks to stop: the front session, or a subtask. */
export const STOP_WITHOUT_SUBTASKS = "stop_subtask is only available to a background task that started subtasks.";

/** What stop_subtask answers once it has stopped the subtask. */
export const subtaskStopped = (taskId: string) =>
	`Subtask ${taskId} is stopped, at the person's request. Its failed result is recorded in your conversation; you need not wait for it. Carry on with the rest, and report when your work is done.`;
