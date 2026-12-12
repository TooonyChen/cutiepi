# cutiepi

A proactive, always-on personal assistant built on the [Pi](https://pi.dev) agent harness. One long-running process hosts many Pi sessions: a thin front session talks to you, background sessions do the work and report back.

Design rules are in [AGENTS.md](AGENTS.md), the build order is in [PLAN.md](PLAN.md), and what has been measured about Pi is in [docs/pi-facts.md](docs/pi-facts.md).

## Status

M0 and M1 are done. The daemon hosts one front session that survives restarts. It has no tools yet; delegation to background sessions is M2.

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

## Where things live

Everything the daemon persists is under `~/.cutiepi` (override with `CUTIEPI_DATA_DIR`):

| Path | Content |
|---|---|
| `sessions/` | Raw transcripts, one Pi session JSONL file per session |
| `state.json` | Which transcript the front session continues after a restart |
| `channel-token` | Bearer token for the local user channel, readable by you only |
| `logs/requests.jsonl` | Every outgoing model request, when `CUTIEPI_LOG_REQUESTS=1` |
| `pi-agent/` | Pi's own agent directory, kept apart from `~/.pi` |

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
