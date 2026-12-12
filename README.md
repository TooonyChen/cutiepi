# cutiepi

A proactive, always-on personal assistant built on the [Pi](https://pi.dev) agent harness. One long-running process hosts many Pi sessions: a thin front session talks to you, background sessions do the work and report back.

Design rules are in [AGENTS.md](AGENTS.md), the build order is in [PLAN.md](PLAN.md), and what has been measured about Pi is in [docs/pi-facts.md](docs/pi-facts.md).

## Status

M0 to M3 are done. The daemon hosts one front session that survives restarts. The front session has no file or shell tools: it delegates work to background sessions, which can ask it questions and report back. It keeps durable notes, and its context is replaced by a fresh one from time to time, seeded with the notes, a handoff of the previous conversation and its last few turns. Triggers and proactive messages are M4.

Background sessions are not sandboxed. They run Pi's `bash`, `read`, `edit` and `write` tools as the user the daemon runs as, with that user's full access to the machine. Run the daemon somewhere you are comfortable with that. This is a decision, the same as the default local backend of Hermes Agent, and no separate sandbox for background sessions is planned.

## Run it

Requires [Bun](https://bun.sh).

```bash
bun install
cp .env.example .env
```

Fill in `.env`, then start the daemon:

```bash
bun run start
```

Talk to it from a second terminal:

```bash
bun run chat
```

Stop the daemon, start it again, and the conversation continues where it left off.

In the chat client, `/tasks` lists background tasks, `/kill <id>` stops one, and `/new` starts a new conversation now: the current one is summarised into a handoff and stays searchable. None of them goes through a model.

## Where things live

Everything the daemon persists is under `~/.cutiepi` (override with `CUTIEPI_DATA_DIR`):

| Path | Content |
|---|---|
| `sessions/` | Raw transcripts, one Pi session JSONL file per session |
| `state.json` | Which transcript the front session continues after a restart |
| `ledger.json` | Every delegated task: requester, assignee, status, brief, questions, token spend |
| `results/` | Full result of each task. Only a summary is sent to the requester |
| `notes/` | Durable notes (`notes.md`), their version, and every earlier version under `history/` |
| `handoffs/` | One handoff per finished front session. Each bullet points at the raw messages behind it |
| `search/` | Markdown views of handoffs and transcripts, and zg's index over them. Derived: delete it and it is rebuilt |
| `workspace/` | Working directory of background sessions (override with `CUTIEPI_WORKSPACE_DIR`) |
| `channel-token` | Bearer token for the local user channel, readable by you only |
| `logs/requests.jsonl` | Every outgoing model request, when `CUTIEPI_LOG_REQUESTS=1` |
| `pi-agent/` | Pi's own agent directory, kept apart from `~/.pi` |

The runtime, not any agent, ends a background session that exceeds its time limit or token budget, and refuses new ones past the cap on live sessions. The limits are listed in `.env.example`.

## Memory

State lives on disk in three layers.

1. Raw transcripts are kept forever. Every message has a stable number, written `[m12]`.
2. A handoff is written each time the front session is rotated. It is generated from that session's raw transcript, never from an earlier handoff, and each bullet ends with a pointer such as `[m12-m15]`.
3. Durable notes hold preferences, decisions and ongoing projects. The front session edits them one line at a time, and every write names the version it is based on.

The front session is rotated when its context passes a token threshold, after a long idle period, or at a nightly hour, and only once the conversation has been quiet and no task it delegated is still running. On every user message the daemon searches older handoffs and puts matching bullets in front of the model. The model can also search handoffs and raw transcripts itself and read the raw messages behind any pointer.

Search is done by [zg](https://github.com/zvec-ai/zvec-grep) (zvec-grep, Apache-2.0), installed with the project as a native binary of about 140 MB. The daemon keeps a folder of Markdown views of the handoffs and transcripts under `search/` in the data directory, with one heading per handoff bullet and one per message, and zg indexes that folder. The `history_search` tool uses zg's hybrid mode (BM25 fused with a local multilingual embedding model), so it also finds things said in other words or in another language. It always returns its closest guesses. The recall on every user message uses BM25 only and injects a bullet only when it shares at least two content words with the message.

The embedding model is `local/multilingual-e5-small` unless `CUTIEPI_SEARCH_MODEL` names another of zg's local models. Changing it rebuilds the index on the next search. Remote embedding models are refused, because they would send the whole history to a third party. The first search downloads the model (about 130 MB for the default, into `~/.zvec-grep`). Indexing runs in the background after each new session and replies do not wait for it. zg publishes binaries for macOS, Windows and glibc Linux.

The user channel is a WebSocket on `127.0.0.1`. It requires the token and refuses requests that carry a browser `Origin` header.

## Develop

```bash
bun test
```

```bash
bun run typecheck
```

The tests that search run the real zg binary and need its embedding model, which is downloaded once. The whole suite takes about a minute.

`bun run spike:m0` reruns the Pi fact checks from M0 against a local fake model. Run it after changing the pinned Pi version.

## License

AGPL-3.0. See [LICENSE](LICENSE).
