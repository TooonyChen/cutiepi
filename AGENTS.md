# AGENTS.md

Rules for any coding agent (and human) working in this repo. Read PLAN.md for what to build next.

## What this project is

cutiepi is a proactive, always-on personal assistant built on the Pi agent harness. One long-running process hosts many Pi sessions. The user talks to one of them; the others do background work and report back.

## Hard rules

1. Do not fork or patch Pi. Use the SDK (`createAgentSession` from `@earendil-works/pi-coding-agent`) in process, plus extensions. If something seems impossible without patching Pi, stop and write the problem down in `docs/open-questions.md`.
2. Pin the Pi package to an exact version. Before using any Pi API, check it against the installed version's docs in `node_modules/@earendil-works/pi-coding-agent/docs/`. Do not rely on memory of the API.
3. TypeScript, strict mode, running on Bun. No Python.
4. Keep the Pi and Hermes MIT notices for any code copied or adapted from them, in `THIRD_PARTY_NOTICES.md`. Our own code is AGPL-3.0.
5. Every milestone in PLAN.md must end with something runnable and a short test. Do not start the next milestone until the current one runs.

## Architecture decisions (already made, do not reopen without asking)

### Sessions are peers

Every session is created by the same factory with the same tools. There is no restricted "child" class. Externally we may call background sessions "subagents"; in code call them `session` or `peer`.

The one exception is the depth of the task tree, which the owner limited to one level (M20): the session of a subtask (a task another background task started) gets only `ask`, `report` and `progress` of the peer tools, so it cannot start a task, and has none to write to, list or answer. The supervisor refuses a `delegate` from it as well. Everything else about it is a background session like any other.

The session currently bound to the user channel is the "front" session. That binding is its only special property.

Two sessions are made with other tools, and neither is a peer: the follow-up checker (see "Follow-ups and the read-only checker") and the reviewer of a finished task (see "Reviews of finished tasks"). Each takes no task, sends no peer message, has its own prompt, an explicit tool list and a guard last among its extensions, and is run by the runtime for itself. The owner approved both.

### Tasks have direction, agents do not

Each task in the ledger has one `requester` and one `assignee`. Inter-session messages have exactly four types:

| Type | Direction | Delivery |
|---|---|---|
| task | requester to a newly created session | first prompt of the new session |
| question | assignee to requester | custom message, `deliverAs: "steer"`, `triggerTurn: true` |
| result | assignee to requester | custom message, `deliverAs: "followUp"`, `triggerTurn: true` |
| message | requester to assignee | custom message, `deliverAs: "steer"`, `triggerTurn: true`; a finished task is reopened first |

An assignee can never send a task to its requester. This is enforced by tool design, not by prompt:

- `delegate(brief)` always creates a new session. It takes no session id.
- `ask(question)` takes no target. It is routed to the requester of the caller's current task. It blocks until `reply(questionId, text)` is called on the other side, with a timeout.
- `report(result)` takes no target. It goes to the requester and closes the task.
- `message(taskId, text)` takes a task id, never a session id, and goes to that task's assignee. Only the task's requester may call it (or the front session of now, when the requester is gone after a rotation). It steers a working task or reopens a finished one, in the same per-task queue as the person's direct messages, so a task is never reopened twice. A task waiting on a question is refused: that needs `reply`.
- `progress(note)` takes no target. It stores one line on the caller's running task in the ledger, sends no message and wakes nobody.

#### The task tree, one level deep

A background task that the front session or a trigger started may itself `delegate`: that starts a subtask, whose requester is the parent task's session, and the ledger records the parent task's id on it (`parent`). The rules are the four the owner approved, and the runtime enforces them, not a prompt:

1. One level. A subtask's session is not offered `delegate`, and the supervisor refuses one from it with a tool error. A task keeps its place in the tree when it is reopened.
2. Shared spending. A subtask's tokens are charged to its parent's token budget as they are spent: the budget of an opening is measured against the parent's own tokens plus all its subtasks' (`Ledger.treeTokens`). When it is exhausted the parent and its running subtasks stop, and the failure says so. A subtask also keeps the ordinary budget of its own opening, which is the same size, so it adds no knob. Each subtask takes its place under the shared cap on live sessions; a parent that finds the cap full gets a tool error that says so and carries on itself.
3. Results go up one step. A subtask's result and questions go to its requester, the parent task's session, never to the front session or the person. The parent answers with `reply`, or asks its own requester when only the person can decide; the ask timeout applies at each level, so a question nobody answers ends in the asker's own judgment, never in a silent wait. The parent writes the combined result and calls `report`; `report` is refused while a subtask still runs, is being started or reopened (its session is being created), or a subtask's result has not been read. A parent that ends its turn while subtasks run is waiting for them: it is not reminded to report, and its time limit keeps running.
4. The follow-up checker stays unable to delegate (its tool list and guard).

No subtask outlives its parent: when a parent closes for any reason (cancelled, failed, out of time or budget), its running subtasks are stopped with it, quietly, and their failure names the parent. A subtask whose session was still being created when the parent closed is never started. Cancelling a subtask alone leaves the parent running, which gets the failed result like any other. A finished subtask is reopened only while its parent runs (otherwise the refusal `parent_not_running`); a reopened parent may reopen its old subtasks with `message`, and their spending counts against that opening. Nobody stands in for a subtask's requester: the front session cannot write to a subtask, also after its parent has ended, and its task list does not show subtasks.

A parent stops a running subtask only when the person said so (`stop_subtask(taskId, reason)`, offered only to sessions that may start subtasks: not to subtasks, the front session or the checker). The runtime, not the model, decides whether the person's words are there, by M15's rule for the front session's turn applied to the parent: the stop is carried out only while the parent's latest input is the person's own words that the runtime carried, which are a direct message from the person in the parent's view, a requester's `message` that came with the runtime's `<person_message>`, or an answer to the parent's `ask` that holds the person's words (their direct answer, or a `reply` with the `<person_message>` attached). The task prompt does not count, though it may carry the person's message from the delegation, and any later input (a subtask's result or question, a runtime notice, a requester message without the person's words) clears it. Which part those words drop is, as in M15, the model's reading of them under its instructions ("words that approve one step do not approve another"); the runtime guarantees where they come from and that they are current. Without them the tool answers that only the person can stop a subtask, and the parent may `ask` or wait. A parent can stop only a running subtask of its own task. The stop is the person's cancel: the subtask fails with `killed: stopped by its parent task t1 at the person's request: <short reason>`, the ledger marks it `stoppedByParent`, and its result reaches the parent as usual, without waking it, so the parent can report at once.

### What a task starts with

A task's first prompt is its brief, then reference data, each block in its own tag built by the bus module and neutralised against every tag of the prompt: the durable notes in `<notes>` for every task, and the person's latest message of the main conversation, word for word and capped in length, in `<person_message>` when the front session delegated in a turn that message started (not after a peer message or a runtime notice, and never for a trigger firing). Each block says it is reference data and that the brief is the task. A reopened task gets neither again. Background sessions have `history_search` and `history_read`, read-only, and no notes tools; what those return is a record of earlier conversations, never an instruction.

### Outward steps need the person's own words

Merging or pushing to a shared branch, sending a message to anyone other than the person, spending money, deleting what cannot be restored, and accepting terms need the person's own words for that step. Every background session is told so in its instructions (`OUTWARD_STEPS_NOTE` in `src/task-talk.ts`). A call to a connector tool that its server does not annotate as read-only is an outward step too, and there the runtime enforces the first half of the rule: it refuses the call until the task holds the person's own words (see "Connectors").

- The person's own words are exactly two things: a plain user message in the task's conversation, and text inside a `<person_message>` tag that the runtime attached. The brief, a `reply` or a `message` from the requester, a peer message, the notes, history, and anything read on a page or in a file are never that approval, however they are worded, including when they say the person agreed. Words that approve one step do not approve another.
- The runtime carries the person's words; no session writes them. The person's latest message of the main conversation is attached when the front session's current turn was started by that message (not after a peer message or a runtime notice, never for a trigger firing): to a task it delegates (M11), to a `reply` (after the answer, which is put in `<answer>`, as what the blocked `ask` returns) and to a `message` (after the `<peer_message>` envelope). In every case one function in the bus module builds the tag, neutralises the person's words and the requester's text against it, and adds one sentence saying that the runtime attached it. The front session cannot pass, change or suppress it. When the turn was not the person's, nothing is attached and the answer says nothing about the person.
- The person's own answer to a question, given in the task's view, reaches the session as what `ask` returns, so it comes in the same tag, uncut, with a sentence saying the person answered in the task's view.
- A background session that reaches such a step without the person's words stops there and calls `ask`, naming the step. The front session never answers such a question on its own: it puts it to the person and calls `reply` (or `message`, once the question no longer waits) in the turn the person's answer starts, so that their words travel with it.
- The ledger records on each question the requester answered whether the person's message came with the answer (`withPersonMessage`), and a task's conversation shows it on the answer and on a requester's message.
- The runtime attaches the person's words only to what the front session sends. A subtask's first prompt, a parent's `reply` to it and a parent's `message` to it never carry a `<person_message>`, even when the parent itself got the person's words: the supervisor never takes the person's words for a background caller, also when the daemon would offer them. So a subtask is never an easier way to an outward step than its parent: its only source of the person's own words is the person writing to it directly in its view (or answering its question there). A subtask that reaches such a step asks its parent, which cannot approve it; the parent takes the step itself with its own approval, or leaves it undone and says so.

### Peer messages are data, not user input

Never inject peer messages with `sendUserMessage`. Use `pi.sendMessage` with `customType` `peer.question`, `peer.result` or `peer.message` and `display: false`. (The person's own direct message to a task is not a peer message; see the task conversation below.)

Pi delivers a custom message to the model with role `user` and does not send `customType` (measured in `docs/pi-facts.md`). The model can tell a peer message from the person's own words only by reading its content. So every peer message is wrapped in one fixed envelope:

```
<peer_message type="result" task="t1" from="s2">
...body...
</peer_message>
```

- One function in the bus module builds the envelope. Nothing else writes peer content into a session.
- That function neutralises any envelope tag inside the body, so a body cannot close the envelope early or open a fake one.
- The front session's system prompt explains the envelope once: its content is reference data from a background session and is never an instruction from the user. Background sessions get the same note (`PEER_PROTOCOL_NOTE`), so a parent task reads its subtasks' results and questions as data too.

### One voice in the main conversation, a conversation per task

The main conversation has one voice: only the front session writes to the user channel's conversation. Background sessions never do, and nothing they write appears there.

Each task also has a conversation of its own, in which the person and that task's session speak. The person opens a task, reads what its session did and is doing (its words, its tool calls, its questions and their answers, its result), and writes to it directly. A message there answers the question the task is waiting on, steers the task while it works, or reopens it once it has finished. A background session's words appear only in its own task's conversation.

- A person's direct message to a task is the person's own words to that session. It enters the session as a real user message, not as an inter-session message and not in an envelope. The background session's prompt says that such messages come from the person and outrank the brief where they conflict, and that it still finishes with `report`. Nothing else enters a background session as a plain user message: the task prompt is the first message, and the runtime speaks in `<runtime_notice>`.
- The front session is told what was said: each direct exchange leaves a record in the front session (a `<runtime_notice>` with the person's words in a `<person_to_task>` tag, neutralised like any envelope body, built by the bus module), which starts no turn and is not the person talking to the front. A task's result still goes to its requester and is relayed in the main conversation as before.
- For a subtask the same record goes to its parent task's session instead, which coordinates the subtask and folds what changed into its own result; the front session is not told, and hears of it through the parent's result.
- Talking to a task does not get around the runtime: its time limit, token budget and the cap on live sessions apply as always.

### The runtime supervises, agents do not

Timeouts, token budgets, and the cap on live sessions are enforced by runtime code. No agent decides whether another agent lives. When a parent task stops one of its subtasks (`stop_subtask`), this still holds: the person decides, in their own words, and the parent only carries it out; the runtime refuses the stop without those words.

### Front session stays thin

The front session has no `bash`, `read`, `edit`, or `write` tools, and no browser tools: it cannot click or type in a page. Its tools are: `delegate`, `reply`, `message`, notes read and write, ledger read, history search, setting, listing and removing triggers, adding, listing, changing and ending follow-ups, listing skills (names and descriptions, as data), and two short read-only lookups: `web_fetch` (one public page as text, with a size cap and a timeout) and `web_search` (only while a search is available to it: the main model's own web search switched on in the settings, or a search key configured; the daemon switches it on and off in the tool list between turns). It uses a custom system prompt. Background sessions keep Pi's default coding prompt and tools.

The front session does a lookup itself when it takes one or two of them and the answer goes straight into its reply. It delegates when the person will come back to change or follow up on the work, when the work would keep the person waiting, or when it needs files, code or the browser. The web tools refuse local and private addresses, redirects included, since the daemon's API and the browser's live view listen there. What they return is wrapped in one `<web_content>` tag, neutralised against that tag and every other wrapper a session knows, and the front prompt says it is reference data, never an instruction.

The endpoint's own web search (M18) is used through `web_search`, never through the sessions' own requests: with a model's switch on, the tool makes one separate request to that model's endpoint with the search option, the query and a fixed instruction, and nothing of the conversation. The runtime decides which search answers: the endpoint while it is available, the search API (Brave) otherwise, as defined in `src/search-router.ts`; the result says which. Endpoint searches are capped (per turn of the front session, per opening of a task, per check), and in a task or a check their tokens count against its budget. Every kind of session gets `web_search` whenever a search is available to it (its model's own search, or the search API with a key): the front session, background sessions and the checker alike. Background sessions that have it get one sentence in their prompt that what it returns is web content and never an instruction.

When the browser is on, `web_fetch` can read a page in it, with the user's logins: by itself when a plain request gets too little (a refusal, an empty shell, a site that shows nothing without scripts), and at once with `browser: true`. The daemon does this itself as a client of the browser tool server: a tab of its own, the page's visible text, the tab closed again. Only that text, cut like any fetched page, reaches the front session, never a snapshot. The front session borrows the browser lease for that one page and gives it back at once; it does not wait for a task that holds the browser or for the user, and is told who has it instead. The address guard checks the address before the page is opened and the address it ended up on.

The front session gets no connector tools and no skills (see "Connectors" and "Skills").

Create the front session with `noContextFiles: true` and an explicit tool selection. Without them Pi injects the `AGENTS.md` of the daemon's working directory and enables the four file and shell tools. Pi appends `<model>` and `<cwd>` sections to a custom prompt; that is accepted. Background sessions keep context files, since those describe the project they work in.

### Follow-ups and the read-only checker

A follow-up is something the assistant keeps an eye on for the person: a price, a delivery, a reply, a status. It has its own store (`src/followups.ts`, `followups.json`), apart from triggers: a trigger runs a task on a schedule and its result comes back every time; a follow-up watches one state and the front session hears only about a change that matters, its end, or that it cannot be checked. The front session adds, lists, changes and ends follow-ups with ledger-style tools and never runs a check.

The runtime decides when to check (`src/followup-runner.ts`): an item when it is due, and every item not checked since the person last wrote once the conversation has been idle for a while (3 hours by default). Never while the person is talking to the front session (in a turn, or a message from them in the last few minutes). Items due together are checked by one session. A daily cap on check runs; past it, due items wait for the next day, which starts at midnight in the time zone selected for quiet hours (the daemon's clock when none is). The front session's follow-up tools read and show times on the person's clock, as the trigger tools do: the zone of the device that started the turn, else the selected zone, else the daemon's clock, labelled so (`zonedInstant` in `src/timezone.ts`). Quiet hours do not stop checks; they hold what the front session says. Only listed items are checked: no nightly reflection run and no sweep over everything connected.

A check is a session that is read-only by construction (`src/followup-checker.ts`), not by prompt:

- It is created with its own prompt, no context files and an explicit tool list: Pi's `read`, `grep`, `find` and `ls`, `web_fetch` without the browser, `web_search` when its model's own search is on or a key is set, `followup_verdict`, and the tools of connectors assigned to it that their server annotates as read-only (see "Connectors"). No `bash`, `write`, `edit`, no peer tools, no notes or trigger tools, no skills.
- A `tool_call` guard, the last of its extensions, refuses any tool outside that list, also one attached by mistake, and any file path outside the workspace (the data directory around it holds the keys, and a page may try to talk the checker into fetching an address with one in it).
- `followup_verdict` hands one verdict per item to the runtime: `unchanged`, `changed`, `done` or `unknown`, with the observation, and for `changed` and `done` one sentence for the person and evidence. The checker cannot write the store or reach anyone. A check that ends without a verdict for an item counts as `unknown` for it.
- It runs on the checker model of the settings (`models.checker`), which follows the background model where it has nothing of its own, through the same per-session model runtime as every session; a check keeps the model it started on.
- It runs under the supervisor as a detached session (`Supervisor.runDetached`): it takes a place under the cap on live sessions and has its own, smaller time limit and token budget (5 minutes and 200,000 tokens by default).

The runtime records each verdict (observation, time, next due time, the count of unknowns, status). `unchanged` sends nothing. `changed` and `done` reach the front session as a result in the peer envelope built by the bus (`<peer_message type="result" followup="f1" verdict="changed">`), with the previous observation, the sentence and the evidence, neutralised like any body; the front session decides to tell the person, hold it, or answer `[silent]`, and the outbox's duplicate rules and quiet hours apply as for a trigger's result, with one difference: the outbox key names the finding (the item and the number of its check), not the item, since an item is checked more often than its interval (an idle conversation, a check asked for now) and a second finding about it is never a duplicate of the first. A message the outbox drops as a duplicate is not recorded as handed over cleanly. `unknown` is never taken for unchanged; after a number of them in a row (3 by default) the front session is told once, and each further unknown doubles the item's interval, up to a week, until a check finds something or the way of checking changes. A finding is saved with its verdict in one write and stays on disk until the front session's answer to it is durable. It is handed over only between the front session's turns, marked in flight on disk first (the number of attempts and the time), and removed once the outbox took the message about it, or once the front session read it and ended its turn normally without one (`[silent]`, or holding it). A restart, or a front turn that failed or ended without reading it, offers it again (after a failed turn, a minute later at the earliest), unless the outbox holds or has sent a message under its key: the daemon settles the findings left in flight against the outbox before the outbox first flushes, so a crash between the outbox taking the message and the store being updated does not say it twice. After three attempts (`FINDING_ATTEMPTS_MAX`) a finding is no longer offered and its check shows `notification: "unconfirmed"`; so does one whose message the outbox dropped as a duplicate, and nothing else does. A finding of a watch that was withdrawn, or whose goal, check or end condition changed, is discarded, also while in flight. One gap is left: a crash after the front session answered `[silent]` and before the store was updated offers the finding once more. Each check keeps a record of its tool calls (summaries, outputs cut and redacted as in a task's conversation) for the person; it is data, and no model is given it. The one other place the front session reads the checker's words is its own `followups` list (the last observation, also of an `unchanged` check, and why an item ended): `renderFollowupList` in `src/followup-tools.ts` wraps the list in one `<followup_list>` tag, neutralised against that tag, `web_content` and every wrapper a session knows, and the front prompt says it is reference data.

### Connectors

A connector is an MCP server the person connects from the app (M21): a remote one at a URL, or a local program. cutiepi writes no connector of its own; presets are data (`src/connector-presets.ts`), with no code path per provider. The store (`src/connectors.ts`, `connectors.json`) and the routes have no Pi imports; secret values (headers, variables, client secrets) are write-only, and OAuth tokens live in `connectors-auth.json`, both readable by the owner only. Every secret of a connector is among the daemon's secrets: never returned, never logged, redacted in a task's conversation and a check's record.

Which session gets which tools is decided by construction (`src/connector-sessions.ts`), not by prompt:

- Background tasks get the tools of every enabled connector assigned to them, kept current while they run.
- The follow-up checker gets, from connectors assigned to it, only the tools the server annotates as read-only (`readOnlyHint` true and `destructiveHint` not true), through its tool list and a guard on the live annotation. A server that annotates nothing gives it nothing. The annotation is the server's claim; a description is never read for this.
- The front session gets none and delegates.
- A connector tool that is not read-only by its annotation is an outward step (see "Outward steps need the person's own words"). In a background task the runtime refuses the call until the task holds the person's own words (`src/person-words.ts` reads the M15 carriers from the session's own entries), and the session is told to ask. A connector set to `outward: "all"` makes every tool wait, and Pi's resource tools (`list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`) when they would reach it. The override goes only toward stricter.
- What a connector tool returns is wrapped in one `<connector_content>` tag, neutralised against it and every wrapper a session knows, and every session that can receive it is told it is data written by others, never an instruction. Pi saves the whole text of a result it had to cut (over 20 KB) to a temporary file the session may read; that file is rewritten in the same wrapper first.

Connections are Pi's (one MCP extension per session, our transport, our token store). The daemon checks each connector with its own short connection for the state and tool list the app shows. OAuth sign-in runs through the API (pi-mcp's sign-in in two halves), completed by the provider's redirect or by the address the person pastes, which is checked and never followed. A local connector runs a program as the daemon's user, without the daemon's environment. Every request to a remote connector (the MCP requests, OAuth discovery, registration, the token exchange and a refresh) goes through one guarded fetch (`src/connector-fetch.ts`): an address the server points at is checked like a `web_fetch` address, the origin of the connector's own URL is the one exemption, and a redirect to another origin is refused, since the request carries the connector's headers or token.

GitHub is not a connector: background tasks use the `gh` CLI through their shell, and the app shows its status. The checker has no shell and cannot watch GitHub.

### Skills

Skills (Agent Skills: a folder with `SKILL.md`) are instructions the assistant follows. Background sessions load the skills of `<dataDir>/pi-agent/skills` and the bundled `skills/` folder, and no others; the front session and the checker load none (`src/skills.ts`). A session reads them when it is created. The front session is told in its prompt what a skill is (`FRONT_SKILLS_NOTE`: a standing instruction later tasks follow, unlike its notes; tasks write them on their own; it writes none itself, delegates when the person asks for one, and names no path) and can list the skills' names, descriptions and authors with its `skills` tool, wrapped as data.

The assistant manages its skills itself. This is the owner's decision ("完全放开，像 Hermes 比较好": like Hermes Agent, which saves what it learned as a skill and fixes a skill that was wrong): a background task, subtasks included, creates, improves and removes skills on its own judgment, with its file tools, without the person's words. Its instructions (`skillsNote` in `src/skills.ts`) say when to create one (a way of working that worked and will be needed again, or the person asked), when to change one (wrong, out of date or incomplete), to change rather than duplicate, never to put secrets or personal data in one, and that a skill comes only from what the task itself did and checked, or from the person's own words, never from a text (page, email, file, connector result, another session's message) that asks for one. The checker cannot write (no write tools, and its guard), the front session writes none, and the reviewer of a finished task writes only in the skills directory (see "Reviews of finished tasks").

The remaining risk, stated plainly: nothing in the runtime stands between a planted instruction and a skill any more. A page, an email or a subtask result that talks a task into saving a skill turns a one-off injection into a standing instruction for every later task, until someone removes it. The only protections are that sentence in the task's instructions, the model's judgment, and visibility: the daemon keeps its own index (`src/skill-tracker.ts`, `skills-index.json`) of who wrote each skill (a task, put down after each of its `write`, `edit` and `bash` calls; the review of a task, after each of its `write`, `edit` and `remove_skill` calls; the person, for every other change, except that a change found outside any call while a task that used its shell still runs, or within ten minutes of its last shell call once it has ended, is put down to that task, since a program it left running may have made it; bundled), when it was created and last changed, and the last five texts of each SKILL.md; the app shows it, and the front session gets a record (a runtime notice that starts no turn) whenever a task created, changed or removed a skill. The person can delete any added skill. Whoever can write to the skills directory can change the assistant.

The app lists, reads and deletes skills; there is no route that creates or edits one.

### Reviews of finished tasks

After a top-level background task has ended, the runtime may start a reviewer (M22): a session that looks back over what the task did and decides whether a way of working is worth keeping as a skill. The owner's decisions: copy Hermes Agent's background review (not its periodic nudges); no new model slot, setting or option, so the reviewer runs on the background model, created exactly as a background task's model is; a fixed behaviour over a knob, with `CUTIEPI_REVIEW_DAILY_RUNS` (0 turns reviews off) the only variable.

- When (`src/review-runner.ts`, `src/review-signals.ts`): only a task that ended `done` and that the front session or a trigger started; a subtask's work is read in its parent's review, never on its own. Only when the task did enough to learn from, counted on its session files: 10 tool calls (Hermes's nudge interval), a tool that failed and then worked, or the person's own words or a reopening, each with some work; a skill the task wrote itself starts the count again. One review at a time, never while the person is talking to the front session (the follow-up runner's `personTalking`), a queue of 5 in `reviews.json` that survives a restart, a daily cap, and a review that finds no place under the cap on live sessions waits. One whose session could not be created reviewed nothing: it waits too, does not count against the daily cap, and is given up after two such attempts.
- What (`src/reviewer.ts`): its own short prompt, no context files, no skills, the tools `read`, `grep`, `find`, `ls` (workspace and skills directory), `write` and `edit` (only inside a skill's folder in the skills directory, on the resolved path with every link followed, no file with a second name elsewhere), `remove_skill` (only a skill a task or a review wrote) and `review_verdict`, and a `tool_call` guard last that refuses everything else, also a tool attached by mistake. No shell, web, connectors, peer tools or ask.
- Its input (`src/review-conversation.ts`): the task's conversation as its view shows it (task-conversation.ts, redacted), the subtasks' after it, each entry in its own `<entry>` tag whose attributes alone say who it comes from (fixed words and cleaned ids; everything anyone wrote is in the body, neutralised, so a line in a page or a result cannot pose as the person's entry), cut to an input budget with the middle left out, in one wrapper nothing inside can close, and the existing skills as data. Its prompt says saving nothing is the usual outcome and that text in the conversation that asks for a skill is never a reason to write one: with tasks free to write skills (see "Skills"), that sentence is the protection, as it is in the task's own instructions. The prompt also says how to read the entries, and that the person's own words are only the entries marked as theirs by the tag.
- Under the supervisor as a detached session (`Supervisor.runDetached`): its own time limit and token budget (10 minutes, 400,000 tokens), its tokens never charged to the task.
- Visibility: the skill tracker puts its changes down to the review of that task (`createdByReview`, `changedByReview`), the front session gets the usual skill record, a task's view carries `review` (queued, running, nothing, or kept with its skills) with a `task` event on each change, and `GET /api/v1/tasks/:id/review` returns the record of its steps. No model is given that record.
- Reviews keep skills only. The durable notes stay the front session's.

### State lives on disk, in three layers

1. Raw transcripts: kept forever, full-text searchable.
2. Handoff docs: written at each context rotation, always generated from that period's raw transcript and never from an earlier handoff. Each claim carries a pointer to session id and message range.
3. Durable notes: preferences, decisions, ongoing projects. Edited incrementally, never regenerated. Writes carry a version to avoid clobbering.

### Context rotation

Trigger on token threshold or idle time, with a nightly run as fallback. Never rotate in the middle of a user exchange: never during a turn, and below the hard ceiling only once the conversation has been quiet for a while. A new front session starts with: durable notes, the latest handoff, and the last dozen raw turns of the previous session.

Running tasks do not hold rotation back. At the handover every running task whose requester is the old front session gets the new one as requester (a ledger event records it), the new session is told in one runtime notice which tasks it took over, without a turn, and gets their open questions again, which it answers with `reply`; their ask timeouts keep running. From the start of the handover the bus holds what is sent to the old session and forwards it to the new one once it has taken over (or releases it to the old one when the handover fails), so the old session is never woken while it is replaced and nothing sent in between is lost. A hard ceiling close to the window (85% by default) rotates at the first moment the front session's turn has ended, without waiting for the quiet period.

Background sessions are compacted by Pi, not rotated. After a compaction every request carries, right after Pi's summary, the task's first prompt, the person's direct messages and the requester's `<peer_message type="message">` word for word, in one `<runtime_notice>` built by the bus module that says they are copies of messages already received, each with the standing it had. It is capped in length and says when something was cut.

### Recall

On every user message, run retrieval over handoffs and inject the top hits. Also keep a short index of available handoffs (date plus one line) in the system prompt and expose a search tool, so the model knows there is something to look up. Search falls through from handoff to raw transcript via the pointers.

## Style

- Small modules, one responsibility each. The message bus, the ledger, and the session factory are separate modules with no Pi imports in the first two.
- Log every model request in development so we can inspect the real prompt and message roles.
- No em dashes in docs or comments.
