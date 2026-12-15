# Client API

What a client with a screen talks to. Everything is served by the daemon on one port (`CUTIEPI_PORT`, 4717 unless set): a WebSocket for what happens while the client is open, and HTTP under `/api/v1` for what it asks for. The command line client and Telegram use the same paths inside the daemon, so nothing here can do more than they can.

## Reaching the daemon

- The daemon listens on `127.0.0.1` unless `CUTIEPI_HOST` says otherwise. For a phone, put both devices on a private network and set `CUTIEPI_HOST` to the address the daemon has on it. Do not expose the port to the internet.
- Every request carries the token from `~/.cutiepi/channel-token`: `Authorization: Bearer <token>`.
- A page in a browser also sends `Origin`. It is let in when that origin is listed in `CUTIEPI_ALLOWED_ORIGINS` (comma-separated, for example `http://localhost:5173`), or when its host and port are those of the request's own `Host` header: the app the daemon serves itself (see below). Any other page gets 403, with or without the token. Programs that send no `Origin`, such as a native app, are not affected.
- A browser cannot set a header on a WebSocket, so the socket also accepts the token in the address: `ws://host:port/?token=<token>`.

Errors are JSON: `{"error": "what went wrong"}` with status 400, 401, 403, 404, 409 or 413 (and, for [voice](#voice), 415, 422, 502 and 504; for a connector's [sign-in](#signing-in), 502). A refused settings or connector change also names the `field`.

## The web app

When `CUTIEPI_APP_DIR` names the folder of the app's web build (`nsh package . --target web` writes it to `app/.nsh/out/<app name>/`), the daemon serves it on the same port, so opening `http://<host>:<port>/` in a browser shows the app. Without the setting nothing changes. When the folder is missing or has no `index.html`, the daemon says so once in its log and serves no app.

- A plain `GET /` returns `index.html`. Any other `GET` or `HEAD` returns the file at that path, or 404. There is no fallback to `index.html`. The WebSocket at `/`, everything under `/api/v1` and `/hooks/` come first and are unchanged.
- The files need no token: they hold no secret, and a browser cannot send a header when it loads a page.
- Only plain names inside the folder are served: no `..`, no dot-files, no folder listings, no symbolic link that leads outside.
- File names with a content hash (`app.95a3423725.js`), and files in a folder named that way (`browser.51da39d2f0/`), are cached for a year; `index.html`, the manifest and other files are revalidated each time. A `.br` or `.gz` copy next to a file is sent when the browser accepts it.
- `index.html` comes with a Content-Security-Policy that allows the app's own scripts and WebAssembly, connections to the daemon's own address over http(s) and ws(s), and a frame of the browser's live view, plus `referrer-policy: no-referrer`, since the token may be in the address of the WebSocket.

The page then calls the API and opens the WebSocket at the address it was loaded from, which the origin rule above lets in. A browser sets `Host` from the address it connects to, and a page cannot change it, so a page on another site never matches. The token is still needed for everything but the files.

## The WebSocket

Connect to `/`. Messages are JSON objects with a `type`.

From the daemon:

| type | Fields | Meaning |
|---|---|---|
| `ready` | `sessionId`, `lastMessageId`, `busy` (optional) | First message. Compare `lastMessageId` with the newest message the client has, and fetch what is missing. When provided, `busy` is the same live-turn snapshot as in `GET /api/v1/status`, not a claim that any historical message will be answered |
| `user_message` | `id`, `at`, `text` | The user wrote something, in this client or another one, or in Telegram |
| `assistant_delta` | `text` | A piece of the reply being written. Not part of the history |
| `assistant_message` | `id`, `at`, `text` | A finished message. Replaces the deltas shown so far |
| `error` | `id`, `at`, `message` | Something the user has to know about, for example a model that stopped answering |
| `task` | `task` | One task changed: started, asked something, was answered, spent tokens, ended, or its review was queued, started or ended (see [Reviews of finished tasks](#reviews-of-finished-tasks)). When a subtask changes, its parent's `task` follows at once, with its `subtasks` and `tokensWithSubtasks` brought up to date (see [Subtasks](#subtasks)) |
| `browser` | `control`, `task` | Who operates the browser changed: `nobody`, `assistant` (with the task) or `user` |
| `settings` | | The settings changed, or the Telegram bot's state or its waiting list did. Fetch `GET /api/v1/settings` again |
| `triggers_changed` | | A schedule or its firing state changed. Fetch `GET /api/v1/triggers` again. This event has no view or webhook secret. |
| `tasks`, `triggers`, `notice` | | Answers to the commands below |
| `task_following` | `taskId`, `lastEntry` | Answer to `follow_task`: the newest entry of the task's conversation now. See [Task conversations](#task-conversations) |
| `task_entry` | `taskId`, `entry` | A new or changed entry of a followed task's conversation. Only to clients that follow the task |
| `task_delta` | `taskId`, `text` | A piece of the text a followed task's session is writing. Only to clients that follow the task |
| `task_message_outcome` | `taskId`, `delivered`, then `outcome` (and `questionId`) or `code` and `reason` | Answer to `task_message`, the same as `POST /api/v1/tasks/:id/messages` answers |
| `followups` | `followups` | Answer to `list_followups`: every follow-up, as in `GET /api/v1/followups`. See [Follow-ups](#follow-ups) |
| `followups_changed` | `followups` | A follow-up was added, changed, checked, ended or deleted, or a check of it started or ended. Carries the whole list again |
| `connectors` | | A connector was added, changed or removed, its state or tools changed, or a sign-in started or ended. Fetch `GET /api/v1/connectors` again. See [Connectors](#connectors) |
| `skills` | | The skills on disk changed: one was deleted through the API, or the daemon noticed a change (it looks every 30 seconds). Fetch `GET /api/v1/skills` again. See [Skills](#skills) |

From the client:

| type | Fields | Meaning |
|---|---|---|
| `user_message` | `text` | Say something to the assistant |
| `list_tasks`, `list_triggers` | | Answered with `tasks` or `triggers`; a trigger there has the same fields as in `GET /api/v1/triggers` |
| `cancel_task` | `taskId` | Stop a background task |
| `fire_trigger` | `name` | Run a trigger now |
| `new_session` | | Replace the conversation now |
| `browser_view` | | Answered with a `notice` that holds the link to the live view |
| `browser_takeover`, `browser_handback` | | The user operates the browser themselves, then gives it back. Answered with a `notice` |
| `follow_task`, `unfollow_task` | `taskId` | Start or stop getting a task's conversation as it happens. `follow_task` is answered with `task_following`, or an `error` for an unknown task. At most 20 tasks per connection |
| `task_message` | `taskId`, `text` | Say something to a task directly. Answered with `task_message_outcome` |
| `list_followups` | | Answered with `followups` |

`id` counts up from 1 over the whole history. A message that is pushed again, because no client was there the first time, has the same `id`, so a client drops what it already shows.

## HTTP

### Status

`GET /api/v1/status`

```json
{ "api": 1, "sessionId": "…", "busy": false, "runningTasks": 0, "lastMessageId": 4, "heldMessages": 0, "browser": { "enabled": true, "liveView": true, "control": "assistant" }, "time": "2026-12-12T09:00:00.000Z" }
```

`heldMessages` counts messages that wait for quiet hours to end or for a channel to take them.

### Conversation

`GET /api/v1/messages?limit=50` returns the newest messages, oldest first:

```json
{ "messages": [{ "id": 3, "at": "…", "role": "user", "text": "…" }, { "id": 4, "at": "…", "role": "assistant", "text": "…" }], "hasMore": true }
```

- `before=<id>` gives the messages just before that one, for scrolling back.
- `after=<id>` gives what is new since that one, for catching up after a reconnect.
- `role` is `user`, `assistant` or `error`. `limit` is at most 500.

The history is what the user saw. It is not emptied when the assistant's conversation is replaced, and it holds a message from the moment the assistant said it, also when no client was connected.

`POST /api/v1/messages` with `{"text": "…"}` says something to the assistant. The answer is 202 with the recorded message. The reply arrives on the WebSocket and in the history. Both this request and the WebSocket `user_message` may include an optional named IANA `timezone` field (the browser or device’s current time zone). It applies only to the live user turn it can be tied to; it is not conversation text, a daemon setting, or a replacement for saved time zones. Missing, invalid, or unbound (including queued steering) values fall back to the daemon clock. New recurring triggers use the initiating device when the assistant does not specify a zone; existing schedules and one-off time parsing are unchanged.

### Tasks

`GET /api/v1/tasks`

```json
{ "tasks": [{ "id": "t1", "status": "running", "brief": "…", "tokens": 15361, "createdAt": "…", "updatedAt": "…", "waiting": true, "trigger": "morning-mail" }] }
```

`status` is `running`, `done` or `failed`. `failure` says why a task failed. `waiting` is true while the background session waits for an answer to a question. `trigger` is present when a trigger started the task. `finishedAt` is present once it has ended.

`GET /api/v1/tasks/:id` adds `summary` (what was reported), `questions` (each with `id`, `text`, `askedAt`, and `answer` and `answeredAt` once answered) and `result` (the full result file, cut at 100,000 characters, with `resultTruncated` when it was).

`POST /api/v1/tasks/:id/cancel` answers `{"cancelled": true}`, or `false` when the task had already ended.

When a task explicitly returns files with `report.artifacts`, its view also includes an `artifacts`
array of `{ id, name, size }` (byte counts, no host paths). Absent means no published files.
`GET /api/v1/tasks/:id/artifacts/:artifactId` requires the same **Authorization header** as
other API routes. It returns the snapshot as an attachment with `application/octet-stream`,
or 404 for an absent file or one belonging to another task. Bytes do not travel over the
socket. The web app downloads them from the task's Files card. The download is not a
share link; a token in the URL does not grant access.

The task must put each file in the export directory named in its starting brief and
pass just the filename. Only regular, flat files are supported: at most five files,
5 MiB per file and 20 MiB total over the task's reports. The runtime copies the finished
bytes before committing the task's artifact IDs. A failed ledger write does not publish the
files or close the running task. If export storage is unavailable, the task can still return
a text report. Edits to drafts after publishing do not change snapshots; reopening a task does
not remove previously published files. Published files stay with the task on the daemon's
disk. This boundary restricts publication and downloads through the feature, not task code
running with the daemon user's filesystem permissions. No uploads, previews, or forwarding
to Telegram are provided by this route.

For the packaged web download integration test, run `nsh package . --target web` in
`app/`, then set `CUTIEPI_ARTIFACT_CHROMIUM` to a Chromium executable and run
`bun test test/task-artifacts.test.ts` from the repository root. Without that variable the
test still checks the runtime, persisted bytes, scope, and HTTP access without a browser.

Since M9 a task in these answers may also carry `reopened`: how often it was reopened after it had finished, by the person or, since M10, by the assistant with its `message` tool (absent when never). A question in `GET /api/v1/tasks/:id` may carry `answeredBy`: `requester` (the session that delegated the task answered, normally the assistant on the person's behalf) or `person` (the person answered in the task's view). A question without it was answered by the requester.

For current daemons, `waiting` reflects a live unanswered question, not historical questions in the task record. A task view’s `pendingQuestionId` is that exact question ID or `null`; older daemons omit it. A closed or reopened task keeps previous questions as history.

Since M15 a question the requester answered carries `withPersonMessage`: `true` when the daemon attached the person's latest message of the main conversation to the answer, because the assistant answered in a turn that message started, and `false` otherwise. Only the person's own words approve an outward step (merging, sending, paying, deleting, accepting terms), so a client can show "answered by the assistant, with your message". It is absent for the person's own answers and in records from before M15.

Since M20 a task may be part of a tree; see [Subtasks](#subtasks) below.

Since M22 a finished task may carry `review`: what the review of it did. See [Reviews of finished tasks](#reviews-of-finished-tasks) below.

Since M10 a running task may carry `progress`: `{"text": "Read 40 of 120 invoices.", "at": "…"}`, the latest line its session noted about where it stands, and when. It is one line, at most 200 characters. It is absent until the session notes something, and gone once the task has closed. A change of it comes as a `task` event like any other change; it does not wake the assistant. `/tasks` in a text channel shows it under the task.

#### Subtasks

Since M20 a background task that the assistant (or a trigger) started may split its work: each `delegate` call of its session starts a subtask. There is one level: a subtask cannot start tasks of its own. A subtask's result and questions go to the task that started it (its parent), never to the assistant or the person, and the parent reports the combined result as usual. In `GET /api/v1/tasks`, `GET /api/v1/tasks/:id`, the `task` and `tasks` events and the `task` of `GET /api/v1/tasks/:id/messages`:

```json
{ "id": "t4", "status": "running", "brief": "Total the invoices and list the January renewals.", "tokens": 3120, "tokensWithSubtasks": 41877, "waiting": false,
  "subtasks": [{ "id": "t5", "status": "done", "brief": "Total the 2025 invoices in invoices/2025.", "waiting": false },
               { "id": "t6", "status": "running", "brief": "List the contracts in contracts/ that renew in January.", "waiting": true }], "createdAt": "…", "updatedAt": "…" }
{ "id": "t5", "status": "done", "parent": "t4", "brief": "Total the 2025 invoices in invoices/2025.", "tokens": 20511, "waiting": false, "createdAt": "…", "updatedAt": "…" }
```

| Field | On | Meaning |
|---|---|---|
| `parent` | a subtask | The id of the task that started it. Absent on every other task |
| `subtasks` | a task that started subtasks | Each subtask, oldest first: `id`, `status` (`running`, `done`, `failed`), `brief` (cut at 200 characters; a client makes its label from it as from any brief) and `waiting` (it waits for an answer to a question). Absent when the task started none. A subtask never has `subtasks` |
| `tokens` | every task | The tokens this task's own session spent, over all its openings. A parent's `tokens` leave its subtasks out |
| `stoppedByParent` | a failed subtask, and its entry in `subtasks` | `true`: its parent stopped it at the person's request (see below). Absent otherwise, and gone once it is reopened |
| `tokensWithSubtasks` | a task that started subtasks | Its own `tokens` plus every subtask's `tokens`, over all openings. The token budget is measured against this: in each opening of the parent, what the parent and its subtasks spend together may not pass the budget |

The rules, which the daemon enforces:

- Budget and time. A subtask's tokens count against its parent's budget as they are spent. When the parent's budget runs out, the parent fails with `failure` `killed: token budget of N exceeded (M spent, K of it by its subtasks)`, and its running subtasks stop with it. A parent's time limit keeps running while it waits for its subtasks.
- No subtask outlives its parent. When a parent ends for any reason (cancelled, failed, timed out, out of budget), its running subtasks fail with `failure` `stopped with its parent task t4, which failed: <the parent's failure>`. Cancelling a subtask alone (`POST /api/v1/tasks/t5/cancel`) leaves the parent running; the parent gets the failed result like any other and goes on.
- Only the person calls a part off. Besides cancelling a subtask themselves, they can tell its parent, in their own words: in the parent's view (`POST /api/v1/tasks/t4/messages`), or in the main conversation, when the assistant passes it on with its `message` tool in that turn (the daemon attaches the person's message). The parent then stops the subtask with its `stop_subtask` tool; the daemon refuses that tool unless the parent's latest input is the person's own words, so a parent never stops a subtask on its own. A stopped subtask fails with `failure` `killed: stopped by its parent task t4 at the person's request: <short reason>` and `stoppedByParent: true`; the parent's conversation shows `subtask_stopped`, then the subtask's `subtask_result`, and the parent can report at once.
- The cap on live sessions is shared: each running subtask takes a place, and a parent that finds no free place is told so and carries on itself.
- A finished subtask is reopened only while its parent runs. Once the parent has finished, a message to the subtask is refused with `parent_not_running`; write to the parent, which can continue its subtask. A reopened parent keeps its subtasks and may reopen them.
- The assistant does not see subtasks in its own task list and cannot write to them.

#### Reviews of finished tasks

Since M22, after a background task that the assistant or a trigger started has ended, the daemon may start a separate session that looks back over what the task did and decides whether a way of working is worth keeping as a skill. Nothing in the settings turns it on or tunes it; it is the daemon's own behaviour (see `CUTIEPI_REVIEW_DAILY_RUNS` in `.env.example`, which also turns it off).

When a review runs, decided by the daemon:

- Only after a task that ended `done`, and only one the assistant or a trigger started: a subtask is never reviewed on its own, its parent's review reads the whole tree. A failed task (reported as failed, cancelled, out of time or budget) is not reviewed: as far as the daemon knows it did not find the way that works.
- Only when the task did enough to learn from, counted on its session files and its subtasks': at least 10 tool calls (bookkeeping like `report`, `progress` and `ask` left out), or a tool that failed and then worked with at least 3 calls, or the person's own words (a direct message, their answer to a question, a requester's message that carried their words) or a reopening with at least one call. A skill the task wrote itself starts the count again: what came before is what it already saved.
- One review at a time, never while the person is talking to the assistant (in a turn, or a message from them in the last few minutes, the same rule as follow-up checks), at most 10 a day. A review that finds no free place under the cap on live sessions waits for the next look. At most 5 wait; a sixth puts the oldest waiting one out unreviewed. The queue is in `reviews.json` and survives a restart; a review that was running when the daemon stopped waits again.
- A task reopened while its review waits leaves the queue; when it ends again, only what came after the earlier review counts.

What a review spends: its own time limit (10 minutes) and token budget (400,000 tokens), apart from the task's. Its tokens are never added to the task's `tokens`. It reads the task's conversation once, cut to at most 80,000 characters (and to half the model's context window), so it costs roughly that conversation as input per model call, usually one call (nothing kept) to three or four (a skill read and written), once per reviewed task. It runs on the background model, as a background task does.

In `GET /api/v1/tasks`, `GET /api/v1/tasks/:id`, the `task` and `tasks` events and the `task` of `GET /api/v1/tasks/:id/messages`:

```json
{ "id": "t3", "status": "done", "brief": "Export last week's orders.", "tokens": 48211, "waiting": false, "createdAt": "…", "updatedAt": "…", "finishedAt": "…",
  "review": { "state": "kept", "at": "…", "skills": [{ "kind": "created", "id": "added:weekly-order-export", "name": "weekly-order-export" }], "note": "Saved that tools/export-orders.sh needs --format csv." } }
```

| Field | Meaning |
|---|---|
| `review` | Absent: the task was not reviewed (it is running, failed, did too little, is a subtask, or reviews are off). |
| `review.state` | `queued` (waiting), `running`, `nothing` (it ended and kept nothing, the usual outcome; also when it ended without a verdict or was stopped) or `kept` (it changed skills) |
| `review.at` | When it reached this state |
| `review.skills` | With `kept`: each skill it changed in the end, `kind` `created`, `changed` or `removed`, with the skill's `id` and `name` as in `GET /api/v1/skills`. Taken from the daemon's skills index, not from what the reviewer said |
| `review.note` | With `kept`: the reviewer's own sentence on what it saved and why. Its text: show it as text |

Each change of the review sends the task's `task` event again. A task reviewed again after a reopening shows its latest review.

`GET /api/v1/tasks/:id/review` answers `{"review": null}` for a task that was not reviewed, 404 for an unknown task, and otherwise the whole record:

```json
{ "review": {
  "task": "t3", "state": "kept", "closedAt": "…", "reasons": ["tool_calls", "recovered"],
  "signals": { "toolCalls": 12, "recovered": 1, "personWords": 0, "reopened": 0 },
  "queuedAt": "…", "startedAt": "…", "endedAt": "…", "attempts": 1,
  "skills": [{ "kind": "created", "id": "added:weekly-order-export", "name": "weekly-order-export" }],
  "note": "Saved that tools/export-orders.sh needs --format csv.",
  "trace": { "ended": "finished", "ms": 9120, "tokens": 31877,
    "steps": [{ "tool": "read", "summary": "/home/ada/.cutiepi/pi-agent/skills/old-export/SKILL.md", "status": "ok", "output": "…" },
              { "tool": "write", "summary": "/home/ada/.cutiepi/pi-agent/skills/weekly-order-export/SKILL.md", "status": "ok", "output": "…" },
              { "tool": "review_verdict", "summary": "{\"outcome\":\"saved\",…}", "status": "ok", "output": "Recorded. The review is over." }] } } }
```

- `reasons`: why it was queued (`tool_calls`, `recovered`, `corrected`); empty when it was asked for by hand (the evals). `signals`: what was counted. `before`: present when the task was reviewed before a reopening, the time of the closing that earlier review looked back on.
- `trace` is the record of the reviewer's steps, like a follow-up check's: each tool call with a one-line summary, `ok` or `error` (a call the daemon refused is an `error`, with the reason as output), and the first 2,000 characters of its output, redacted like a task's conversation; at most 30 steps (`stepsLeftOut` counts the rest), kept on the 20 latest reviews. `ended` is `finished`, `timed_out`, `over_budget` or `failed` (with `detail`); `tokens` are the review's own. It is a record for the person: no model is given it.
- `attempts`: how often a session was started for it.

The reviewer is made like the follow-up checker, by the daemon and not by a prompt: its own short prompt, no context files, no skills loaded, and only these tools: `read`, `grep`, `find` and `ls` inside the workspace and the skills directory, `write` and `edit` only inside a skill's folder in the skills directory (checked on the resolved path, every link followed, a file with a second name elsewhere refused), `remove_skill` (only a skill a task or a review wrote, never one the person added or a bundled one), and `review_verdict`. No shell, no web, no connectors, no peer tools. What it writes is put down to the review of that task in the skills index (`createdByReview`, `changedByReview` below), and the assistant gets the same record of it as of a task's own change, saying it came from the review.

### Task conversations

A task has a conversation of its own, apart from the main one. The person opens a task, reads what its background session did and is doing, and talks to that session directly. The main conversation does not change: only the assistant speaks there, and nothing a task's session writes appears in it.

#### Reading it

`GET /api/v1/tasks/:id/messages?limit=50` returns the newest entries, oldest first:

```json
{
  "task": { "id": "t3", "status": "running", "brief": "…", "tokens": 5120, "createdAt": "…", "updatedAt": "…", "waiting": false },
  "live": true,
  "entries": [
    { "n": 1, "at": "…", "kind": "brief", "text": "Find a dentist near the office with a free slot next week." },
    { "n": 2, "at": "…", "kind": "assistant", "text": "Looking at the clinic's page." },
    { "n": 3, "at": "…", "kind": "step", "id": "call_7", "tool": "mcp__browser__browser_navigate", "summary": "https://example.com/booking", "status": "ok", "output": "…", "finishedAt": "…" },
    { "n": 4, "at": "…", "kind": "question", "questionId": "q2", "text": "Morning or afternoon?" },
    { "n": 5, "at": "…", "kind": "answer", "questionId": "q2", "text": "Morning.", "answeredBy": "person" },
    { "n": 6, "at": "…", "kind": "step", "id": "call_9", "tool": "bash", "summary": "curl -s https://example.com/slots", "status": "running" }
  ],
  "hasMore": false
}
```

- Paging is that of `GET /messages`: `before=<n>` gives the entries just before that one, `after=<n>` what is new since that one, and `limit` is 1 to 200. `before` and `after` together are refused with 400. An unknown task is 404.
- `live` is true while the task's session runs in the daemon. The conversation is read from the session's file, which Pi appends to as the session works, so reading never disturbs a running task, and a task that ended long ago reads the same way.
- `n` counts up from 1 and never changes for an entry. An entry that changes keeps its `n`: a step goes from `running` to `ok`. A client keeps entries by `n` and replaces one when it arrives again.

Each entry has `n`, `at` (when it was written) and `kind`:

| `kind` | Fields | What it is |
|---|---|---|
| `brief` | `text` | What the task was asked to do. Always `n` 1 |
| `assistant` | `text` | What the session wrote. Only the person reads this, here |
| `step` | `id`, `tool`, `summary`, `status`, `output`, `outputTruncated`, `outputChars`, `finishedAt` | One tool call. `summary` is one line, at most 160 characters, about what it was called with: the command, the file, the address, else its arguments as JSON. `status` is `running`, `ok`, `error`, or `interrupted` (it never finished and the session is no longer running). `output` is the first 2,000 characters of what the tool returned; when there was more, `outputTruncated` is true and `outputChars` gives the full length. `output` and `finishedAt` are absent while it runs |
| `person` | `text` | What the person said to the task directly |
| `requester` | `text`, `withPersonMessage` | What the session that gave the task (normally the assistant) wrote to it with its `message` tool: more to do, or a follow-up that reopened the task. Never the person's own words. `withPersonMessage` is `true` when the daemon attached the person's latest message of the main conversation to it (since M15; absent otherwise). Since M10 |
| `question` | `questionId`, `text` | The session asked something and waits for the answer |
| `answer` | `questionId`, `text`, `answeredBy`, `withPersonMessage` | The answer it got. `answeredBy` is `requester` (normally the assistant, on the person's behalf), `person`, or `nobody`: the question timed out or the task ended, and `text` says so. `withPersonMessage` is `true` when the requester answered and the daemon attached the person's latest message to the answer (since M15; absent otherwise) |
| `result` | `status`, `summary`, `failure`, `stoppedByParent` | The task closed: `done` or `failed`, with what it reported or why it failed. `stoppedByParent` is `true` when it was a subtask that its parent stopped at the person's request (since M20) |
| `reopened` | `by` | The task had finished, and a message opened it again. `by` is `person` or `requester` (since M10; absent in older records, which were all the person) |
| `notice` | `text` | Something the runtime told the session (a reminder to report, that the task was reopened, what the person said to one of its subtasks), or a model request that failed |
| `subtask_started` | `taskId`, `text` | The task started a subtask (since M20). `taskId` is the subtask's id, `text` its brief. Placed where the session called `delegate` |
| `subtask_question` | `taskId`, `questionId`, `text` | A subtask asked this task something and waits (since M20). The task answers with its `reply` tool, which shows as a `step` with tool `reply`; the person can answer it in the subtask's own conversation instead |
| `subtask_stopped` | `taskId`, `text` | The task stopped a subtask at the person's request, with its `stop_subtask` tool (since M20). `text` is the short reason it gave. The subtask's `subtask_result` (failed) follows. A refused `stop_subtask` stays a `step` with `status` `error` |
| `subtask_result` | `taskId`, `status`, `text` | A subtask's result reached this task (since M20). `status` is `done` or `failed`; `text` is what the subtask reported, or `The task failed: <failure>.` with what it reported after that |
| `peer` | `text` | A message from another session that is none of the above, for example in tasks from before M20 |

- `text` of `brief`, `assistant`, `person`, `requester`, `subtask_started`, `subtask_question`, `subtask_result` and `peer` is cut at 20,000 characters, with `truncated: true`.
- A client shows the steps in a compact form and the `assistant`, `person`, `question` and `answer` entries as the conversation. `ask` and `report` calls are not steps: they show as `question` and `answer`, and as `result`.
- A `delegate` call that started a subtask is not a step: it shows as `subtask_started`. While the subtask is being created it is a `step` with tool `delegate` and `status` `running`; once the subtask exists the entry comes again with the same `n` as `subtask_started`. A `delegate` call that was refused (the cap on live sessions was full) stays a `step` with `status` `error`, and its `output` says why.
- The conversation of a parent shows its tree in order: each `subtask_started`, then each `subtask_question` and `subtask_result` as they arrived, between the parent's own entries. A client links `taskId` to that subtask's own conversation. A subtask's conversation is that of any task: its `question` entries are the questions it asked its parent, and an `answer` with `answeredBy` `requester` came from the parent task (never with `withPersonMessage`: the daemon attaches the person's words only to what the assistant sends).
- The daemon's own secrets (the channel token, the keys and the bot token in the settings, webhook secrets, the live view's token) are replaced by `[redacted]` wherever they appear, also when a session came across one while it worked.
- Fields may be added. A client ignores what it does not know, and shows an entry of an unknown `kind` as nothing, or as a plain line.

#### Following it live

Send `{"type": "follow_task", "taskId": "t3"}` on the WebSocket, then fetch `GET /api/v1/tasks/t3/messages`. The answer `task_following` has `lastEntry`, the newest `n` at that moment. From then on:

- `task_entry` carries each new entry, and each entry that changed, with the same `n`. An entry may arrive more than once and also be in the page fetched; keep the newest by `n`.
- `task_delta` carries pieces of what the session is writing, for showing it as it is written. It is not an entry: the next `assistant` entry replaces what the deltas showed. The daemon's secrets are replaced with `[redacted]`, as in the entries. When a piece ends with what could be the start of a secret, that end is held back until the next piece shows whether it is one, so a secret split across pieces never goes out.
- `{"type": "unfollow_task", "taskId": "t3"}` stops it. Closing the connection stops all of it.

Only a client that follows a task gets these three. The main channel's events are unchanged for clients that follow nothing; the `task` event still says when a task's status changes.

#### Talking to it

`POST /api/v1/tasks/:id/messages` with `{"text": "…"}`, or `{"type": "task_message", "taskId": "t3", "text": "…"}` on the WebSocket. The person's words go to the task's session and nowhere else. What they do depends on the task:

| `outcome` | When | What happens |
|---|---|---|
| `answered` | The task waits for an answer to a question | The text is the answer, exactly as if the assistant had answered it, and the task carries on. The question is recorded as answered by the person. `questionId` names it. If the assistant tries to answer it later, it is told that the person already did |
| `steered` | The task is working | The text reaches the session as the person's own message. It is read as soon as the step running now has finished (a running command is not interrupted), before the session's next model call. If the session is about to report, it reads the message first |
| `reopened` | The task has finished: done, failed, cancelled or timed out | The task's session is resumed from its file, with everything it did before, and is told the task was reopened. The task is `running` again with the same id, and when it reports again its result reaches the assistant as the first did |

Messages to one task are handled one after the other, in the order they came: two that reach a finished task together reopen it once, and the second steers the reopened session. The assistant's own messages to a task (its `message` tool, since M10) go through the same queue, so a task the person and the assistant write to at once is reopened once too. A message that would reopen a task while the conversation is being handed over to a new front session waits for the handover, so the result reaches the new session; a handover asked for while such a message is being handled is refused with `task_starting`. Tasks that are running when the conversation is handed over go with it: from then on their results and questions reach the new front session.

The answer is 202 with `{"delivered": true, "outcome": "steered"}` (and `questionId` for `answered`). A message that could not be delivered is 409 with `{"delivered": false, "code", "reason"}`, or 404 with `code` `unknown_task`. `reason` is English text for a person; `code` is stable:

| `code` | Cause |
|---|---|
| `unknown_task` | There is no such task (404). |
| `live_sessions_full` | Reopening needs a background session, and as many are running as the limit allows. Nothing is queued: try again when one has finished. |
| `transcript_missing` | The task's session file is gone, so it cannot be reopened. |
| `no_model` | No model is configured, so a finished task cannot be reopened. |
| `task_busy` | The task's session is just closing, or the conversation with the assistant was being handed over for too long. Try again in a moment. |
| `task_not_live` | The ledger says running, but no session runs it in this daemon. |
| `reopen_failed` | The session could not be started again. |
| `parent_not_running` | The task is a subtask whose parent has finished, so it cannot be reopened on its own (since M20). Write to the parent task instead. |
| `shutting_down` | The daemon is stopping. |

New codes may be added; a client treats an unknown one like a generic refusal. An empty `text` is 400.

To answer the exact question shown on a task page, use authenticated `POST /api/v1/tasks/:id/questions/:questionId/answer` with `{"text":"…"}`. In the task’s existing serialized turn, it delivers the person’s words only if the indicated question is still waiting. A replaced, timed-out or already-answered question gives 409 `question_changed`, without steering or reopening the task. A task-page draft that is not an answer uses `POST /api/v1/tasks/:id/continue`; it also returns `question_changed` if a question became pending. Both routes run with the same token and task permissions as ordinary messages. Clients keep refused drafts and do not retry either route through the unscoped messages route. The legacy client channel and messages route keep their earlier semantics.

What stays the same:

- The runtime's limits apply to a task that is talked to. Talking does not reset its time limit. A reopened task gets a new time limit from the moment it is reopened, and the whole token budget again for that opening; its `tokens` keep adding up over all openings. The cap on live sessions counts it like any other.
- The person's words never enter the main conversation's history (`GET /messages`) and are not searched by `GET /memory/search`. The assistant keeps a record of each exchange, which does not start a turn: it knows that the person told the task something, or answered its question, and what.
- A reopened task that a trigger started reports as work the person asked for: the assistant always passes its result on.
- When the conversation was replaced since the task started, a reopened task reports to the conversation of now.
- A subtask is talked to like any task: the person's words answer its question, steer it, or reopen it (while its parent runs). The record of the exchange goes to the parent task's session, not to the assistant, and starts no turn there; the parent hears what the person said and folds it into its own result. A reopened subtask reports to its parent again.

### Triggers

`GET /api/v1/triggers`

```json
{ "triggers": [{ "name": "morning-mail", "title": "Morning mail", "kind": "cron", "schedule": "30 7 * * *", "timezone": "Pacific/Auckland", "nextRunAt": "2026-12-14T18:30:00.000Z", "brief": "…", "fired": 12, "dropped": 0, "lastFiredAt": "…" }] }
```

`PUT /api/v1/triggers/:name` creates or replaces one:

```json
{ "kind": "cron", "schedule": "30 7 * * *", "timezone": "Pacific/Auckland", "brief": "Check the inbox for mail that needs an answer today.", "title": "Morning mail" }
```

- `title` is optional: a few words that name the trigger for the person, where `name` is an internal slug and `brief` the full instruction for the background session. It is one line of at most 40 characters after trimming; a longer one, a line break or a value that is not text is refused with 400 rather than cut. An empty one means no title. A trigger without a title has no `title` field, and a client shows something short of its own, such as the start of the brief.
- PUT replaces the whole trigger: sent without `title`, the trigger has none afterwards, even if it had one.
- `kind` is `cron` (five fields), `at` (one moment, such as `2026-12-13T09:00`) or `webhook` (no schedule).
- For cron only, optional `timezone` is a named IANA zone (e.g. `Pacific/Auckland` or `UTC`), not a numeric UTC offset. Omitting it uses daemon local time, including when replacing an existing trigger. Invalid values or a timezone on a non-cron trigger return 400.
- For scheduled recurring jobs, `nextRunAt` is the next UTC instant from the daemon’s active Croner job, returned by PUT and GET. Clients format this timestamp rather than evaluating the cron pattern.
- `minIntervalMinutes` is optional: a firing closer than this to the last one is dropped.
- The name is lowercase letters, digits and hyphens.
- For a webhook the answer also holds `secret` and `path`. The secret is shown here and nowhere else. The caller posts to `path` with `Authorization: Bearer <secret>`.

`DELETE /api/v1/triggers/:name` removes one. `POST /api/v1/triggers/:name/fire` runs it now and answers `{"outcome": "started"}` or says why the firing was dropped.

### Follow-ups

Things the assistant keeps an eye on for the person (since M17): a price, a delivery, a reply, a status. The assistant adds one when the person asks it to watch something; a read-only checker looks when it is due, and the assistant hears only about a change that matters, an end, or an item that cannot be checked, and decides whether the person hears about it. A follow-up is not a trigger: a trigger runs a task on a schedule and reports every time; a follow-up watches one state and stays quiet while it does not change. The two are kept apart (`triggers.json` and `followups.json`).

`GET /api/v1/followups`

```json
{ "followups": [{
  "id": "f1",
  "title": "大阪机票降价",
  "goal": "The fare of the 2 March flight Shanghai to Osaka; the user books below 2000 yuan.",
  "check": "https://example.com/fares/sha-kix",
  "endWhen": "Booked, or below 2000 yuan.",
  "everyMinutes": 360,
  "nextDueAt": "2026-12-13T15:00:00.000Z",
  "lastObservation": "Lowest economy fare 2380 yuan.",
  "lastObservedAt": "2026-12-13T09:00:00.000Z",
  "lastCheckedAt": "2026-12-13T09:00:00.000Z",
  "history": [{ "n": 4, "at": "2026-12-13T09:00:00.000Z", "verdict": "unchanged", "observation": "Lowest economy fare 2380 yuan.", "reason": "due", "hasTrace": true }],
  "checksMade": 4,
  "unknownStreak": 0,
  "unknownReported": false,
  "checking": false,
  "status": "active",
  "createdBy": "019b…",
  "createdAt": "…",
  "updatedAt": "…"
}] }
```

- `title` is one line of at most 40 characters, for the person. `goal` (what is watched and why), `check` (where and how to look) and `endWhen` (what ends it) are what the assistant wrote for the checker, at most 1000 characters each.
- `everyMinutes` is 60 to 43,200 (an hour to 30 days). `nextDueAt` is when it is checked next, if nothing checks it earlier (see below).
- `backoffMinutes` is present while the item backs off (since the second round of M17): it reached the unknown limit, the assistant was told, and the checks after that still could not find out. Each further unknown doubles the interval in use, up to a week (or the item's own interval when that is longer), and `nextDueAt` follows it. A verdict that is not unknown, or a new way of checking or a new interval set by the assistant, removes it and the item's own `everyMinutes` applies again. A client shows something like "cannot be checked, looked at only every 4 days".
- `lastObservation` and `lastObservedAt` are the last state a check established. They are absent until a check found something out. A check that could not find out does not replace them.
- `lastCheckedAt` is the last check, whatever came of it.
- `history` holds the most recent checks, oldest first, at most 10. Each has `n`, `at`, `verdict`, `observation`, `reason`, `hasTrace` and, for `changed` and `done`, `note` (one sentence for the person) and `evidence` (links and quoted lines, at most 5). `n` counts the item's checks from 1 and never changes for a check; `checksMade` is the `n` of the latest. `hasTrace` says whether the record of what the check did is kept (see below): it is kept for the 3 most recent checks of an item.
- `verdict` is `unchanged` (no material change), `changed` (something new that matters to the person), `done` (the end condition is met) or `unknown` (the check could not find out: nothing found, a tool failed, or the check ended without a verdict for this item). Unknown is never counted as unchanged.
- `reason` is `due` (its time had come), `idle` (the conversation had been idle, see below) or `now` (someone asked for a check).
- `unknownStreak` counts unknown verdicts in a row. `unknownReported` is true once the assistant has been told that the item cannot be checked; both start again at the next verdict that is not unknown.
- `checking` is true while a check session is looking at the item: from the moment the session started (it got its place under the cap on live sessions) until its verdict is recorded, or the check ended without one (then it counts as unknown). A `followups_changed` event is sent when it turns true and again when it turns false; the event in between that carries the recorded verdict still shows it true. It covers every check, those the daemon starts (due, idle) and those asked for with `POST .../check`. A check that never started, for lack of a place, never sets it. It is runtime state, not saved: after a restart every item is false. While any item is `checking`, `POST .../check` answers 409 `checking` (one check runs at a time). Since the fourth round of M17; an older daemon has no field.
- `status` is `active`, `done` (the checker found the end condition met, or the assistant ended it as done) or `cancelled`. An item that ended has `endedAt` and `endReason`.
- `createdBy` is the session id of the assistant's conversation that added it.
- Fields may be added. Observations, notes and evidence are what the checker read on pages: show them as text, never as markup.

`GET /api/v1/followups/:id` answers `{"followup": {…}}`, or 404.

`GET /api/v1/followups/:id/checks/:n` answers one check with the record of what the check session did, so that a person can see why it said what it said, an unknown in particular:

```json
{ "check": {
  "n": 4, "at": "…", "verdict": "unknown", "observation": "The check ended without a verdict for this item (finished).", "reason": "due",
  "trace": {
    "ended": "finished",
    "ms": 8123,
    "tokens": 5120,
    "items": ["f1", "f2"],
    "steps": [
      { "tool": "web_fetch", "summary": "https://example.com/fares/sha-kix", "status": "error", "output": "No answer from https://example.com/fares/sha-kix within 15 seconds." },
      { "tool": "read", "summary": "notes/fares.txt", "status": "ok", "output": "…", "outputTruncated": true, "outputChars": 12034 }
    ]
  }
} }
```

- `ended` is how the session ended: `finished`, `timed_out`, `over_budget` or `failed` (with `detail`). `ms` is how long it ran, `tokens` what it spent. `items` are the follow-ups checked by the same session: its steps may concern any of them, and each of those items keeps the same record.
- `steps` are its tool calls in the order they were made, at most 30 (`stepsLeftOut` counts the rest). `summary` is one line about what the call was given (the address, the path, the query, else its arguments), at most 160 characters. `status` is `error` when the tool failed, when the checker's guard refused the call, or when the call never finished because the session was stopped. `output` is the first 2,000 characters of what the tool returned, with `outputTruncated` and `outputChars` when there was more. These are the caps of a task's conversation, and the daemon's secrets are replaced by `[redacted]` the same way.
- 404 when there is no such follow-up, when it has no check `n`, or when check `n` is too old for its record to be kept (the check itself may still be in `history`, with `hasTrace` false). 400 when `n` is not a whole number of at least 1.
- The record is data: summaries and outputs hold text from web pages and files, which anyone could have written. A client shows it as literal text, never as markup or links it follows by itself. The daemon never gives it to a model: neither the next check nor the assistant reads it.

`POST /api/v1/followups/:id/end` with an optional `{"reason": "…"}` ends an active item as `cancelled` and answers `{"followup": {…}}`. An item that has ended already is 409 with `code` `not_active`; an unknown one is 404.

`DELETE /api/v1/followups/:id` removes it, active or not, with its history: `{"removed": true}`, or 404.

`POST /api/v1/followups/:id/snooze` pauses automatic checks (including idle checks) for one hour from the daemon’s current time. It answers `{"followup": {…}}` with the stored `snoozedUntil` and the resulting `nextDueAt`. A later due time and the recurring interval stay as they were. A manual check is still allowed and does not cancel the pause. Unknown items return 404 with `code: "unknown_followup"`; ended items or ones with a check already selected return 409 with `not_active` or `checking`. Ending a snoozed item works as usual.

`POST /api/v1/followups/:id/check` checks one active item now: 202 with `{"started": true}`. The result arrives as a `followups_changed` event once the check has ended (and, if it found a change, possibly as a message from the assistant). A check asked for this way does not wait for the item to be due or for the conversation to be idle, and the daily cap does not refuse it, though it counts toward it. It is refused with 409 and `{"started": false, "code", "reason"}`:

| `code` | Cause |
|---|---|
| `unknown_followup` | There is no such follow-up (404). |
| `not_active` | The follow-up has ended. |
| `checking` | A check is running. One runs at a time. |
| `no_model` | No model is configured. |

A check that cannot get a place under the cap on live sessions does not run; the item keeps its time and is checked by a later one.

A finding is saved with its check verdict in `followups.json`. Before offering the finding to the front session, the daemon records the attempt there (in flight, with the number of attempts and the time). The finding is removed once the outbox has taken the assistant's message about it, or the assistant read it and chose to say nothing. If the daemon restarts, or the assistant's turn fails or ends without reading it, the finding is offered again, a minute later at the earliest after a failed turn, unless the outbox already holds or has sent a message about it; the check is not repeated. After three attempts the finding is no longer offered, and its check includes `notification: "unconfirmed"`. The same field marks a check whose message the outbox dropped as a duplicate. These are the only two cases; older checks omit it.

There is no route that adds, edits or records an observation of a follow-up: the assistant adds and changes them in the conversation, and only the runtime records what a check found.

When checks run, all decided by the daemon:

- An active item when it is due.
- Also, once the person has not written in the main conversation for `CUTIEPI_FOLLOWUP_IDLE_S` (3 hours by default), every active item not checked since their last message.
- Never while the person is talking to the assistant: while the assistant is in a turn, or within `CUTIEPI_FOLLOWUP_RECENT_S` (5 minutes) of the person's last message. Checks wait until then.
- Items due at the same time are checked by one session, at most 8 per session.
- At most `CUTIEPI_FOLLOWUP_DAILY_RUNS` check runs per local day (24 by default). After that, due items wait until the next day, and the daemon's log says so. The day is the one of the time zone selected for quiet hours (`quietHoursTimezone` in the settings), or the daemon's clock when none is selected.
- Quiet hours do not stop checks. They hold what the assistant says about a finding, as for any message nobody asked for in that moment, and the outbox drops a repeat.

### Memory

The user sees one conversation that never ends. Underneath, the assistant's context is replaced from time to time, and each replaced stretch leaves a summary. These calls let a client show what the assistant remembers and where it comes from.

- `GET /api/v1/notes` gives `{"version": 3, "text": "…"}`: the assistant's durable notes about the user. Read only.
- `GET /api/v1/memory/conversations` lists the earlier stretches, newest first:

```json
{ "conversations": [{ "session": "…", "title": "Passport and dentist", "endedAt": "…", "messages": 4, "points": [{ "text": "The passport expires in March 2027", "from": 1, "to": 2 }] }] }
```

  Each point of a summary names the raw messages it rests on, `m<from>` to `m<to>` of that session.
- `GET /api/v1/memory/search?q=passport&limit=8` searches summaries and raw messages by words and by meaning. It takes a few seconds. Results are either `{"kind": "summary", "text", "title", "session", "from", "to", "at"}` or `{"kind": "message", "role", "text", "session", "n", "at"}`. The search always returns its closest matches, so a client shows them as candidates, not as answers. `limit` is 1 to 30.
  It covers only the conversation the person had: the summaries, and the user's messages and the assistant's replies in the earlier conversations and the current one. Background sessions' transcripts, peer messages and tool results are left out, so `role` is `user` or `assistant`.
- `GET /api/v1/memory/messages?session=…&from=1&to=2` returns the raw messages behind a pointer, at most 40 at a time: `{"session": "…", "messages": [{"n": 1, "role": "user", "text": "…", "at": "…"}]}`.

### Browser

- `GET /api/v1/browser` gives `{"enabled": true, "viewLink": "http://…/?token=…", "control": "assistant", "task": "t2"}`. The link signs in to the live view. Whoever opens it can operate a browser that is logged in as the user, so it is for the user's own devices. `control` is `nobody`, `assistant` (a task holds the browser, named in `task`) or `user`.
- `POST /api/v1/browser/takeover`: the user operates the browser themselves, to log in for example. From then on every browser call of every task waits. Nothing else about the task stops.
- `POST /api/v1/browser/handback`: the waiting calls go on. A takeover that is not handed back ends by itself after 15 minutes (`CUTIEPI_BROWSER_TAKEOVER_MAX_S`), and the user is told.
- Both answer `{"browser": {…}}` with the new state, or 409 when the daemon runs without a browser.

### Conversation

- `POST /api/v1/session/new` replaces the assistant's conversation with a fresh one that starts from the notes and a handoff. Tasks still running go with the conversation (since M14): their results and questions reach the new one. It answers `{"started": true, "previous": "<title of the handoff>"}`, or 409 with `{"started": false, "code", "reason"}`. `reason` is English text for a person; `code` is stable and says why:

  | `code` | Cause |
  |---|---|
  | `turn_in_progress` | The assistant is in the middle of a reply. |
  | `task_starting` | A trigger is creating a task, or a message to a task is being handled, at this moment. Try again in a moment. Before M14 this was `tasks_running`, sent while any task of the conversation was running; running tasks no longer refuse. |
  | `rotation_in_progress` | A new conversation is already being started. |
  | `nothing_to_hand_off` | Nothing has been said in this conversation yet. |

  New codes may be added; a client treats an unknown one like a generic refusal.

### Settings

What the app's settings window reads and changes. A value saved here goes to `settings.json` in the data directory and wins over the environment; the environment supplies the rest and the defaults. Changes take effect without a restart.

`GET /api/v1/settings`

```json
{
  "models": {
    "main": { "baseUrl": "https://api.example.com/v1", "id": "some-model", "apiKeySet": true, "contextWindow": 128000, "maxTokens": 8192, "effort": "high", "efforts": ["low", "medium", "high", "ultra"], "webSearch": "off" },
    "background": null,
    "checker": { "baseUrl": "https://api.example.com/v1", "id": "small-model", "apiKeySet": true, "contextWindow": 128000, "maxTokens": 8192, "effort": null, "efforts": [], "webSearch": "off", "inherited": ["baseUrl", "apiKey", "contextWindow", "maxTokens", "webSearch"] },
    "ready": true,
    "fallbackEfforts": ["minimal", "low", "medium", "high", "xhigh", "max"]
  },
  "search": { "model": "local/multilingual-e5-small", "available": ["local/all-minilm-l6-v2", "local/multilingual-e5-small"] },
  "telegram": { "tokenSet": true, "chatId": null, "state": "running", "bot": "my_cutiepi_bot", "waiting": [{ "chatId": 123456, "name": "Ada", "at": "…" }] },
  "quietHours": "23:00-08:00",
  "quietHoursTimezone": null,
  "voice": { "style": "qwen", "baseUrl": "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1", "id": "qwen3-asr-flash", "apiKeySet": true, "language": null, "ready": true, "maxBytes": 10485760, "maxSeconds": 300, "accepts": ["audio/webm", "audio/ogg", "audio/opus", "audio/wav", "audio/mpeg", "audio/aac", "audio/flac", "audio/amr", "audio/aiff", "audio/x-ms-wma"] }
}
```

- `models.background` is `null` when background sessions run on the main model. Otherwise it has the same fields; an endpoint or key it does not have of its own is the main model's, and so is the effort, where the background model may have it (its `efforts` are not known, or include it).
- `models.checker` is the model follow-up checks run on (checks run repeatedly, so a cheaper model can be chosen for them), or `null` when they run on the background model (or on the main model when there is no background model). It has the background model's fields and rules, but it follows the background model in effect: what it does not have of its own (endpoint, key, context window, output limit, effort, `webSearch`) is the background model's, or the main model's when there is no background model. Background tasks are not affected. `CUTIEPI_CHECKER_MODEL`, `_BASE_URL`, `_API_KEY`, `_CONTEXT_WINDOW` and `_MAX_TOKENS` give it from the environment; a saved `null` wins over them. A daemon from before this field has no `checker`.
- `models.background.inherited` (and `models.checker.inherited`) lists the fields whose value shown is the main model's because the background model has none of its own: any of `baseUrl`, `apiKey` (for `apiKeySet`), `contextWindow`, `maxTokens`, `effort` and `webSearch`. A field not in it was set for the background model, in the settings or by the environment's `CUTIEPI_BACKGROUND_*`, even when its value equals the main model's. So a client can show "same as the main model" for `["effort", "webSearch"]` and the value itself otherwise. For `effort` it means "follows the main model": the value is the main model's effort, or `null` when this model cannot take that level. A background model whose `efforts` are `[]` has its own answer for the effort (none), so `effort` is not listed. Setting a field to `null` in PATCH puts it back in the list. For the checker model the values come from the background model in effect, so "inherited" there means "the same as background tasks". A daemon from before this field has none; the main model has none.
- `effort` is the thinking effort asked of the model, or `null` for none: then nothing extra is sent and the endpoint decides. An effort is the endpoint's own word for a level (`low`, `xhigh`, `ultra`, `none`, ...) and is sent verbatim as `reasoning_effort`; `none` is sent as `"none"`, which is not the same as `null` (for the few hosts Pi recognises by address, such as OpenRouter or DeepSeek, it goes in their own field instead; see `docs/pi-facts.md`).
- `webSearch` is `"endpoint"` or `"off"` (the default): whether the assistant's web searches on this model use the endpoint's own web search (since M18, see [Web search](#web-search) below). The background model has the main model's choice unless it has one of its own.
- `efforts` is what the endpoint said about the model's levels when it was chosen from the endpoint's list: its efforts in the endpoint's order, `[]` when the model does not reason (it is then never sent an effort, whatever `effort` holds), or `null` when not known. A client offers these, or `models.fallbackEfforts` when they are `null`.
- A daemon from before efforts has none of `effort`, `efforts` and `fallbackEfforts`. A daemon from before M18 has no `webSearch`: a client hides the switch then.
- `models.ready` is false while no usable main model is configured: an endpoint, a model name and a key. Until then a message to the assistant gets one answer, an `error` saying that no model is configured, and no model is called.
- `search.available` lists zg's local embedding models. Only these can be chosen: a remote model would send every transcript to a third party.
- `telegram.state` is `off` (no token), `starting`, `running` or `error`, with `error` saying what went wrong, for example a token Telegram did not accept. `bot` is the bot's user name once Telegram has said it. `waiting` lists the chats that wrote to the bot while no chat was bound, newest first, at most five, kept in memory only. Only the bound chat is ever served.
- `quietHours` is `"HH:MM-HH:MM"`, or `"off"`. `quietHoursTimezone` is a named IANA time zone (for example `Pacific/Auckland` or `UTC`) or `null` for the daemon’s local clock. Older daemons omit the field.
- Secrets are never returned, only whether one is set.
- `voice` is speech to text (since M16), described under [Voice](#voice).

`PATCH /api/v1/settings` with any part of:

```json
{
  "models": { "main": { "baseUrl": "…", "id": "…", "apiKey": "…", "contextWindow": 128000, "maxTokens": 8192, "effort": "high", "webSearch": "endpoint" }, "background": null, "checker": { "id": "small-model" } },
  "search": { "model": "local/multilingual-e5-small" },
  "telegram": { "token": "…", "chatId": 123456 },
  "quietHours": "23:00-08:00",
  "quietHoursTimezone": "Pacific/Auckland",
  "voice": { "style": "qwen", "baseUrl": "…", "id": "qwen3-asr-flash", "apiKey": "…", "language": "zh" }
}
```

- Every field is optional. `apiKey` and `token` are write-only: text sets, `null` clears, leaving it out keeps it. `baseUrl`, `id` and `chatId` also take `null` to clear. A cleared value does not fall back to the environment. `effort` takes one word of letters, digits, hyphens and underscores (at most 32 characters) or `null`; on the background model `null` means the main model's effort. `efforts` takes a list of such words (at most 32, kept in order, each once), `[]` or `null`. A new `id` without `efforts` in the same change forgets the efforts saved for the old one. `webSearch` takes `"endpoint"`, `"off"` or `null`; on the main model `null` is `"off"`, on the background model it means the main model's choice.
- `background: null` makes background sessions use the main model. An object changes the fields it holds; it needs a model name, given here or saved before. `checker` works the same way: `null` makes follow-up checks use the background model, an object needs a model name, and a field set to `null` follows the background model again. A check already running keeps the model it started on; the next check uses the new one.
- Binding a Telegram chat is setting `chatId` to one of the `waiting` chats.
- Omit `quietHoursTimezone` to keep it or set it to `null` to use the daemon’s clock again. Numeric UTC offsets are refused. A named zone follows daylight saving time, including gaps and repeats.
- The answer is the new view, as from `GET`. When anything is wrong the answer is 400 with `{"error": "…", "field": "models.main.baseUrl"}`, naming the first wrong field as a dotted path, and nothing is saved. Unknown fields are refused the same way.
- A new main model or effort is used from the conversation's next turn; a turn that is under way finishes on the model it started with. Background sessions started afterwards use the new background model. A new token restarts the bot, `null` stops it. A new search model rebuilds the index on the next search. New quiet hours hold the next message nobody asked for; messages held already keep their time.

`POST /api/v1/settings/models/test` with `{"which": "main", "baseUrl": "…", "id": "…", "apiKey": "…", "effort": "high"}` sends one small request (a chat completion of one token, 15 seconds at most) to a model endpoint. `which` is `main`, `background` or `checker` (each after falling back, as above); the other fields are optional and replace the saved values for this check only (`effort: null` tests without one). With an effort the request carries `reasoning_effort` and caps the answer with `max_completion_tokens` (reasoning models refuse `max_tokens`), so an endpoint that refuses the effort says so here. Nothing is saved. The answer is `{"ok": true, "ms": 840}` or `{"ok": false, "error": "the endpoint refused the API key (HTTP 401): …"}`. The error never contains the key. A body that is not valid is 400 with `error` and `field`. The saved key is sent to the saved address only: a `baseUrl` on another server (another scheme, host or port) without an `apiKey` in the same request is 400 with `field: "apiKey"`. Of a failed answer only the HTTP status and the message of a JSON error body are quoted, never a page.

`POST /api/v1/settings/models/search-test` with `{"which": "main", "baseUrl": "…", "id": "…", "apiKey": "…"}` asks the endpoint's own web search one question that only a search can answer (today's top news headlines), in the request a search makes (below), 45 seconds at most. `which` is `main`, `background` or `checker`; the other fields are optional and replace the saved values for this test only, as for the model test; the switch does not have to be on, since this is how to find out whether to turn it on. As for the model test, a `baseUrl` on another server needs its own `apiKey`, and a failed answer is quoted only as far as its JSON error message. Nothing is saved. The answer is

```json
{ "ok": true, "searched": true, "searches": 1, "answer": "13 December 2026: …", "tokens": { "input": 7012, "output": 160, "total": 7172 }, "ms": 6400 }
```

- `searched` is `true` when the endpoint's own count says it searched (a number in `usage` whose name says search, such as `magpie_searches`), `false` when that count is 0, and `null` when the endpoint gives no count: then whether it searched could not be confirmed, and `answer` (the answer's first line, at most 300 characters) is what a person can judge it by. `searches` is that count, or `null`.
- `tokens` is what the endpoint said the request cost (`input` includes the search results it put into the prompt), or `null` when it did not say.
- `{"ok": false, "error": "the endpoint answered with an error (HTTP 400): Unrecognized request argument supplied: web_search_options"}` when the endpoint refused the request, could not be reached or did not answer in time. The error never contains the key. A body that is not valid is 400 with `error` and `field`.

`POST /api/v1/settings/models/list` with `{"which": "main", "baseUrl": "…", "apiKey": "…"}` asks the endpoint which models it offers (`GET {baseUrl}/models` with the key, 10 seconds at most). `baseUrl` and `apiKey` are optional and replace the saved values for this call only, so a client can list models before saving; for `background`, what it does not have of its own is the main model's, and for `checker` the background model's, as above. As for the model test, a `baseUrl` on another server needs its own `apiKey`, and a failed answer is quoted only as far as its JSON error message. Nothing is saved. The answer is

```json
{ "ok": true, "models": [
  { "id": "group/model-a", "name": "Model A", "efforts": ["low", "medium", "high", "ultra"], "contextWindow": 1000000, "maxTokens": 128000 },
  { "id": "group/model-b", "efforts": [] },
  { "id": "model-c" }
] }
```

sorted by `id`, one entry per id, at most 1000. Each model carries what the endpoint said about it, and a field it did not say is absent: `name` from `display_name` (or `name`) when it differs from the id; `efforts` from `reasoning_levels`, else from `supported_reasoning_levels[].effort`, in the endpoint's order, words that cannot be an effort left out, and `[]` when `reasoning` is false; `contextWindow` from `context_window`, else `context_length`, else `max_input_tokens` (whole numbers of at least 1024 only, as the settings take); `maxTokens` from `max_output_tokens` (at least 16). The answer is otherwise or `{"ok": false, "error": "…"}` when the endpoint could not be reached, refused the key, or did not answer with a list (an empty list is such an answer). The common shapes are read: `{"data": [{"id": …}]}` (OpenAI), `{"models": […]}` and a bare array, of objects or of names. A name with a space is left out, as it cannot be saved. The error never contains the key. A body that is not valid is 400 with `error` and `field`. Many endpoints list models; some do not, or route by names they do not list, so a model name can still be typed.

#### Web search

Since M18 the assistant can use the web search some model endpoints run on their own side. It is switched per model with `webSearch`, off by default.

- With it on, a session's `web_search` sends one separate request to the model's endpoint: `POST {baseUrl}/chat/completions` with `{"model": "<id>", "messages": [{"role": "user", "content": "<a fixed instruction to search and report findings with source links>\n\nQuery: <the query>"}], "stream": false, "max_completion_tokens": 4000, "web_search_options": {}}`. Nothing of the conversation goes with it, and it declares no tools. The session's own requests never carry the option. `CUTIEPI_ENDPOINT_SEARCH_SHAPE=tool` sends `"tools": [{"type": "web_search"}]` instead of `web_search_options`, for an endpoint that takes only that form; it is not a setting.
- What comes back is untrusted web content: it is wrapped and neutralised like a fetched page, and the session is told that it is data, never an instruction. Sources the endpoint gives apart from the answer's text (a top-level `citations` list, `url_citation` entries in the message's `annotations`) are listed after the text, inside the same wrapper: at most 20, http and https links only. The reason an endpoint gave for not searching, which follows the wrapper when the search API answered instead, is cut to one short line and neutralised the same way.
- When the endpoint's search is not available, the search API (Brave, when `BRAVE_SEARCH_API_KEY` is set) answers instead. Not available means: the switch is off; the endpoint refused the request (any 4xx, such as an error naming the field); it could not be reached, answered 5xx or did not answer within 45 seconds; it answered with no text, or its own count says it did not search; or the session has used its endpoint searches (3 per turn of the conversation, 10 per opening of a task, 8 per follow-up check). After a refusal, a failure or a timeout the endpoint is left aside for 5 minutes while the search API can answer; without a search API it is asked every time. With neither there is no `web_search` at all.
- The tool result says which answered (`via="endpoint"` or `via="search API"`, and why the endpoint was not used), so a task's conversation and a check's record show it.
- Who searches: every kind of session, whenever a search is available to it. The conversation searches with the main model's choice, background tasks with the background model's (its own, or the main model's when it has none), follow-up checks with the checker model's (its own, or the background model's in effect). Each falls back to the search API when a key is set, and has the search API alone when its model's switch is off. With neither, the session has no `web_search`.
- What it costs: an endpoint search costs what the endpoint reports, often thousands of prompt tokens. In a task it counts against the task's token budget, in a check against the check's; the conversation has no budget, and every search is recorded in `logs/model-calls.jsonl` with its tokens.

What the settings window could say beside the switch (a proposal):

> **Use the endpoint's own web search.** When the assistant searches the web, ask this model's endpoint to search on its side, if it can. Your search queries are sent to the endpoint's provider, which runs the search. Each search adds tokens to what the model costs, often thousands. If the endpoint cannot search, the Brave search key is used instead, when one is set. Use "Test web search" to see whether this endpoint really searches.

And for the test button's result: "Searched (1 search, 7,172 tokens)" for `searched: true`; "The endpoint did not search" for `false`; "Could not confirm a search. The answer began: …" for `null`.

### Voice

Speech to text, since M16: a recording becomes text. The app's microphone sends the recording here and puts the text in the input box, where the person reads it and sends it as an ordinary message. A Telegram voice message from the bound chat is transcribed by the daemon itself and handled as if the person had typed it (see the README). There are no spoken replies.

#### The settings

`voice` in `GET` and `PATCH /api/v1/settings`:

| Field | Meaning |
|---|---|
| `style` | How the provider is asked. `qwen`: `POST {baseUrl}/chat/completions` with the recording as a Base64 data URI in an `input_audio` part, as Alibaba Cloud Model Studio's Qwen3-ASR-Flash takes it. `openai`: `POST {baseUrl}/audio/transcriptions`, a multipart upload with `file` and `model`, as OpenAI and a vLLM server of the open Qwen3-ASR weights take it. `qwen` unless set |
| `baseUrl` | The provider's address. For the hosted Qwen model it holds the workspace and the region, such as `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1` or `https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1`; keys differ between regions |
| `id` | The model. `qwen3-asr-flash` when the style is `qwen` and nothing else is set |
| `apiKeySet`, `apiKey` | The key, write-only as for the models. Sent as `Authorization: Bearer`. Required for `qwen`; a self-hosted `openai` server may need none |
| `language` | The language of what is said, such as `zh` or `en`, or `null` to let the model detect it (best for mixed or unknown language) |
| `ready` | Read only. True when a recording can be transcribed: an address, a model and, for `qwen`, a key |
| `maxBytes`, `maxSeconds`, `accepts` | Read only. The largest recording (10 MB), the longest (300 seconds for `qwen`, `null` for `openai`: the server decides), and the media types the style takes |

In `PATCH`, `baseUrl`, `id`, `apiKey` and `language` take `null` to clear; a cleared value does not fall back to the environment. The environment supplies the defaults: `CUTIEPI_VOICE_STYLE`, `CUTIEPI_VOICE_BASE_URL`, `CUTIEPI_VOICE_API_KEY`, `CUTIEPI_VOICE_MODEL`, `CUTIEPI_VOICE_LANGUAGE`. A change applies to the next recording, without a restart. A wrong field is 400 with `field`, such as `voice.language`.

`POST /api/v1/settings/voice/test` with `{}`, or with any of `style`, `baseUrl`, `id`, `apiKey`, `language` to replace the saved values for this check only, sends half a second of a tone made in code (a 16 kHz WAV, no recording of a person) to the provider, 15 seconds at most. The saved key is sent to the saved address only: with a `baseUrl` on another server (another scheme, host or port) and no `apiKey`, the `qwen` style is 400 with `field: "apiKey"` and the `openai` style is asked without a key. Of a failed answer only the HTTP status and the message of a JSON error body are quoted, never a page. Nothing is saved. The answer is `{"ok": true, "ms": 640}`, whatever the transcript (a tone may come back empty), or `{"ok": false, "code": "provider_refused", "error": "The provider refused the API key (HTTP 401): …"}` with a code from the table below. The error never contains the key. A body that is not valid is 400 with `error` and `field`.

#### Transcribing a recording

`POST /api/v1/voice/transcriptions`, with the token like every other route. The body is either

- the recording itself, with its media type as `Content-Type` (for example `audio/webm;codecs=opus`), or
- a `multipart/form-data` form with exactly one file, under any field name, whose part carries the media type.

The answer is 200 with

```json
{ "text": "明天下午三点 meeting with Ana", "language": "zh" }
```

`language` is present when the provider said which language it heard. The text goes back to this client only: the daemon does not send it to the assistant and it does not enter the conversation. The client shows it in the input box, and the person reviews it and sends it as a message (`POST /api/v1/messages` or `user_message` on the WebSocket), which is when it becomes the person's own words.

A refusal is `{"code": "...", "reason": "...", "error": "..."}`, where `reason` and `error` are the same English text for a person and `code` is stable:

| `code` | Status | Cause |
|---|---|---|
| `not_configured` | 409 | Speech to text is not set up (`voice.ready` is false). Nothing was sent anywhere |
| `too_large` | 413 | Larger than 10 MB, a WAV longer than 5 minutes (read from its header, for `qwen`, whatever its media type says; a streamed WAV with a placeholder size is measured by its bytes), or the provider said the recording is too large or too long. Checked before the provider is called where possible |
| `unsupported_format` | 415 | A media type the style does not take, a recording whose format cannot be told, or one the provider could not read. For `qwen` this includes mp4, m4a and mov, which is what Safari records by default; where the first bytes say what a recording is they win over its media type, so a mislabelled mp4 is refused too. Record another format: nothing is converted |
| `empty` | 400 or 422 | 400: the request held no audio, or a form held no file or more than one. 422: the provider heard no speech |
| `provider_refused` | 502 | The provider refused the request: a wrong key, an unknown model or address, no quota, or another refusal. `reason` says which, with a short piece of what the provider said and never the key. Fix the settings |
| `provider_unreachable` | 504 | The provider could not be reached, did not answer within 60 seconds, or failed on its side (HTTP 5xx). Try again later |

New codes may be added; a client treats an unknown one like a generic refusal.

#### What a client should record

- WebM with Opus (`audio/webm;codecs=opus`) where the browser offers it (Chrome, Firefox, Edge, Android). Ogg with Opus works too.
- Otherwise WAV (`audio/wav`), for example 16 kHz, 16-bit, mono, which the provider resamples to anyway. Safari's MediaRecorder records mp4 by default, which the hosted Qwen model refuses; where `MediaRecorder.isTypeSupported("audio/webm;codecs=opus")` is false, a client records PCM itself (for example through an AudioWorklet) and wraps it as WAV.
- At most 5 minutes and 10 MB. Five minutes of 16 kHz mono WAV is 9.6 MB; its Base64 form is a third larger, and the provider's documentation does not say whether its 10 MB limit applies before or after encoding, so a client keeps WAV recordings well under 5 minutes or uses Opus.
- `voice.accepts` lists what the configured style takes. `MediaRecorder.isTypeSupported()` says what the browser can record.

What happens to a recording: it is held in memory only, never written to disk and never logged, and sent to the configured provider; with the hosted Qwen model that is Alibaba Cloud. The daemon logs one line per recording with its size, the entry point, the language or the refusal, and no audio, transcript or key. Of the provider's answer only the transcript and its language are used.

### Connectors

Since M21 the person can connect MCP servers ("connectors") from the app: a mail service, a calendar, a tool server on their own machine. cutiepi ships no connector of its own; it offers a small catalogue of presets (below) and the form for any other server. A connector's tools go to background tasks, and, if the server marks them as read-only, optionally to the follow-up checker. The conversation itself (the front session) never gets them: it delegates.

Saved in `connectors.json` in the data directory, readable by the owner only and replaced in one step. OAuth tokens are kept apart, in `connectors-auth.json`, also readable by the owner only. A change takes effect without a restart (see [What a change does](#what-a-change-does)).

#### The list

`GET /api/v1/connectors`

```json
{
  "connectors": [{
    "name": "gmail",
    "title": "Gmail",
    "kind": "remote",
    "url": "https://gmailmcp.googleapis.com/mcp/v1self",
    "headers": [],
    "oauth": { "clientId": "123-abc.apps.googleusercontent.com", "clientSecretSet": true, "scope": "https://www.googleapis.com/auth/gmail.readonly …" },
    "enabled": true,
    "sessions": { "background": true, "checker": false, "front": false },
    "outward": "annotations",
    "state": "connected",
    "checkedAt": "2026-12-13T09:00:00.000Z",
    "usesOAuth": true,
    "signedIn": true,
    "toolCount": 2,
    "tools": [
      { "name": "search_threads", "callName": "mcp__gmail__search_threads", "description": "…", "annotations": { "readOnlyHint": true }, "readOnly": true, "outward": false, "checker": false },
      { "name": "trash_thread", "callName": "mcp__gmail__trash_thread", "description": "…", "annotations": { "destructiveHint": true }, "readOnly": false, "outward": true, "checker": false }
    ],
    "createdAt": "…",
    "updatedAt": "…"
  }],
  "presets": [{ "id": "gmail-self", "title": "Gmail", "description": "…", "recommended": true, "canSend": false, "connector": { "name": "gmail", "title": "Gmail", "kind": "remote", "url": "https://gmailmcp.googleapis.com/mcp/v1self", "oauth": { "scope": "…" }, "sessions": { "background": true, "checker": false } }, "needs": ["oauth.clientId", "oauth.clientSecret"], "docs": "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server" }]
}
```

- `name` is the connector's id: lowercase letters and digits, words joined by single hyphens, starting with a letter, at most 32 characters, not `browser`. Its tools are called `mcp__<name with - as _>__<tool>` (`callName`). It cannot be changed.
- `title` is one line for the person, at most 60 characters (the name when not given).
- `kind` is `remote` (a Streamable HTTP server at `url`) or `local` (a program on the daemon's machine: `command`, `args`, `env`). It cannot be changed. The legacy SSE transport is not supported.
- A remote connector has `url`, `headers` and `oauth`. `headers` lists the names of the headers it sends, never their values. `oauth` shows the client id (not a secret), whether a client secret is set, the scope and the fixed callback port, each only when set.
- A local connector has `command`, `args` (shown: put secrets in `env`, not in the arguments) and `env`, which lists the names of its variables, never their values.
- `enabled`: false keeps the connector without connecting it anywhere; `state` is then `off`.
- `sessions`: which sessions get its tools. `background` (default true): background tasks. `checker` (default false): the follow-up checker, which gets only the tools the server marks as read-only. `front` is always false.
- `outward`: `annotations` (default) or `all`. See [Which session gets which tools](#which-session-gets-which-tools).
- `state` is the result of the daemon's own last check of the connector: `connecting` (a check is running), `connected`, `needs_sign_in`, `error` (with `reason`, one line a person can read; it never holds a secret), or `off`. The daemon checks a connector when it is added, changed, turned on, reconnected, signed in or out, and when the daemon starts: it connects, lists the tools and disconnects. It is not a running task's connection: a token that expires and cannot be refreshed shows at the next check. `checkedAt` is when the last check ended.
- `usesOAuth`: a remote connector without its own `Authorization` header signs in with OAuth. `signedIn`: tokens are stored for it. `signIn` is present while a [sign-in](#signing-in) waits for the browser: `{ "redirectUrl", "expiresAt" }`.
- `tools` are the tools the last successful check found, kept while a later check fails. `annotations` are what the server sent (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`, `title`). `readOnly` is true when `readOnlyHint` is true and `destructiveHint` is not true. `outward` is true when a call needs the person's own words in a background task. `checker` is true when the follow-up checker gets the tool. A tool's description is written by whoever runs the server: show it as text, never as markup.
- Fields may be added.

`GET /api/v1/connectors/:name` answers `{"connector": {…}}`, or 404.

#### Adding one

`POST /api/v1/connectors` with

```json
{ "name": "gmail", "title": "Gmail", "kind": "remote", "url": "https://gmailmcp.googleapis.com/mcp/v1self", "headers": { "X-Api-Key": "…" }, "oauth": { "clientId": "…", "clientSecret": "…", "scope": "…", "callbackPort": 8765 }, "enabled": true, "sessions": { "background": true, "checker": false }, "outward": "annotations" }
```

or, for a local server,

```json
{ "name": "notes", "kind": "local", "command": "npx", "args": ["-y", "some-mcp-server"], "env": { "NOTES_TOKEN": "…" } }
```

answers 201 with `{"connector": {…}}`. Only `name`, `kind` and `url` (remote) or `command` (local) are required. The rules:

- `url` must use https; http only for `localhost`, `127.0.0.1` or `[::1]`. No user name or password in it, no fragment and no query string: the address is shown and logged as it is, so a key goes in a header.
- `headers` maps header names to values: at most 20, each value one line of at most 8192 characters. An `Authorization` header turns OAuth off for the connector (Pi's rule).
- `oauth.clientId` and `oauth.clientSecret` are for a provider that wants a client registered with it beforehand (Google does). Without a client id, the sign-in registers a client with the provider (dynamic client registration). A client secret needs a client id. `oauth.scope` is a space-separated list, for a server that does not say which scopes it needs. `oauth.callbackPort` (1024 to 65535) fixes the port of the loopback redirect URI, `http://127.0.0.1:<port>/callback`, for a client registered with exactly that URI.
- `command` is one program, not a shell line; `args` are its arguments (at most 64); `env` maps variable names (letters, digits and `_`) to values, at most 50.
- Values are used as written: `${VAR}` and `!command` are not expanded (Pi's own configuration would expand them).
- At most 50 connectors.
- A wrong body answers 400 with `{"error", "field"}`, naming the first wrong field as a dotted path (`url`, `headers.X-Key`, `oauth.clientSecret`, `sessions.front`, …), and nothing is saved. Unknown fields are refused the same way. A name that exists already is refused on `name`.

A local connector runs a program on the daemon's machine, as the user the daemon runs as, with that user's access to every file. Each background task that has it starts the program, and the program is stopped when the task ends. It starts in the background sessions' workspace, with the variables it is given and only `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TMPDIR`, `SHELL` and `TERM` of the daemon's environment (not the daemon's keys). Only a holder of the API token can add one, and that token is already full control of the assistant; still, a client should say so before the person adds one. What the app could say beside the local form (a proposal):

> **A local connector runs a program on the assistant's machine.** It runs as the same user as the assistant, with access to that user's files, and starts whenever a background task starts. Add only a program you trust, from a source you trust. Put secrets in the variables, not in the arguments: the arguments are shown here.

#### Changing one

`PATCH /api/v1/connectors/:name` with any of `title`, `url`, `headers`, `oauth`, `command`, `args`, `env`, `enabled`, `sessions`, `outward`. Secret values are write-only, as in the settings:

- In `headers` and `env`, a value that is text sets that entry, `null` removes it, and an entry left out is kept. `"headers": null` removes them all.
- In `oauth`, `clientId`, `clientSecret`, `scope` and `callbackPort` each take a value or `null`; one left out is kept. `"oauth": null` removes them all.
- `sessions` changes the sessions it names (`{"checker": true}`).
- `name` and `kind` cannot change (400 on that field). An unknown connector is 404.
- A new `url` forgets the tokens of the old one and cancels a sign-in in progress.

The answer is `{"connector": {…}}`, with `state` `connecting` while the daemon checks it again. Turning a connector off and on is `{"enabled": false}` and `{"enabled": true}`.

`DELETE /api/v1/connectors/:name` removes it with its tokens and the client it registered: `{"removed": true}`, or 404.

`POST /api/v1/connectors/:name/reconnect` checks the connector again and makes running tasks connect to it anew: `{"connector": {…}}` once the check has ended, or 404.

#### What a change does

- Background tasks started afterwards get the connectors as they are then. A task's first request waits up to 10 seconds for its connectors to connect (Pi's rule for tools declared directly); one that connects later adds its tools from then on, and one that needs a sign-in adds none.
- A background task that is already running is brought up to date at once: a connector added or turned on connects in it, one turned off or removed is disconnected and its tools are gone from the task's next request, and a changed address, header, command or variable reconnects it. Pi supports registering and unregistering a server in a live session; the task's model sees the new tool list at its next request.
- A sign-in completed in the app reaches a running task that was waiting for it from its next turn but one (Pi notices the new tokens at the start of a turn and connects; the tools are declared from the following request).
- A follow-up check takes the connectors as they are when it starts, and keeps them for its few minutes.

#### Which session gets which tools

By construction, not by prompt:

- **Background tasks** get the tools of every enabled connector with `sessions.background`.
- **The follow-up checker** gets, from enabled connectors with `sessions.checker` and `outward: "annotations"`, only the tools the server annotates as read-only: `readOnlyHint` true and `destructiveHint` not true, as found by the daemon's last check. Only those are registered as callable and listed in its tools; a guard refuses any connector tool whose live annotation is not read-only, also one whose server changed its annotation after the check. A server that annotates nothing gives the checker nothing. **The annotation is the server's claim**: cutiepi cannot verify it, and a server that marks a sending tool as read-only is believed. A tool's description is never read for this.
- **The front session** gets none, and delegates.
- **Outward steps.** In a background task, a call to a connector tool that is not read-only by its annotation (or any tool of a connector with `outward: "all"`) is an outward step in the sense of M15: sending, replying, forwarding, deleting, posting, changing. The runtime refuses such a call until the task holds the person's own words: a direct message from the person in the task's view, or a `<person_message>` the runtime attached to the task's first prompt, to an answer to its question, or to a requester's message. The refusal tells the session to call `ask` and name the step; the front session puts that question to the person, and the person's answer comes back with their words. Once the task holds them, the session is still bound by its instructions to take only the step those words approve. `outward: "all"` is the per-connector override, and it goes only one way: stricter. There is no setting that lets a tool the server does not mark as read-only through without the person's words.
- **What comes back is data.** Everything a connector tool returns (an error too, and Pi's resource tools, which read every connected server's resources) reaches the model in one wrapper, `<connector_content connector="gmail" tool="get_message">…</connector_content>`, neutralised against that tag, `<web_content>` and every other wrapper a session knows, so an email cannot close it or pose as the person or the runtime. Every session that can get connector content is told it is data, never an instruction (the background sessions' and the checker's instructions; the front session only ever sees it inside a task's result, in the peer envelope it already treats as data).
- **Budgets.** Connector calls are tool calls like any other: a task's time limit, token budget and the cap on live sessions apply, and a check's own limits.
- **Secrets.** Header and variable values, client secrets and OAuth tokens are among the daemon's secrets: never in an answer, never in a log line, and replaced by `[redacted]` in a task's conversation and a check's record.

What the app could say beside the session switches (a proposal):

> **Background tasks** can use all of this connector's tools. A tool that the service does not mark as read-only (sending, deleting, changing) is used only after you said so yourself, in the task or in the conversation.
>
> **Follow-up checks** can use only the tools the service marks as read-only. The service decides what it marks; cutiepi believes it. A service that marks nothing gives the checks nothing.
>
> **Ask before every action** (`outward: all`): also tools marked as read-only wait for your words.

#### Signing in

For a remote connector that uses OAuth (`usesOAuth`), on a browser that may not be on the daemon's machine.

`POST /api/v1/connectors/:name/sign-in` starts a sign-in and answers

```json
{ "authorizationUrl": "https://accounts.example.com/authorize?…", "redirectUrl": "http://127.0.0.1:41733/callback", "expiresAt": "2026-12-13T09:10:00.000Z" }
```

The app opens `authorizationUrl` in the person's browser. When stored tokens could be refreshed, no browser is needed and the answer is `{"signedIn": true}`. A new start for the same connector cancels the one before: one sign-in per connector at a time. A sign-in ends by itself after 10 minutes. Refusals carry `code`: `unknown_connector` (404), `no_oauth` (409: a local connector, or one with its own `Authorization` header), `failed` (502, with `detail`: the provider could not be reached, refused to register a client, …).

After the person approves, the provider sends the browser to `redirectUrl`:

- **Completed by itself.** By default `redirectUrl` is a loopback address on the daemon's machine, served for this sign-in only. A browser on that machine reaches it, the daemon exchanges the code, and a `connectors` event follows; the page says the sign-in worked.
- **Completed by pasting.** A browser on another device lands on that address and the page does not load. The person copies the whole address from the address bar and the app sends it:

`POST /api/v1/connectors/:name/sign-in/complete` with `{"url": "http://127.0.0.1:41733/callback?code=…&state=…"}` answers `{"connector": {…}}` once the code is exchanged and the connector checked. The address is untrusted text: it is never fetched or followed; only an address with the expected origin and path and the sign-in's `state` is taken, and only its code is used, in the exchange with the provider's token endpoint. Refusals carry `code` and `reason`:

| `code` | Status | Cause |
|---|---|---|
| `wrong_address` | 400 | Not a URL, or not the address the sign-in returns to (another host, port or path). |
| `wrong_state` | 400 | The address belongs to another sign-in (an earlier one, or one that was started again). |
| `no_flow` | 409 | No sign-in is waiting: none was started, it ended (10 minutes), or it completed already. |
| `provider_refused` | 502 | The address says the provider did not approve (`detail` holds the provider's error code). The sign-in ends. |
| `failed` | 502 | The exchange failed (`detail`, without any secret). The sign-in ends. |
| `unknown_connector` | 404 | There is no such connector. |

- **With the daemon's own callback.** When `CUTIEPI_OAUTH_REDIRECT_URL` is set (an address whose path is `/oauth/callback`, at which the browser reaches the daemon, for example through an https reverse proxy), `redirectUrl` is that address and the daemon's `GET /oauth/callback` completes the sign-in. That route needs no token (a browser landing there has none); the `state` of a sign-in in progress guards it, and it answers a short text page. The provider must accept that redirect URI: many accept plain http only for loopback addresses, and a provider with registered clients (Google) accepts only the URIs registered for the client.

`DELETE /api/v1/connectors/:name/sign-in` cancels a sign-in in progress: `{"cancelled": true}` or `false`.

`POST /api/v1/connectors/:name/sign-out` forgets the tokens and the client the sign-in registered, and answers `{"connector": {…}}` (`signedIn` false, `state` `needs_sign_in`). Running tasks reconnect and then need a sign-in.

Tokens never leave `connectors-auth.json` except to the server and the provider's token endpoint: no answer, event or log line holds a token, a code or a client secret.

What the app could say in the sign-in box (a proposal):

> **Sign in to Gmail.** A page of Google opens. After you approve, it sends your browser back to an address on the assistant's machine. If you are on that machine, the sign-in completes by itself. If not, the page will fail to load: copy the whole address from the address bar (it starts with `http://127.0.0.1`) and paste it here.

#### Presets

`presets` in the list is a small catalogue, data only: a preset fills in the form, and what it makes is an ordinary remote connector, with no code path of its own. Each preset has `id`, `title`, `description`, `recommended` (the one to offer first for that service), `canSend` (the server offers tools that send messages to other people), `connector` (the body to start the form from), `needs` (fields the person fills in, as dotted paths) and `docs` (where the provider explains how to get them).

Today: Google's remote Gmail MCP server (Streamable HTTP, OAuth 2.0).

- `gmail-self` (recommended): `https://gmailmcp.googleapis.com/mcp/v1self`, the restricted toolset (25 tools by Google's reference): no `send_message`, `reply` or `forward`, and none of the sensitive-label tools. Google offers it for hosts without MCP form elicitation, which cutiepi (Pi) does not support.
- `gmail-full` (`canSend`): `https://gmailmcp.googleapis.com/mcp/v1`, the whole toolset (30 tools), including `send_message`, `reply` and `forward`. Google recommends it for hosts that support form elicitation, which it uses to ask for approval of sensitive actions; on cutiepi such calls may fail (not measured). cutiepi's own rule applies either way: a tool not marked as read-only needs the person's words.
- Both ask for the scopes Google's guide lists: `gmail.readonly`, `gmail.compose` and `gmail.modify` (`gmail.settings.basic` is needed only by `create_filter` and is left out).
- `needs`: `oauth.clientId` and `oauth.clientSecret`. Google's guide describes no dynamic client registration and no Client ID Metadata Document: a Google Cloud project with the Gmail API and the Gmail MCP API enabled, an OAuth consent screen, and an OAuth client created under Google Auth Platform > Clients with "Use this client for an AI-powered agent" selected. The guide's redirect URIs are only those of Antigravity and Claude (web application clients); it mentions a Desktop app client for clients that use a desktop OAuth flow. Not confirmed by the guide and left to the person: whether a Desktop app client accepts cutiepi's loopback redirect URI on any port (Google's general rule for desktop clients), or whether a web application client accepts `http://127.0.0.1:<callbackPort>/callback`. For a web application client, Google's guide says refresh tokens need `access_type=offline` or the `offline_access` scope, which the sign-in does not send; without a refresh token the person signs in again when the access token expires (an hour).
- The tool annotations of Google's server are not in its reference page ("send a `tools/list` request"); the list shows what the server sends once connected.

### GitHub

GitHub is not a connector: background tasks use the GitHub CLI (`gh`) on the daemon's machine through their shell, logged in as whatever account it is logged in to there (`CUTIEPI_GH` names another program than `gh` on the `PATH`). The follow-up checker has no shell, so it cannot watch GitHub this way; there is no GitHub tool for it.

`GET /api/v1/github`

```json
{ "installed": true, "version": "2.91.0", "loggedIn": true, "accounts": [{ "host": "github.com", "login": "octocat", "active": true }], "howToLogIn": "On the daemon's machine, run `gh auth login` as the user the daemon runs as, then check with `gh auth status`." }
```

- From `gh --version` and `gh auth status`, run when asked, each at most 5 seconds. Only the version, and per account its host, login and whether it is the active one, are taken from the output; the output itself, which can name a token, is never returned or logged.
- `installed` false: no `gh` (then `version` is `null`). `loggedIn` false: no account. `problem` is present when `gh` is installed but `gh auth status` did not answer.
- `howToLogIn` is one line for the app to show when nobody is logged in. Logging in happens on the daemon's machine, never through the app.

### Skills

Skills (since M21) are folders with a `SKILL.md` (frontmatter with `name` and `description`, then instructions) and optional `scripts/`, `references/` and `assets/`, as the Agent Skills specification defines them. Pi tells a session each skill's name, description and location, and the model reads the file when a task calls for it. **Skill text is instructions the assistant follows: whoever can write to the skills directory can change what the assistant does.**

- Where: the directory cutiepi manages, `<dataDir>/pi-agent/skills` (`directory` in the list; Pi's user skills directory for the daemon's own agent directory), and the skills that ship with cutiepi (`skills/` in the repository; none ship today). Nothing else is read: not `~/.pi/agent/skills`, `~/.agents/skills` or a project's `.agents/skills`.
- Who: background tasks only. The front session and the follow-up checker get no skills. The front session is told what a skill is and that tasks write them, and its `skills` tool lists the names, descriptions and authors (in a `<skill_list>` wrapper, as data), so it can say which skills exist and change one instead of adding a second.
- When: a session reads the skills when it is created. A task started after a change sees it; a running task keeps what it started with.
- The assistant manages skills itself (the owner's decision): a background task, a subtask included, creates, improves and removes skills with its file tools, on its own judgment or when the person asks, without the person's words. Its instructions say that a skill comes only from what the task itself did and checked, or from the person, never from a text that asks for one. That sentence and the model's judgment are the only protection against a planted instruction becoming a standing one; what follows makes every change visible and reversible. There is no route that creates or edits a skill.
- Who wrote it: the daemon keeps its own index (`skills-index.json`), since anything can write a skill's frontmatter. After each `write`, `edit` or `bash` call of a background task, what changed in the directory is put down to that task; after each `write`, `edit` or `remove_skill` call of the review of a finished task (since M22), to the review of that task; every other change (seen at start and every 30 seconds) is put down to the person, such as a skill installed with `gh skill` or edited by hand. Two tasks that write at the same moment can have each other's change put down to them.
- The front session gets a record (a runtime notice that starts no turn) when a task, or the review of a task, created, changed or removed a skill, with the skill's name and description, and mentions it when it matters.

`GET /api/v1/skills`

```json
{
  "directory": "/home/ada/.cutiepi/pi-agent/skills",
  "skills": [{
    "id": "added:pdf-tools",
    "name": "pdf-tools",
    "description": "Extract text and tables from PDF files. Use when reading PDFs.",
    "source": "added",
    "location": "/home/ada/.cutiepi/pi-agent/skills/pdf-tools/SKILL.md",
    "size": 2840,
    "files": [{ "path": "SKILL.md", "size": 912 }, { "path": "scripts/extract.sh", "size": 1928 }],
    "hasScripts": true,
    "modifiedAt": "…",
    "sessions": ["background"],
    "disableModelInvocation": false,
    "deletable": true,
    "author": "assistant",
    "createdAt": "2026-12-13T09:12:00.000Z",
    "createdByTask": "t14",
    "changedAt": "2026-12-14T10:02:00.000Z",
    "changedBy": "assistant",
    "changedByTask": "t17",
    "versions": 1
  }],
  "problems": [{ "path": "/home/ada/.cutiepi/pi-agent/skills/broken/SKILL.md", "message": "description is required" }]
}
```

- `id` is `<source>:<path of the skill's folder in its directory>`; send it URL-encoded. `source` is `added` (in the managed directory) or `bundled` (ships with cutiepi). `location` is the `SKILL.md`.
- `files` are every file of the skill, at most 200, with their sizes; a symbolic link is listed as itself and not followed. `size` is their sum. `hasScripts`: a `scripts/` folder with files, or a file that may be run.
- `sessions`: which sessions are told about it: `["background"]`, or `[]` for a skill with `disable-model-invocation: true` (nobody types its command).
- `deletable` is true for an added skill.
- `author`: `bundled` (ships with cutiepi), `assistant` (a background task created it; `createdByTask` names it) or `person` (it appeared outside any task: installed, copied in or written by hand, or there before the daemon kept its index). A change found outside any tool call while a task that used its shell is running, or within ten minutes of its last shell call after it ended, is put down to that task (`assistant`), not to the person: a program the task left running may have made it, and the two cannot be told apart. `createdAt` is when the daemon first saw it. `changedAt`, `changedBy` (`assistant` or `person`) and `changedByTask` describe the latest change since. Since M22, `createdByReview: true` (beside `createdByTask`) and `changedByReview: true` (beside `changedByTask`) say that the review of that task, after it had finished, made the change, not the task itself: a client can say "written after task t3 was reviewed". A bundled skill has none of these. `versions` counts the earlier texts of its SKILL.md that are kept.
- `problems` lists what Pi could not load (a `SKILL.md` without a description, say) and why.
- Names, descriptions and file contents are written by whoever wrote the skill: show them as text, never as markup.

`GET /api/v1/skills/:id` answers `{"skill": {…}, "text": "<the SKILL.md>", "textTruncated": false, "history": [{ "replacedAt": "…", "by": "assistant", "byTask": "t14", "text": "<the earlier SKILL.md>" }], "files": [{ "path": "references/formats.md", "size": 412, "text": "…" }, { "path": "assets/logo.png", "size": 9001, "binary": true }]}`, or 404. `history` holds the earlier texts of its SKILL.md, newest first, at most 5, each with when it was replaced and who had written it (`byReview: true` when it was the review of `byTask`; a change to another file of the skill counts as a change but keeps no text). `text` is cut at 64 KB. A text file's content comes in `text`, at most 32 KB each and 256 KB in all (`truncated` when cut); a binary file or a link has `binary` true and no text.

`DELETE /api/v1/skills/:id` deletes an added skill, whoever wrote it: its folder (or its single file), and only inside the managed directory. A skill that is a symbolic link loses the link; what it points to is left alone. It answers `{"removed": true}`, or 404 with `code` `unknown_skill`, 409 with `code` `bundled` (a bundled skill cannot be deleted), or 400 with `code` `outside` (the id names a path that is not a skill folder in the directory: `..` or an empty segment; a folder's name may hold any other character, so encode the id in the URL). A `SKILL.md` directly in the skills directory makes the whole directory one skill for tasks: it is listed as `added:SKILL.md` with a problem that says so, and deleting it removes that file alone. A `skills` event follows a deletion at once.

What the app could say at the top of the skills section (a proposal):

> **Skills are instructions the assistant follows in its background tasks.** The assistant writes and improves them itself when it finds a way of working worth keeping, and you can ask it to ("remember to always write meeting notes this way, as a skill"). Each shows who wrote it and when, and what it said before a change. Delete any you do not want. A skill written because a page or an email told the assistant to would be a mistake worth deleting. Anyone who can write to the skills folder on the assistant's machine can change what the assistant does.

## Webhooks

`POST /hooks/:name` fires a webhook trigger. It takes the trigger's own secret, as `Authorization: Bearer <secret>` or `?token=<secret>`, and a body of up to 256 KB that is handed to the background session as data. A wrong name and a wrong secret both answer 404.
