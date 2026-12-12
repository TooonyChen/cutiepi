# cutiepi

A proactive, always-on personal assistant built on the [Pi](https://pi.dev) agent harness. One long-running process hosts many Pi sessions: a thin front session talks to you, background sessions do the work and report back.

Design rules are in [AGENTS.md](AGENTS.md), the build order is in [PLAN.md](PLAN.md), and what has been measured about Pi is in [docs/pi-facts.md](docs/pi-facts.md).

## Status

M0 to M2 are done. The daemon hosts one front session that survives restarts. The front session has no file or shell tools: it delegates work to background sessions, which can ask it one question at a time and report back. Memory and context rotation are M3.

Background sessions are not sandboxed. They run Pi's `bash`, `read`, `edit` and `write` tools as the user the daemon runs as, with that user's full access to the machine. Run the daemon somewhere you are comfortable with that.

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

In the chat client, `/tasks` lists background tasks and `/kill <id>` stops one. Both act on the ledger directly and do not go through a model.

## Where things live

Everything the daemon persists is under `~/.cutiepi` (override with `CUTIEPI_DATA_DIR`):

| Path | Content |
|---|---|
| `sessions/` | Raw transcripts, one Pi session JSONL file per session |
| `state.json` | Which transcript the front session continues after a restart |
| `ledger.json` | Every delegated task: requester, assignee, status, brief, questions, token spend |
| `results/` | Full result of each task. Only a summary is sent to the requester |
| `workspace/` | Working directory of background sessions (override with `CUTIEPI_WORKSPACE_DIR`) |
| `channel-token` | Bearer token for the local user channel, readable by you only |
| `logs/requests.jsonl` | Every outgoing model request, when `CUTIEPI_LOG_REQUESTS=1` |
| `pi-agent/` | Pi's own agent directory, kept apart from `~/.pi` |

The runtime, not any agent, ends a background session that exceeds its time limit or token budget, and refuses new ones past the cap on live sessions. The limits are listed in `.env.example`.

The user channel is a WebSocket on `127.0.0.1`. It requires the token and refuses requests that carry a browser `Origin` header.

## Develop

```bash
bun test
```

```bash
bun run typecheck
```

`bun run spike:m0` reruns the Pi fact checks from M0 against a local fake model. Run it after changing the pinned Pi version.

## License

AGPL-3.0. See [LICENSE](LICENSE).
