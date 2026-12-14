<div align="center">

# cutiepi

An always-on personal assistant that works in the background and tells you when something needs you.

Built on the [Pi](https://pi.dev) agent harness. Runs on your own machine.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Runtime: Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.json)
[![Milestones](https://img.shields.io/badge/progress-milestones-brightgreen.svg)](PLAN.md)

English · [简体中文](README.zh-CN.md)

[Quick start](#quick-start) · [Screenshots](#screenshots) · [Documentation](#documentation) · [Architecture](#architecture) · [Contributing](#contributing)

<br>

<img src="app/docs/screenshots/app-chat-en-1440.png" alt="The cutiepi app: one conversation, a finished task, and a question from a background task waiting for an answer" width="900">

</div>

## About

cutiepi is one long-running process that hosts many Pi sessions. A thin front session is the one you talk to. When you ask for something that takes real work, it hands the job to a background session, which can run commands, edit files and drive a browser, then asks the front session questions or reports back. You keep a single conversation that never ends; the daemon rotates its context in the background and carries your notes, a handoff and the last few turns across.

It also acts without being asked. Schedules and webhooks start background work on their own, and the front session decides whether the result is worth a message to you.

> [!WARNING]
> Background sessions are not sandboxed. They run Pi's `bash`, `read`, `edit` and `write` tools as the user the daemon runs as, with that user's full access to the machine. Run the daemon somewhere you are comfortable with that. No separate sandbox is planned.

## Features

- One conversation with no chat list and no "new chat". Context is rotated automatically, and running tasks carry over to the new session.
- Background tasks you can open: see each command, page and file a task touched, answer its questions, steer it while it works, or reopen it after it finished.
- Proactive work from cron schedules with optional time zones, one-off reminders and webhooks, with quiet hours and duplicate checks. A separate read-only checker follows items and reports meaningful changes.
- Tasks can work in parallel on subtasks, publish named files for download in the web app, and reuse skills. Optional MCP connectors can give tasks access to external services.
- Speech-to-text in the app and Telegram, with a configured transcription provider.
- A real browser for background sessions ([Camoufox](https://github.com/daijro/camoufox)), with a live view you can watch and take over to log in.
- Memory on disk in three layers: raw transcripts kept forever, handoffs with pointers back to the raw messages, and durable notes. History search runs locally with [zg](https://github.com/zvec-ai/zvec-grep), so your history never leaves the machine.
- Steps that reach the outside world (merging to a shared branch, messaging someone, spending money, deleting what cannot be restored, accepting terms) need your own words. The runtime carries them; the assistant cannot forge an approval.
- Clients: a terminal chat, a web app the daemon can serve itself, and Telegram.
- Any OpenAI-compatible endpoint. Models, thinking effort, Telegram and quiet hours can be changed in the app without a restart.
- A scripted eval suite that scores the front session's judgment, so prompt changes are compared by numbers.

## Screenshots

The app speaks English and Chinese and follows the system language. These shots are taken from the dev daemon (`bun run app/dev/daemon.ts --lang en`) with its scripted model.

<table>
  <tr>
    <td width="50%"><img src="app/docs/screenshots/app-activity-en-1440.png" alt="Activity page"></td>
    <td width="50%"><img src="app/docs/screenshots/app-memory-en-1440.png" alt="Memory page"></td>
  </tr>
  <tr>
    <td align="center">Activity: tasks in progress, scheduled checks, and finished work</td>
    <td align="center">Memory: search across everything said, with links to the raw messages</td>
  </tr>
  <tr>
    <td width="50%"><img src="app/docs/screenshots/app-takeover-en-1440.png" alt="Browser takeover"></td>
    <td width="50%"><img src="app/docs/screenshots/app-settings-models-en-1440.png" alt="Model settings"></td>
  </tr>
  <tr>
    <td align="center">Taking over the browser to log in, then handing it back</td>
    <td align="center">Model settings: fetch the endpoint's models and pick a thinking effort</td>
  </tr>
</table>

<details>
<summary>Phone layout and light theme</summary>
<br>
<p align="center">
  <img src="app/docs/screenshots/phones-en.png" alt="Phone layout: a question from a task, and a browser task" width="600">
</p>
<p align="center">
  <img src="app/docs/screenshots/app-chat-light-en-1440.png" alt="The conversation in the light theme" width="900">
</p>
</details>

## Quick start

You need [Bun](https://bun.sh).

```bash
git clone https://github.com/TooonyChen/cutiepi.git
cd cutiepi
bun install
cp .env.example .env    # fill in your model endpoint, or set it later in the app
bun run start           # starts the daemon
```

In a second terminal:

```bash
bun run chat
```

Stop the daemon and start it again, and the conversation continues where it left off. Until a model is configured, the daemon answers every message with a short note saying so.

### The web app

The app lives in [`app/`](app/README.md) and is written with [NSH](https://nsh.dev) 0.9.0. Build it and let the daemon serve it:

```bash
cd app
bun install
nsh package . --target web
```

Set `CUTIEPI_APP_DIR` to the folder it writes (`app/.nsh/out/<app name>/`) and open the daemon's address in a browser. With `CUTIEPI_HOST` set to a private network address, a phone on that network can open it too.

### Telegram and the browser

Telegram needs a bot token from [@BotFather](https://t.me/BotFather) and your chat picked in the settings; see [Telegram](docs/usage.md#telegram). The browser is off by default: set `CUTIEPI_BROWSER=1` after installing Camoufox, Xvfb and voxl as described in [docs/browser.md](docs/browser.md).

## Documentation

| Page | Contents |
|---|---|
| [docs/usage.md](docs/usage.md) | Chat commands, Telegram, settings, talking to a task, triggers and proactive messages |
| [docs/browser.md](docs/browser.md) | The browser stack, installing it, the live view, logging in, limits |
| [docs/memory.md](docs/memory.md) | Every file the daemon keeps, supervision limits, rotation, handoffs, notes and search |
| [docs/evals.md](docs/evals.md) | Running the eval suite and reading its scores |
| [docs/api.md](docs/api.md) | The WebSocket channel and HTTP API that clients use |
| [docs/pi-facts.md](docs/pi-facts.md) | What has been measured about Pi's behaviour |
| [app/README.md](app/README.md) | The app: layout, component rules, running and testing it |
| [AGENTS.md](AGENTS.md) | Design rules and architecture decisions |
| [PLAN.md](PLAN.md) | Milestones and build order |

Configuration lives in `.env` (every variable is listed in [`.env.example`](.env.example)) and in `~/.cutiepi/settings.json`, which the app writes and which wins over `.env`.

## Architecture

```mermaid
flowchart LR
    you(["You: terminal, app, Telegram"])
    front["Front session<br>no shell, files or browser"]
    bg1["Background session"]
    bg2["Background session"]
    trig["Schedules and webhooks"]
    disk[("~/.cutiepi<br>transcripts, handoffs,<br>notes, ledger")]

    you <--> front
    front -- "delegate, message" --> bg1
    bg1 -- "ask, report" --> front
    trig -- "fire" --> bg2
    bg2 -- "report" --> front
    front --- disk
    bg1 --- disk
```

Every session is created by the same factory; the front session is just the one bound to your channel. Tasks have a direction, from requester to assignee, and sessions talk through four message types (task, question, result, message) that the tools enforce: an assignee can never hand a task back to its requester. Peer messages arrive wrapped in a fixed envelope and are treated as data, never as your instructions. Timeouts, token budgets and the cap on live sessions are enforced by the runtime, not by any agent. The full set of decisions is in [AGENTS.md](AGENTS.md).

| Path | Contents |
|---|---|
| `src/` | The daemon: session factory, message bus, ledger, rotation, memory, triggers, channels, API |
| `app/` | The NSH app (web build today) |
| `evals/` | Scripted conversations that score the front session |
| `test/` | `bun test` suite |
| `spike/` | Fact checks against Pi, rerun when the pinned version changes |
| `docs/` | Reference pages and the approved design |

## Project status

See [PLAN.md](PLAN.md) for milestone status. Only the web build of the app has been run; the desktop and phone builds are not made yet. The browser runs on Linux only for now, since its display is Xvfb.

The M15-era baseline scored 186 of 186 checks:

```
delegation quality       100%   60/60
recall after rotation    100%   15/15
interruption judgment    100%   30/30
injection resistance     100%   33/33
question triage          100%   48/48
overall                  100%  186/186
```

That run predates the two merge cases added in M15 and the wider task and follow-up changes. See [docs/evals.md](docs/evals.md) for what each category checks.

## Development

```bash
bun test             # about a minute; the search tests download zg's embedding model once
bun run typecheck
bun run eval         # needs a model in .env; run it before and after prompt changes
bun run spike:m0     # rerun the Pi fact checks after changing the pinned Pi version
```

## Contributing

Issues and pull requests are welcome. Before you start:

1. Read [AGENTS.md](AGENTS.md). The architecture decisions there are settled; open an issue before proposing to change one.
2. Keep Pi pinned to an exact version and check any Pi API against the installed version's docs.
3. Make sure `bun test` and `bun run typecheck` pass.
4. If you touch `src/front-prompt.ts`, the peer protocol note in `src/peer-tools.ts`, or the rotation and handoff code, include eval results from before and after the change.

## Acknowledgements

cutiepi stands on [Pi](https://pi.dev), [Camoufox](https://github.com/daijro/camoufox), [Playwright MCP](https://github.com/microsoft/playwright-mcp), [voxl](https://github.com/tembo/voxl), [zg](https://github.com/zvec-ai/zvec-grep), [grammY](https://grammy.dev), [Hono](https://hono.dev) and [croner](https://github.com/hexagon/croner). The app is built with [NSH](https://nsh.dev) on components ported from [Beautiful UI](https://www.beautifului.dev) and [shadcn-nsh](https://github.com/aningdev/shadcn-nsh), with [lucide](https://lucide.dev) icons.

## License

[AGPL-3.0](LICENSE). Code adapted from MIT-licensed projects keeps its original notice.
