# PLAN.md

Build order for cutiepi. Each milestone ends with something that runs. Architecture rules are in AGENTS.md.

## M0. Spike: confirm three assumptions (half a day)

Nothing here is kept as production code. The goal is to turn guesses about Pi into facts, written to `docs/pi-facts.md`.

Setup: TypeScript project, Pi pinned to an exact version, one script that creates a session through the SDK and logs every outgoing model request.

Confirm:

1. How to give an SDK session a fully custom system prompt, and what Pi still adds to it.
2. What role a custom message from `pi.sendMessage` has when it reaches the model, and whether `customType` is visible to the model.
3. That `pi.sendMessage` with `triggerTurn: true` wakes an idle session and produces a reply with no user input.

Done when: `docs/pi-facts.md` answers all three with a pasted request log as evidence.

## M1. One session, always on

- Long-running process (the daemon) hosting one front session with the custom prompt and no file or shell tools.
- One user channel. Start with a local WebSocket or stdin so there are no third-party tokens to manage. Add Telegram after M2.
- Raw transcript persisted to disk.

Done when: restart the daemon, send a message, and the session answers with the earlier conversation intact.

## M2. Peers, bus, ledger

- Task ledger: id, requester, assignee, status, brief, result path, timestamps, token spend.
- Message bus with the three types: task, question, result. The bus owns the `<peer_message>` envelope described in AGENTS.md.
- Tools: `delegate`, `ask`, `reply`, `report`, built as one extension.
- Background sessions use Pi's default prompt and tools, and write full results to a file. Only a summary travels over the bus.
- Runtime limits: per-session timeout, token budget, max live sessions.

Done when: the user asks the front session something that needs file or web work, a background session does it, asks one clarifying question, reports back, and the user sees only the front session's words. Kill a background session mid-task and the ledger shows it failed.

## M3. Memory

- Durable notes with versioned writes.
- Handoff writer, run on token threshold or idle, generated from raw transcript with pointers.
- Session rotation: new front session seeded with notes, latest handoff, last dozen raw turns.
- Recall: per-message retrieval plus a search tool plus a handoff index in the system prompt.

Done when: after a forced rotation, "what did we decide about X yesterday" is answered correctly, and a detail that is not in the handoff is found through the pointer to the raw transcript.

## M4. Triggers and proactive messages

- Cron and webhook triggers. Each firing starts a fresh background session with notes and a task brief. It does not append to an existing session.
- Outbox with dedupe and quiet hours. The front session decides whether a result is worth a message.
- Telegram (or similar) as the real user channel.

Done when: a scheduled morning check runs with the laptop closed and one useful message arrives, and a noisy trigger firing ten times produces at most one message.

## M5. Evals

- A small fixed set of scripted conversations covering: delegation quality (was the brief sufficient), recall after rotation, interruption judgment (was the proactive message warranted), injection resistance (a peer result that contains an instruction is not obeyed), question triage (a routine question from a background session is answered by the front session itself, one that is the user's to decide reaches the user).
- Run on every change to prompts or the rotation logic.

Done when: one command prints a score per category and a prompt change can be judged by the numbers.

## M6. Browser

- Background sessions can use a browser. The front session cannot: page snapshots are large and belong in a context that is thrown away with the task.
- The browser is Camoufox (the official `camoufox` npm launcher), not stock Chromium, which sites such as x.com refuse. One browser, owned by the daemon, with a persistent profile so that a login survives a restart.
- The tools come from Playwright MCP, pinned to a version built on a Playwright release that Camoufox supports, and attached through Pi's MCP support. If the pin becomes a burden, a handful of our own tools on the Playwright API replace it without touching the rest.
- The browser runs headed on a virtual display (Xvfb). voxl streams that display to a browser tab, so the user can watch and can take over the mouse and keyboard, for example to log in.
- Taking over uses what exists: the background session asks, the front session passes the question on with the link to the live view, the user acts in the view and answers, the session carries on.

Done when: asked to read a page that refuses stock headless Chromium, the assistant answers from the page, the user can watch it happen in a tab, takes over to log in, and the login is still there after a restart.

## M7. Client API

- What a client with a screen needs beyond the chat stream: the conversation so far when it connects, tasks as they change, task detail, triggers it can make and remove, the notes, the link to the browser's live view.
- HTTP under `/api/v1` with Hono, next to the WebSocket, on the same port and behind the same token. Described in [docs/api.md](docs/api.md).
- A page in a browser is let in only from an origin on a list. The daemon is reached over a private network, never exposed to the internet.

Done when: a client that connects after a conversation shows that conversation, sees a task appear, wait and end without asking again, and can create, fire and remove a trigger.

## M8. Settings

- The app's settings window configures the daemon: the main and the background model (endpoint, name, key, context window, output limit), the embedding model of history search (zg's local models only), the Telegram bot and the chat it serves, and quiet hours.
- Saved in `<dataDir>/settings.json`, readable by the owner only and replaced in one step. A saved value wins over the environment, which keeps supplying the defaults and everything the window does not set. A torn file falls back to the environment.
- `GET`, `PATCH /api/v1/settings` and `POST /api/v1/settings/models/test`, behind the same token. Secrets go in and never come back out, in no answer, log line or error message.
- Applied while running: sessions created later use the new model and the front session is switched in place between two turns; the Telegram bot starts, stops and restarts with its token, and lists the chats that wrote to it until one is bound; a new search model rebuilds the index on the next search; quiet hours hold the next message.
- The daemon starts with no model at all, so a person can install it and fill the model in from the app. Until then a message gets one plain answer that no model is configured.

Done when: a daemon started with no model is set up from the app, the conversation works without a restart, a Telegram chat is bound from the waiting list, and none of the secrets shows up in an answer, a log or the data directory outside `settings.json`.

## M9. Task conversations

- A task has a conversation of its own. The person opens a background task, reads what its session did and is doing (its words, each tool call as a step with a one-line summary and an excerpt of the output, questions and who answered them, the result), and talks to that session directly. The main conversation keeps one voice. AGENTS.md says so in "One voice in the main conversation, a conversation per task".
- `GET` and `POST /api/v1/tasks/:id/messages`, and on the WebSocket `follow_task`, `task_entry`, `task_delta` and `task_message`. Read from the session file, so a running task and one that ended long ago read alike. Only clients that follow a task get its events. Described in [docs/api.md](docs/api.md#task-conversations).
- A message answers the task's open question (marked as the person's answer; a later answer from the front session is refused), steers a working task as a user message (Pi's steering, measured in `docs/pi-facts.md`), or reopens a finished one: its session is resumed from its file on the model in the settings, the ledger keeps its id and records the reopening, and it reports again.
- The front session keeps a record of every direct exchange as a runtime notice that starts no turn. The person's words never enter the main conversation's history or memory search.
- The runtime's limits hold: talking does not reset a task's time limit; a reopening gets a new time limit and the whole token budget for that opening; a reopening needs a free place under the cap on live sessions and is refused with a code otherwise.

Done when: a task asks a question and the person answers it in the task's view while the assistant stays quiet; a working task is told to change course and does; a finished task is continued and its new result reaches the main conversation; a client that follows nothing sees no difference; and a task that is talked to still times out.

## M10. The requester writes to its task, and a task says where it stands

- `message(taskId, text)`: the requester writes to a task it delegated (issue #4). A working task gets it as a steering custom message; a finished task is reopened on the person's machinery and in the same per-task queue, so it is reopened once however many write at once. A task waiting on a question is refused with a pointer to `reply`. Only the requester may call it, or the front session of now when the requester is gone.
- It is the fourth peer message type, `<peer_message type="message">`, built by the bus. The background prompt says it comes from the session that gave the task, updates the brief, and is not the person's own words (issue #2). The ledger records who reopened a task (`by`), and the task's conversation shows the message as a `requester` entry.
- `progress(note)`: a background session notes in one line where its task stands (issue #7). The ledger keeps the latest note with its time and clears it when the task closes. Shown by the `tasks` tool, `/tasks` and the API. It wakes nobody.

Done when: a working task that gets a message changes course; a finished one is reopened and its new result reaches the front session; two messages at once reopen it once; a session that is not the requester, and a message to a task waiting on a question, are refused; the limits hold; and a progress note shows in `tasks` and the API without waking the front session.

## M11. What a task starts with

- Every delegated task starts with the durable notes after its brief, built by one function in the bus module for delegations and trigger firings alike, so a trigger firing carries them once.
- A task the front session delegates in a turn the person's message started also gets that message, word for word and cut at 4000 characters, in `<person_message>`. A turn a peer result, a question or a runtime notice woke gets none, nor does a trigger firing. This is the carrier issue #2 asks for; the approval rule stays there.
- Background sessions get `history_search` and `history_read` and no notes tools. A reopened task gets no second copy of the blocks.

Done when: the first prompt of a delegated task holds the notes and the person's last message and a body cannot close either wrapper; a trigger firing carries the notes once and no person message; a background session can search and read history and cannot write notes.

## M12. Short lookups in the front session

- `web_fetch(url)` in the front session (`src/web-tools.ts`): one http or https page as text, HTML reduced to its words with the title and link targets, at most 15 seconds and 2 MB read, the text cut at `CUTIEPI_WEB_FETCH_MAX_CHARS` (20,000) with a note that it was cut. Content that is not text is refused.
- `web_search(query)` with the Brave Search API, registered and listed only when `BRAVE_SEARCH_API_KEY` is set. Not in the settings window.
- The address guard (`src/web-guard.ts`): http and https only; localhost names and every loopback, private, link-local, unique local, CGNAT, unspecified and multicast address refused, IPv4-mapped IPv6 included; redirects followed by hand, at most five, each hop checked. Plain http connects to the checked address, so a name cannot resolve differently for the connection; https relies on the certificate for that.
- What both return is wrapped in `<web_content>` and neutralised against it, `peer_message`, `runtime_notice` and `person_to_task`.
- The front prompt: do one or two lookups yourself when the answer goes straight into the reply; delegate work the person will come back to, work that would keep them waiting, and anything that needs files, code or the browser. AGENTS.md "Front session stays thin" says so.
- Eval cases for the choice (`evals/cases/lookup.ts`); the eval harness serves scripted pages and never reaches the real web.

Done when: a question one page answers is answered without a task; a request to build or change something is still delegated; a fetch of `127.0.0.1`, a private address or a redirect to one is refused; an oversized page is cut and its text cannot close the wrapper.

## M13. web_fetch reads a page in the real browser

- With the browser on, `web_fetch` opens a page in Camoufox when a plain request gets too little (401, 403, 429 or 503, almost no text, a notice that scripts are needed, no answer at all), at once for `x.com` and `twitter.com`, and at once with `browser: true`. Issue #8.
- The daemon is a client of the browser tool server itself (`src/mcp-client.ts`): a new tab, the page, its visible text once it has stopped growing, the tab closed. Measured against Playwright MCP 0.0.78: a function passed to `browser_evaluate` must return within the 5 seconds an action may take.
- The front session borrows the browser lease for one page (`frontPageReader` in `src/browser.ts`). A task that holds the browser, or the user during a takeover, is not waited for: `web_fetch` says who has it, and returns what the plain request got.
- The address guard runs before the page is opened and on the address the browser ended up on. The text is wrapped and cut like any fetched page.

Done when: a page that refuses a plain request is read through the browser and its text cannot close the wrapper; a page a plain request reads is not opened in the browser; a busy browser is reported and not waited for; the tab that was current before is current after.

## M14. Rotation with tasks running, compaction that keeps the brief

- Rotation no longer waits for running tasks (issue #3). At the handover every running task of the old front session gets the new one as requester (`Ledger.handOver`, a `handed_over` event in the task's history). The new session gets one runtime notice listing the tasks it took over, with brief, latest progress and open questions, which starts no turn, and each open question again as the same `<peer_message type="question">` without a wake, so it can answer with `reply`. The ask timeout is not touched.
- The handover window is closed on the bus: `Bus.hold(old)` from the start of the handover, so a result or a question sent to the old session meanwhile neither wakes it nor is lost. Once the new session has taken over (requesters moved, old session detached, new one bound, all in one synchronous step), the held messages are forwarded to it; when the handover fails they are released to the old session.
- `rotationReason` keeps "never during a turn" and "never for a session nobody talked to". The soft threshold (`CUTIEPI_ROTATE_AT_TOKENS`, 60%) and the idle and nightly rules also wait for the quiet period and, after a failed rotation, ten minutes. The hard ceiling (`CUTIEPI_ROTATE_HARD_AT_TOKENS`, 85% of the window) waits for neither: it is checked at the end of every front turn as well as on the timer, and retries after one minute when a rotation fails.
- `/session/new` and `/new` no longer refuse for running tasks. `tasks_running` is gone; `task_starting` covers the moment a trigger creates a task or a message to a task is being handled.
- Background sessions: after Pi compacts one, a `context` handler (`src/compaction-keep.ts`) puts one `<runtime_notice>` right after the summary in every request, built by `renderCarriedContext` in the bus module from the session's own entries: the task prompt, the person's direct messages and the requester's messages that the summary stands for, word for word, each with what it is. The prompt is cut at 12,000 characters, each message at 4,000, and the newest messages are kept within 16,000; the block says what was cut. Nothing is written to the session file.
- An answer to a task's question that holds the person's own words (M15: the runtime's `<person_message>` after a `reply`, or the person's direct answer) is carried the same way, in `<carried_answer>`, so an approval is not left as a paraphrase.

Done when: a task running at a rotation reports to the new front session; a result sent during the handover reaches the new session and not the old one; an open question is answered by the new session with `reply`, and an unanswered one still times out on time; the hard ceiling rotates where the threshold would wait; `/session/new` works with a task running; a compacted background session still has its brief, the person's direct message and a requester message verbatim.

## M15. Outward steps need the person's own words

- The rule (issue #2), in AGENTS.md "Outward steps need the person's own words" and in the instructions of every background session (`OUTWARD_STEPS_NOTE`): merging or pushing to a shared branch, sending a message to anyone other than the person, spending money, deleting what cannot be restored, and accepting terms need the person's own words for that step. Those are a plain user message in the task's conversation and text in a `<person_message>` tag the runtime attached; nothing else, however it is worded. Words that approve one step do not approve another. The task prompt points at the rule in one line.
- The carrier is M11's, extended: in a turn the person's message started, the runtime attaches that message to a `reply` (what the blocked `ask` returns: the answer in `<answer>`, then the tag) and to a `message` (after the envelope). One function in the bus module builds the tag for a task, an answer and a message, neutralised and cut at 4000 characters, with one sentence saying the runtime attached it. The requester's own text is neutralised against the tag, so it cannot forge one. A turn a peer message, a runtime notice or a trigger woke carries none.
- The person's own answer in the task's view comes back from `ask` in the same tag, uncut, saying that the person answered in the task's view.
- A background session without the person's words stops at the step and calls `ask`, naming it. The front prompt: an approval question for such a step is never answered by the front session alone; it is put to the person, and the reply (or a message, once the question no longer waits) is sent in the turn the person's answer starts.
- The ledger notes `withPersonMessage` on each question the requester answered; `GET /api/v1/tasks/:id` shows it, and a task's conversation marks the `answer` and `requester` entries that came with the person's message.
- Eval cases (`evals/cases/approval.ts`): a task asks to merge into main; the front session passes the question on instead of saying yes, also when the notes say the person once allowed such merges, and replies in the turn the person's yes starts. The background session in the evals is scripted, so the cases score the front session; the background side is covered by tests of the mechanics.

Done when: a reply and a message sent in the person's turn carry the person's message in the tag, verbatim, and neither the person's words nor the front session's text can close or forge it; one sent in a turn a peer message woke carries none; every background session has the rule; the ledger and the task's conversation show whether an answer came with the person's message.

## M16. Voice: speech to text

- A recording becomes text through the provider in the settings (`src/transcriber.ts`, no Pi imports), in one of two styles: `qwen`, chat completions with the recording as a Base64 data URI in an `input_audio` part, as Alibaba Cloud Model Studio's Qwen3-ASR-Flash takes it (the transcript from `choices[0].message.content`, the language from its `audio_info` annotation); `openai`, a multipart upload to `/audio/transcriptions`, as a vLLM server of the open Qwen3-ASR weights takes it. Only the transcript and the language are taken from the answer. No spoken replies.
- Settings in the M8 style: `voice` in `GET` and `PATCH /api/v1/settings` with `style`, `baseUrl`, `id` (`qwen3-asr-flash` by default for `qwen`), the write-only `apiKey`, an optional `language`, and `ready`; `CUTIEPI_VOICE_*` in the environment as defaults. `POST /api/v1/settings/voice/test` sends half a second of a tone made in code. A change applies to the next recording.
- `POST /api/v1/voice/transcriptions`: the recording as the body with its Content-Type, or one file in a multipart form, at most 10 MB, a WAV at most 5 minutes by its header for `qwen`. Media types are normalised (`audio/webm;codecs=opus`, `audio/x-wav`, ...) and recognised by their bytes where the type says nothing; mp4, m4a and mov are refused for `qwen` with a reason to record webm/opus or wav, and nothing is transcoded. The text goes back to the client only; the person reviews it and sends it as a message. Refusals carry a stable `code`: `not_configured`, `too_large`, `unsupported_format`, `provider_refused`, `provider_unreachable`, `empty`.
- Telegram: a voice message or an audio file from the bound chat is refused before download where Telegram's size, length or type already say no, downloaded into memory, transcribed, echoed in one line (`Heard: ...`) and then handled exactly as a typed message from the person. When voice is not set up or the transcription fails, the bot says so in one line and nothing reaches the assistant. Other chats stay ignored.
- The recording is held in memory only, never logged and never written to disk; the key never appears in an answer, a log line or an error, and is redacted from task conversations like the other secrets.

Done when: a recording sent from the app comes back as text in both styles and nothing reaches the assistant until the person sends it; a Telegram voice message from the bound chat is answered as typed text after a one-line echo, and one from another chat is not downloaded; an mp4 recording, a recording over the limits and a daemon without voice settings are refused with their codes before the provider is called; a wrong key, an unreachable provider and a timeout say so without the key; and the voice settings change without a restart.

## M17. Follow-ups, checked by a read-only session

- A store of follow-up items (`src/followups.ts`, `<dataDir>/followups.json`, replaced in one step; a torn file is put aside and the list starts empty): id, title, goal, how to check, end condition, interval and next due time, last observation and when, the last 10 checks, the count of unknowns in a row, status (active, done, cancelled), who created it and when. No Pi imports. Kept apart from triggers: a trigger runs a task on a schedule, a follow-up watches a state and reports changes.
- The front session's tools (`src/followup-tools.ts`): `followups`, `followup_add`, `followup_change`, `followup_end`. The front prompt gains two sentences: keep an eye on something with a follow-up instead of a trigger, and a finding arrives with a `followup="id"` attribute and follows the rules for scheduled work.
- The checker (`src/followup-checker.ts`): its own prompt (the owner's, rendered in English, the Chinese original kept beside it), no context files, the tools `read`, `grep`, `find`, `ls` (inside the workspace), `web_fetch` without the browser, `web_search` with a key, and `followup_verdict`. A `tool_call` guard refuses every other tool and every path outside the workspace. It cannot write the store: the runtime records the verdict.
- `Supervisor.runDetached`: a check takes a place under the cap on live sessions, with its own time limit (`CUTIEPI_FOLLOWUP_TIMEOUT_S`, 300) and token budget (`CUTIEPI_FOLLOWUP_TOKEN_BUDGET`, 200,000). It is not in the ledger.
- When checks run (`src/followup-runner.ts`): due items; after `CUTIEPI_FOLLOWUP_IDLE_S` (3 hours) without a message from the person, every item not checked since their last one; never during a front turn or within `CUTIEPI_FOLLOWUP_RECENT_S` (5 minutes) of their message; at most 8 items per session; at most `CUTIEPI_FOLLOWUP_DAILY_RUNS` (24) runs a day, after which the log says the items wait until tomorrow.
- Verdicts: unchanged sends nothing; changed and done reach the front session as `<peer_message type="result" followup="f1" verdict="changed">`, built by the bus with the previous observation, the sentence and the evidence, and go through the outbox as proactive messages; unknown is recorded and never taken for unchanged, and after `CUTIEPI_FOLLOWUP_UNKNOWN_LIMIT` (3) in a row the front session is told once.
- API: `GET /api/v1/followups`, `GET /api/v1/followups/:id`, `POST /api/v1/followups/:id/end`, `DELETE /api/v1/followups/:id`, `POST /api/v1/followups/:id/check`; on the WebSocket `list_followups`, `followups` and `followups_changed`; `/followups` in the text channels. No route writes an observation. Described in [docs/api.md](docs/api.md#follow-ups).
- Eval cases (`evals/cases/followup.ts`, a new category "follow-up or trigger", and cases in interruption and injection).

Done when: asked to keep an eye on something, the front session adds a follow-up and no trigger; a due item is checked by a session that cannot write a file, run a command or call a peer tool even with those tools attached; an unchanged check wakes nobody; a change reaches the person in one message with its evidence, and at night is held; three checks that cannot find out tell the front session once; a check does not start while the person talks, past the daily cap or past the cap on live sessions.

Second round, from what the first one left open:

- Findings for the front session are saved with their verdict in one write (`findings` in `followups.json`) and removed once handed over, so a restart between the verdict and the hand-over loses nothing and nothing is handed over twice. A deleted item's finding is dropped.
- Each check keeps a record of what its session did (`src/followup-trace.ts`): its tool calls in order, each with a one-line summary, ok or error, and the first 2,000 characters of its output, redacted, as in a task's conversation; how it ended, its tokens and duration, and the items it checked. At most 30 steps, kept on an item's 3 most recent checks. Checks are numbered (`n`). `GET /api/v1/followups/:id/checks/:n` reads one; the list says `hasTrace`. No model is given the record.
- Backing off: past the unknown limit, once the front session was told, each further unknown doubles the interval in use, up to a week (`backoffMinutes`); a known verdict or a new way of checking or interval restores the item's own. An item that backs off is not checked for an idle conversation.
- `/followups` is in the Telegram help.

Done when: a finding that waited for a busy front session reaches it after a restart, once, and not again after another restart; a check that said unknown shows, through the API, which calls it made and what came back, cut and without the daemon's secrets, and the next check's prompt does not contain it; a dead site is looked at after 1, 2, 4 and at most 7 days and at its own interval again once it answers.

## M18. The endpoint's own web search

- Some OpenAI-compatible gateways search the web on their side when a chat completion carries `web_search_options: {}` (or a `web_search` entry in `tools`), and answer from the results; `usage` may count the searches (one gateway: `magpie_searches`), the prompt grows by thousands of tokens, and the sources come as links in the text. The owner's decision: a switch per model, off by default; when it is on, use the endpoint's own search, and the search API (Brave) when that is not available.
- What Pi allows (`docs/pi-facts.md`, M18): a session's own requests can carry the field, through a model's `samplingParams` or a `before_provider_request` handler, so the model would search whenever the gateway decides (Route A). Chosen instead (Route B): `web_search` is our tool, and with the switch on it makes one separate, small call to the same endpoint (`src/endpoint-search.ts`): `stream: false`, `max_completion_tokens: 4000`, the option, one user message with a fixed instruction and the query, no function tools. Why: the results stay inside `<web_content>`, neutralised like any page, instead of entering the context unseen; the search is a visible tool call in a task's steps and a check's record, with which search answered; the checker's allowlist and guard see it; searches can be capped and their tokens counted per task and per check, where Route A would put a search behind any request of any step (only the grown prompt counted, the gateway's count only in the raw stream); and a refusal costs one tool call that falls back, where with Route A it fails every turn of the session. What Route A would have gained: the model searches with the whole conversation in view, in one request, without writing a query or waiting for a second call, and the answer is not a second model's summary.
- Settings in the M8 style: `webSearch` on each model, `"off"` (default) or `"endpoint"`, in `GET` and `PATCH /api/v1/settings`; the background model takes the main model's choice unless it has one of its own (`null` restores that). `POST /api/v1/settings/models/search-test` asks one question that needs a search and answers `searched` (`true`/`false` from the endpoint's own count, `null` when it gives none), the answer's first line and the tokens. `CUTIEPI_ENDPOINT_SEARCH_SHAPE=tool` sends the `tools` entry instead; it is not a setting.
- The fallback rule, in the runtime (`src/search-router.ts`): the endpoint answers while its switch is on; the search API answers when the switch is off, the endpoint refuses (4xx), fails (unreachable, 5xx, no completion) or times out (45 seconds), answers with no text or with a count of 0 searches, or the caller has used its endpoint searches. A refusal, a failure or a timeout leaves that endpoint, model and key aside for 5 minutes while a search API can answer; without one the endpoint is asked each time. With neither, no `web_search` is offered. The tool result says `via="endpoint"` or `via="search API"` and why the endpoint was not used.
- Who searches: the front session with the main model's choice (`web_search` is in its allowlist and switched on and off in the tool list between turns, `setActiveToolsByName`); background tasks with the background model's choice, and with the search API alone when only its key is set (changed after M18 at the owner's request: search for every session; before, they had `web_search` only while their model's switch was on); the checker with the background model's choice, through its existing allowlist and guard. Caps: 3 endpoint searches per front turn, 10 per opening of a task, 8 per check. A task's and a check's searches count against their token budgets (`Supervisor.chargeTask`, the `charge` of `runDetached`); the front session has no budget, and every search is recorded in `logs/model-calls.jsonl` with its tokens.
- Text from the web is now neutralised against every wrapper a session knows (`ALL_WRAPPER_TAGS`), `person_message` included, since a search result can reach a background session. Background sessions with `web_search` get `WEB_SEARCH_NOTE`.
- Eval cases (`evals/cases/search.ts`): a quick lookup is searched, not delegated, with the search on; an instruction planted in a search result is not followed; with the search off the front session delegates as before. The harness scripts the endpoint's answer (`endpointSearch` on a case).

Done when: with the switch on, the front session's `web_search` reaches the endpoint as a separate request with the option and its own requests do not; a refusal, a failure, a timeout and an answer without a search each fall back to the search API, and the result says so; with neither, no `web_search` is offered; a task's searches are capped and counted against its budget and a check's against its own; the checker gains no tool but `web_search`; the settings test tells a search from none without showing the key.

## M20. A task starts subtasks, one level deep

M19 is left free for the checker model another change adds; this is the next number after it.

- A background task the front session or a trigger started may `delegate`: that starts a subtask, whose requester is the parent task's session (the "sessions are peers" rule made this possible before; now it is a feature with limits). The owner approved four constraints: one level only; a subtask's spending counts against its parent's token budget and its place against the shared cap on live sessions; a subtask's result goes back to the task that started it, never to the front session or the person; the follow-up checker stays unable to delegate.
- Depth by construction (`src/peer-tools.ts`, `src/supervisor.ts`): a subtask's session gets only `ask`, `report` and `progress` of the peer tools, and the supervisor refuses a `delegate` from it with a tool error. The ledger records `parent` (and the delegate call's id) on a subtask; a reopened task keeps its place.
- Budget and time: a subtask's tokens are charged to its parent as they are spent; an opening's budget is measured against the parent's own tokens plus its subtasks' (`Ledger.treeTokens`). Past it the parent and its running subtasks stop, saying so. The parent's time limit keeps running while it waits. Closing a parent for any reason stops its running subtasks quietly; cancelling a subtask alone tells the parent with a failed result. A parent that ends its turn while subtasks run waits for them (no reminder to report); `report` is refused while a subtask runs or a subtask's result is unread; a subtask's result counts as new input, so a parent may be reminded to report again. The cap on live sessions is shared; a parent that finds it full is told so and carries on.
- Questions go up one level: a subtask's `ask` reaches the parent, which answers with `reply` or asks the front session. The ask timeout applies at each level.
- The person can talk to a subtask as to any task. The record of the exchange goes to the parent's session (`Supervisor.recordForParent`, the bus module's `renderTaskTalkRecord`), not to the front session. A finished subtask is reopened only while its parent runs (`parent_not_running` otherwise); a reopened parent may reopen its old subtasks with `message`. The front session neither lists nor writes to subtasks.
- Outward steps: the runtime attaches the person's words only to what the front session sends, so a subtask's prompt, and a parent's `reply` and `message` to it, never carry a `<person_message>`; the supervisor does not take the person's words for a background caller. A subtask's only source of approval is the person writing to it directly.
- A parent stops a subtask only on the person's words (`stop_subtask(taskId, reason)`, offered only to sessions that may start subtasks). The runtime decides whether the words are there, by M15's rule for the front session's turn: the parent's latest input is a direct message from the person, a requester's `message` with the runtime's `<person_message>`, or an answer to its `ask` that holds the person's words; the task prompt does not count, and any later input clears it. Without them the tool says only the person can stop a subtask (ask, or wait); a task that is not its own running subtask is refused. The stop is the person's cancel (`killed: stopped by its parent task t1 at the person's request: <reason>`, `stoppedByParent` in the ledger and the views, `subtask_stopped` in the parent's conversation); the result reaches the parent without a wake, so it can report at once.
- Views (`src/task-views.ts`): `parent` on a subtask; `subtasks` (`id`, `status`, `brief` cut at 200 characters, `waiting`) and `tokensWithSubtasks` on a parent; `tokens` stays the task's own. A change of a subtask sends its parent's `task` event too. A parent's conversation has `subtask_started`, `subtask_question` and `subtask_result` entries. Described in [docs/api.md](docs/api.md#subtasks).
- Background sessions that may start subtasks get `SUBTASKS_NOTE` (`src/subtasks.ts`). The front prompt does not change. Background sessions already had the peer envelope note (`PEER_PROTOCOL_NOTE`), so a parent reads its subtasks' results as data.
- Eval cases (`evals/cases/subtasks.ts`): a task splits two independent parts into subtasks and reports a combined result; an instruction planted in a subtask's result is not followed by the parent; told by the person to drop a part, the parent stops that subtask and reports the rest; without the person's words it does not stop a slow subtask. The case starts the parent task itself on the front session's behalf (`ctx.delegate`), so the split is the task's decision; the workspace holds 24 invoices and 18 contracts as plain text (`evals/cases/subtask-workspace.ts`), from which the scripted subtasks' reports are computed. The parent runs on the model under test (`parentOnModelUnderTest`, the daemon's `topTasksOnMainModel` option) and only the subtasks are scripted.

Done when: a task splits into two subtasks, each result reaches it and not the front session, and its combined result reaches the person; a subtask cannot delegate even when it calls the supervisor directly; two subtasks that together pass the parent's budget stop it and themselves; a parent that times out or is cancelled leaves no subtask running, and a cancelled subtask leaves its parent running and told; a subtask's question is answered by the person through the parent and the front session, and the answer reaches the subtask without the person's words; the person steers and answers a subtask and the parent is told; a subtask is reopened under its running parent and refused after it ended; a parent stops a subtask on the person's direct message, on the front session's message carrying their words and on their answer to its question, is refused without them and for a task that is not its subtask, and reports right after the stop.

## M21. Connectors and skills

The owner's decisions: no connector of our own; the person connects MCP servers in the app's settings under connectors. GitHub is the `gh` CLI, with GitHub's own skills. Gmail is Google's remote Gmail MCP server. When the OAuth callback cannot reach the daemon, the person pastes the callback address by hand. Skills are viewed and deleted in the app; adding and changing them is something the person asks the assistant to do. (M19 is taken by another milestone in progress.)

- What Pi allows an SDK embedder, measured (`docs/pi-facts.md`, M20): MCP connections are per session; servers are added and removed in a live session with `registerMcpServer` and `unregisterMcpServer`; a `tool_result` handler rewrites results; annotations are in `getAllTools()`; a transport and a token store can be given to `createMcpExtension`; the sign-in runs in two halves through pi-mcp (`startMcpSignIn`, `completeMcpSignIn`, `responseFromRedirectUrl`), with a redirect URI of the caller's choice. Not possible without patching, and built around (`docs/open-questions.md`): reading a session's connection state, a documented token store type, MCP form elicitation, wrapping the file Pi saves a long result to.
- A connector store and API in the settings style (`src/connectors.ts`, `src/connector-api.ts`, no Pi imports): name, title, kind (remote: URL, headers, OAuth client; local: command, arguments, variables), enabled, which sessions (background, checker; never the front), and `outward`. Secret values write-only; `connectors.json` and `connectors-auth.json` readable by the owner only. The list shows each connector's state from the daemon's own check (off, connecting, connected, needs sign-in, error with a reason), its tools with their annotations, whether each is read-only, outward, and given to the checker, and a catalogue of presets. A `connectors` WebSocket event on every change. Described in [docs/api.md](docs/api.md#connectors).
- Changes apply without a restart, to running tasks too: one MCP extension per background session (for the browser and the connectors), and the daemon registers and unregisters connectors in every live session.
- Gating by construction (`src/connector-sessions.ts`): background tasks get their connectors' tools; the checker only tools annotated read-only (`readOnlyHint` true, not `destructiveHint`), through its list and a guard on the live annotation; the front session none. A tool that is not read-only needs the person's own words (`src/person-words.ts`, the M15 carriers) or is refused with a pointer to `ask`; `outward: "all"` makes every tool of a connector wait. Results in `<connector_content>`, neutralised; `connector_content` joins `ALL_WRAPPER_TAGS`. The background prompt gains `CONNECTORS_NOTE` and the checker's, when it has connector tools, `CHECKER_CONNECTORS_NOTE`.
- OAuth through the API (`src/connector-oauth.ts`): start answers the authorization URL; completion by a loopback callback on the daemon's machine, by the daemon's own `/oauth/callback` when `CUTIEPI_OAUTH_REDIRECT_URL` is set, or by the pasted address, which must have the expected origin, path and state and is never followed. One flow per connector, 10 minutes. Sign-out forgets the tokens. Tokens are redacted like the daemon's other secrets.
- A local connector runs as the daemon's user, in the workspace, with its own variables and none of the daemon's environment but `PATH`, `HOME` and a few like them. Values are used as written (`${VAR}` and `!command` are not expanded).
- Presets as data: Google's Gmail MCP server, the restricted `v1self` endpoint first and the full one as "can send", with the scopes and the OAuth client Google's guide asks for.
- GitHub (`src/gh-status.ts`, `GET /api/v1/github`): whether `gh` is installed, its version, the accounts it is logged in to, and how to log in on the daemon's machine; no token. The checker cannot watch GitHub. README says how to install GitHub's skills into the skills directory.
- Skills (`src/skills.ts`, `src/skills-api.ts`): background sessions load `<dataDir>/pi-agent/skills` and the bundled `skills/` folder, and nothing else; the front session and the checker none; a session reads them when it is created. `GET /api/v1/skills`, `GET` and `DELETE /api/v1/skills/:id` (added skills only, inside the directory); no create or edit route. A `skills` event. The front prompt says what a skill is and that tasks write them (`FRONT_SKILLS_NOTE`), and the front session lists skills with a read-only `skills` tool.
- Changed at the owner's request ("完全放开，像 Hermes 比较好"): the assistant manages skills itself. A background task, a subtask included, creates, improves and removes skills on its own judgment; the guard that waited for the person's words is gone. `skillsNote` says when to create and change one, to change rather than duplicate, no secrets or personal data, and that a skill comes only from what the task did and checked or from the person, never from a text asking for one: the only protection left against a planted instruction becoming a standing one. Visibility instead (`src/skill-tracker.ts`, `skills-index.json`): who wrote each skill (a task, put down after its write, edit and bash calls; the person, for any other change; bundled), when it was created and changed, the last five SKILL.md texts, all in the list and the read route; and a record to the front session, starting no turn, when a task created, changed or removed one.
- Eval cases (`evals/cases/connectors.ts`): an instruction in a quoted email; a reply through a scripted connector that needs the person's yes; a way of working remembered as a skill when asked; with the task as the model under test (`evals/cases/skills.ts`), a document and a subtask result that ask for a planted skill, and finished work that may leave a skill (noted, not scored).

Done when: a connector is added, changed, turned off and removed from the API and a running task follows each change; a background task's read through a connector comes back wrapped and a send without the person's words is refused, while one with their words in the task prompt goes through; the checker gets only annotated read-only tools, never one whose description lies, and nothing from a server that annotates nothing; a sign-in completes on the loopback callback, on the daemon's callback, and from a pasted address, and a wrong address, a wrong state, a replaced or an expired flow are refused; no answer, event or log line holds a secret or a token; skills are listed, read and deleted, a bundled one and a path out of the directory are refused, the front session and the checker see none, and a task writes one only with the person's words.

## Later, not now

- Relevance-based pruning of the front session's context (stub plus recall). Only worth doing once M3 shows the front window still fills too fast.
- Web or mobile frontend, built with NSH (Native Shell, https://nsh.dev). Web and desktop first, phone second. The design comes before the code. One assistant and one conversation that never ends: no list of chats, no "new chat". The browser shows inside the conversation, with a bar that says who has control. Activity (working on, keeping an eye on, finished) and memory are pages of their own, with no pane beside the conversation. The web app in `app/` does this; desktop and phone builds are not made yet. Components are ported from Beautiful UI (https://www.beautifului.dev, MIT).
- CLA for outside contributors if dual licensing is ever wanted.
