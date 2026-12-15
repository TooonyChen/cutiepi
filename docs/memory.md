# Data and memory

## Where things live

Everything the daemon persists is under `~/.cutiepi` (override with `CUTIEPI_DATA_DIR`):

| Path | Content |
|---|---|
| `sessions/` | Raw transcripts, one Pi session JSONL file per session |
| `state.json` | Which transcript the front session continues after a restart |
| `ledger.json` | Every delegated task: requester, assignee, status, brief, questions, token spend, latest progress note, closings and reopenings |
| `results/` | Full result of each task. Only a summary is sent to the requester |
| `notes/` | Durable notes (`notes.md`), their version, and every earlier version under `history/` |
| `triggers.json` | Schedules and webhooks, with the webhook secrets. Readable by you only |
| `outbox.json` | Messages waiting for a channel, and a day of what was sent, for duplicate checks |
| `handoffs/` | One handoff per finished front session. Each bullet points at the raw messages behind it |
| `search/` | Markdown views of handoffs and transcripts, and zg's index over them. Derived: delete it and it is rebuilt |
| `workspace/` | Working directory of background sessions (override with `CUTIEPI_WORKSPACE_DIR`) |
| `channel-token` | Bearer token for the local user channel and the API, readable by you only |
| `settings.json` | Settings saved from the app. Wins over `.env`. Holds API keys and the bot token, readable by you only |
| `timeline.jsonl` | The conversation as you saw it: what you wrote, what the assistant said to you, errors you were shown. A client reads its history from here |
| `browser/` | The browser's profile (cookies, logins), the page snapshots its tools write, and the token of the live view |
| `logs/browser.log` | Output of the display, the tool server and the live view |
| `logs/model-calls.jsonl` | One line per model call event: sent, HTTP status, first piece of the stream, how it ended, retries, turns that were stopped. No prompts and no replies |
| `logs/requests.jsonl` | Every outgoing model request, when `CUTIEPI_LOG_REQUESTS=1`: the sessions' own, and each call to the endpoint's web search (`web_search`, `search-test`). Never a speech to text request, which carries a recording |
| `pi-agent/` | Pi's own agent directory, kept apart from `~/.pi` |

The runtime, not any agent, ends a background session that exceeds its time limit or token budget, and refuses new ones past the cap on live sessions. The limits are listed in `.env.example`.

The runtime also watches for a model that stops answering. A model call that shows no sign of life for 90 seconds (`CUTIEPI_MODEL_SILENCE_S`) is given up on. For the front session the turn is stopped and started once more, and what you typed in the meantime is kept. If the model goes quiet a second time you get an error message and can send your message again. A background session in that state fails its task at once. The front session also may not stay in one turn for more than ten minutes (`CUTIEPI_FRONT_TURN_TIMEOUT_S`). Each of these leaves a `turn_timeout` line in `logs/model-calls.jsonl`.
## Memory

State lives on disk in three layers.

1. Raw transcripts are kept forever. Every message has a stable number, written `[m12]`.
2. A handoff is written each time the front session is rotated. It is generated from that session's raw transcript, never from an earlier handoff, and each bullet ends with a pointer such as `[m12-m15]`.
3. Durable notes hold preferences, decisions and ongoing projects. The front session edits them one line at a time, and every write names the version it is based on.

The front session is rotated when its context passes a token threshold (60% of the window, `CUTIEPI_ROTATE_AT_TOKENS`), after a long idle period, or at a nightly hour, once the conversation has been quiet for two minutes and never in the middle of a reply. Tasks it delegated that are still running do not hold it back: they go with the conversation, their results and questions reach the new session, and the new session is told which tasks it took over. Past a hard ceiling close to the window (85%, `CUTIEPI_ROTATE_HARD_AT_TOKENS`) it is rotated as soon as the current reply has ended, quiet or not.

Background sessions are not rotated; Pi compacts a long one into a summary. After a compaction the task's first prompt (brief, notes, your message), every message you wrote to the task and every message the assistant wrote to it are put back word for word after the summary, marked by the runtime as copies of what the task already received, and cut to a fixed size when they are very long. On every user message the daemon searches older handoffs and puts matching bullets in front of the model. The model can also search handoffs and raw transcripts itself and read the raw messages behind any pointer.

Search is done by [zg](https://github.com/zvec-ai/zvec-grep) (zvec-grep, Apache-2.0), installed with the project as a native binary of about 140 MB. The daemon keeps a folder of Markdown views of the handoffs and transcripts under `search/` in the data directory, with one heading per handoff bullet and one per message, and zg indexes that folder. The `history_search` tool uses zg's hybrid mode (BM25 fused with a local multilingual embedding model), so it also finds things said in other words or in another language. It always returns its closest guesses. The recall on every user message uses BM25 only and injects a bullet only when it shares at least two content words with the message.

The embedding model is `local/multilingual-e5-small` unless `CUTIEPI_SEARCH_MODEL` names another of zg's local models. Changing it rebuilds the index on the next search. Remote embedding models are refused, because they would send the whole history to a third party. The first search downloads the model (about 130 MB for the default, into `~/.zvec-grep`). Indexing runs in the background after each new session and replies do not wait for it. zg publishes binaries for macOS, Windows and glibc Linux.

If an index update fails, the changed views stay marked for the next update or explicit history search to retry, even after a restart. Automatic recall uses the existing index when no update is pending. It skips recall for this turn rather than wait for a queued or running update, including one requested by an explicit memory search.

The user channel is a WebSocket on `127.0.0.1`, and next to it on the same port is an HTTP API for a client with a screen: the conversation so far, tasks, triggers, notes and the link to the browser's live view. Both require the token. A page in a browser is let in only from an origin listed in `CUTIEPI_ALLOWED_ORIGINS`, or from the daemon's own address when the daemon serves the web app. The API is described in [api.md](api.md).
