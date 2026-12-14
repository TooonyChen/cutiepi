# cutiepi

A proactive, always-on personal assistant built on the [Pi](https://pi.dev) agent harness. One long-running process hosts many Pi sessions: a thin front session talks to you, background sessions do the work and report back.

Design rules are in [AGENTS.md](AGENTS.md), the build order is in [PLAN.md](PLAN.md), and what has been measured about Pi is in [docs/pi-facts.md](docs/pi-facts.md).

## Status

M0 to M18 and M20 to M22 are done. The daemon hosts one front session that survives restarts. The front session has no file or shell tools and cannot operate a browser: it looks up a page or searches the web itself when that answers the question at once, and delegates other work to background sessions, which can ask it questions and report back. It keeps durable notes, and its context is replaced by a fresh one from time to time, seeded with the notes, a handoff of the previous conversation and its last few turns. Schedules and webhooks start background work on their own, the front session decides whether you hear about the result, and Telegram can be the channel you hear it on. A set of scripted conversations scores the front session's judgment, so a prompt change can be compared by numbers. Background sessions can use a browser that passes for a person's, and you can watch it and take over. You can open a background task, follow what it does, and talk to it directly; the assistant can write to a task it started too, a long task says where it stands, and a task can split its work into subtasks, one level deep, within its own budget. A voice message on Telegram, or a recording from the app's microphone, becomes text. The assistant can keep an eye on something for you: a read-only checker looks now and then, and you hear about it only when something changed that matters. You can connect services such as your mail as connectors (MCP servers), and the assistant keeps skills: ways of working it saves for later tasks, on its own or when you ask, and that a short review may save after a task that taught something.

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

The model can also be left out of `.env` and chosen in the app's settings instead (see "Settings" below). Until a model is configured, the daemon runs and answers every message with a short note that no model is set up yet.

Talk to it from a second terminal:

```bash
bun run chat
```

Stop the daemon, start it again, and the conversation continues where it left off.

In the chat client, `/browser` gives the link to the browser's live view, `/tasks` lists background tasks, `/kill <id>` stops one, and `/new` starts a new conversation now: the current one is summarised into a handoff and stays searchable, and tasks still running carry over to the new one. `/triggers` lists scheduled work and `/fire <name>` runs a trigger now. `/followups` lists what the assistant keeps an eye on. `/task <id> <text>` says something to a task directly (see "Talking to a task" below). None of them goes through a model.

### Telegram

To reach the assistant from your phone, and to get its messages while no terminal is open:

1. Create a bot with [@BotFather](https://t.me/BotFather) and put its token in the app's settings, or in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Write anything to your bot. The daemon answers nobody yet, lists your chat in the app's settings and logs `ignored a message from chat <number>`.
3. Pick your chat in the app's settings, or put that number in `.env` as `CUTIEPI_TELEGRAM_CHAT_ID` and restart.

Only that one chat is served. The bot uses long polling, so the machine needs no public address. A voice message from that chat is transcribed once speech to text is set up (see "Voice" below). The same commands work there: `/tasks`, `/triggers`, `/followups`, `/new`, `/kill <id>`, `/fire <name>`, `/task <id> <text>`.

For messages to arrive while your laptop is closed, the daemon has to run on a machine that stays on.

## Settings

The app's settings window sets the main model, an optional separate model for background sessions, an optional model for follow-up checks (they run often, so a cheaper model is enough; without one they use the background model), the embedding model of history search, the Telegram bot and its chat, quiet hours, and speech to text (see "Voice"). A change takes effect without a restart: the conversation moves to a new model at its next turn, and background tasks started afterwards use it.

For each model, "Fetch models" asks the endpoint which models it offers (its `/models`, with the address and key typed in the window, before anything is saved), and the model name becomes a choice from that list; the name can still be typed by hand, for endpoints that list nothing. Choosing a listed model also fills its context window and output limit when the endpoint gives them. Each model has a thinking effort: default sends nothing and leaves it to the endpoint; otherwise the choices are the levels the endpoint lists for that model, in its order and under its own names (such as low, high, xhigh or ultra), sent verbatim as `reasoning_effort`. They are remembered with the model, so they need no new fetch. A model the endpoint says has no thinking levels gets none, and a model it said nothing about (or one typed by hand) is offered minimal, low, medium, high, xhigh and max. "Test connection" sends the same effort, so a refusal shows there. A separate background model uses the main model's effort, where it has that level, unless it has its own.

Each model also has a switch, off by default, to use the endpoint's own web search: some gateways search the web on their side when a request asks them to. With it on, a web search the assistant makes on that model goes to the endpoint, as one separate request with the query and nothing of the conversation, and the Brave search key (when set) is used instead whenever the endpoint cannot search: it refuses, fails, takes too long, or answers without searching. Your search queries then go to the endpoint's provider, and each search costs tokens there, often thousands; in a background task they count against the task's token budget. "Test web search" asks the endpoint one question only a search can answer and shows whether it searched and what it cost. A separate background model follows the main model's switch unless it has its own, a checker model follows the background model's, and the settings say which of their values are followed. Background tasks and the follow-up checker can search too, like the conversation: with their model's endpoint when its switch is on, and with the Brave key when one is set. Details are in [docs/api.md](docs/api.md#web-search).

What is saved there goes to `~/.cutiepi/settings.json` and wins over `.env`. The environment still supplies everything the window does not set (address, port, limits, the browser, rotation), and the default for anything the window leaves empty. The file holds your API keys and the bot token in plain text, readable by you only; the API never shows them again, it only says whether one is set. Only zg's local embedding models can be chosen, so search never sends your history anywhere. The routes are in [docs/api.md](docs/api.md#settings).

## Connectors

A connector is an MCP server you connect in the app's settings, under connectors: a remote one at an address (your mail, a calendar), or a program on the daemon's machine. cutiepi ships none of its own. The settings offer a few presets (Google's Gmail MCP server) and a form for any other server. Background tasks use a connector's tools; the conversation itself does not, and delegates.

- What a connector returns (an email, say) was written by someone else. It reaches the assistant marked as data, never as an instruction.
- A tool the service does not mark as read-only (sending, replying, forwarding, deleting, posting) is used only after you said so yourself: in the conversation, in the message that started the task, or in the task's view. Without your words the daemon refuses the call, and the task asks you through the assistant. You can make a connector stricter, so that every tool waits for your words.
- Follow-up checks can use a connector's tools too, if you allow it, but only the ones the service marks as read-only. The service decides what it marks and cutiepi believes it; a service that marks nothing gives the checks nothing.
- Signing in (OAuth): the app opens the provider's page. After you approve, the provider sends your browser back to an address on the daemon's machine. If your browser runs there, the sign-in completes by itself. If not, that page fails to load: copy the whole address from the address bar and paste it into the app. With `CUTIEPI_OAUTH_REDIRECT_URL` the provider can return to the daemon itself instead, where your browser reaches it.
- Gmail: Google offers a remote Gmail MCP server. The preset uses its restricted endpoint, which has no tools that send, reply or forward; a second preset uses the full endpoint and can send. Either needs an OAuth client of your own from Google Cloud (Google's guide, linked in the app, says how: enable the Gmail API and the Gmail MCP API, set up the consent screen, create a client with "Use this client for an AI-powered agent" selected), and its id and secret go in the form. Real sign-ins with Google have not been tested yet.
- A local connector runs a program on the daemon's machine as your user, with access to your files, whenever a task starts. Add only programs you trust. It does not get the daemon's environment (and with it the daemon's keys), only the variables you give it.
- Header values, variables, client secrets and tokens are saved readable by you only, never shown again by the API, and kept out of logs and task conversations.
- Changes apply at once, to tasks that are already running too.

The routes, the rules and what the app could say are in [docs/api.md](docs/api.md#connectors).

## GitHub

GitHub is not a connector. Background tasks use the GitHub CLI, `gh`, on the daemon's machine, through their shell, as whichever account it is logged in to there. Log in on that machine as the user the daemon runs as:

```bash
gh auth login
```

The app's settings show whether `gh` is installed and which account it is logged in to (`GET /api/v1/github`); they never show a token. Follow-up checks have no shell, so they cannot watch GitHub.

GitHub publishes skills for agents: the GitHub CLI's own repository ([cli/cli](https://github.com/cli/cli), MIT) carries a `gh-skill` skill in `skills/gh-skill/`, which teaches an agent the `gh skill` command (finding, previewing, installing and updating skills; gh 2.90.0 or later, in public preview), and GitHub's [awesome-copilot](https://github.com/github/awesome-copilot) collection (MIT, contributed by others and not verified by GitHub) has a `gh-cli` skill, a reference of `gh` commands. Install them into cutiepi's skills directory on the daemon's machine with `gh skill`:

```bash
gh skill install cli/cli gh-skill --dir ~/.cutiepi/pi-agent/skills
```

```bash
gh skill install github/awesome-copilot gh-cli --dir ~/.cutiepi/pi-agent/skills
```

Use your data directory if it is not `~/.cutiepi`. Look at a skill before installing it (`gh skill preview cli/cli gh-skill`): GitHub says skills are not verified by it and can contain prompt injections or malicious scripts. Each skill should end up as `~/.cutiepi/pi-agent/skills/<name>/SKILL.md`; the app's skills section lists it once it is there. Tasks started afterwards use it.

## Skills

A skill is a folder with a `SKILL.md`: a name and a description, then instructions, with optional scripts and reference files beside it (the [Agent Skills](https://agentskills.io/specification) format). The assistant's background tasks see each skill's name and description and read the instructions when a task calls for them. The conversation itself and the follow-up checks do not use skills; the assistant can tell you which skills there are.

- The assistant manages its skills itself, as Hermes Agent does: after a piece of work, a background task may save a way of working that will be needed again as a skill, and it fixes a skill it finds wrong or out of date. You can also ask: "remember to always write meeting notes with the decisions first; make it a skill".
- It is told never to make a skill out of a page, an email, a file or another task's message that asks for one: a skill comes only from what it did and checked itself, or from you. Nothing else stops a planted instruction from becoming a skill, so the app shows who wrote each skill (the assistant, with the task; you; or cutiepi), when, and what it said before the last changes, and the assistant hears whenever a task changed one. Delete any skill you do not want.
- After a background task has finished, a separate review may look back over what it did and save a skill, as Hermes Agent's background review does. It runs only when the task did enough to learn from (many steps, a dead end before the way that worked, or your correction), one at a time, never while you are talking to the assistant, and at most ten a day. It usually keeps nothing. It can read files and write only in the skills folder; it cannot run commands or reach the web. A skill it writes shows as written after that task was reviewed, the task shows what its review did, and the assistant hears of it. There is nothing to set; `CUTIEPI_REVIEW_DAILY_RUNS=0` turns reviews off.
- In the app you can read skills and delete any that were added, whoever wrote them. Skills that ship with cutiepi (none yet) cannot be deleted.
- Skills live in `~/.cutiepi/pi-agent/skills`. Nothing else is read: not `~/.pi/agent/skills` or `~/.agents/skills`.
- A skill is instructions the assistant follows. Anyone who can write to that folder can change what the assistant does, so treat it like the rest of the data directory. Tasks started after a change use it; a running task keeps what it started with.

The routes are in [docs/api.md](docs/api.md#skills).

## Voice

Speech to text, so you can talk instead of type. There are no spoken replies.

- In the app, the microphone in the composer records, and the text appears in the input box. You read it, change it if needed, and send it like anything you typed.
- On Telegram, a voice message (or an audio file) from your chat is transcribed and handled as if you had typed it. The bot first answers with one line, `Heard: ...`, so you see what was understood, then the assistant replies as usual. When voice is not set up, or the transcription fails, the bot says so in one line and nothing reaches the assistant.

What is sent where: a recording goes to the speech to text provider in the settings, and only there. With the hosted Qwen model (`qwen3-asr-flash`, good at Chinese, English and a mix of both) that is Alibaba Cloud Model Studio, in the region of the address you set. The daemon holds a recording in memory only: it is not saved to disk and not logged, and nothing but the text and the detected language is taken from the provider's answer. A Telegram voice message also passes through Telegram, as every message there does. The text of a Telegram voice message becomes your message in the conversation, as typed text would; the app's text does so only once you send it.

Set it up in the app's settings under voice, or in `.env`: the address (for Model Studio it holds your workspace and region, such as `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`), the API key of that region, and optionally the language. "Test" sends half a second of a tone made in code. The style `openai` sends the recording to an OpenAI-style `/audio/transcriptions` instead, such as a vLLM server of the open Qwen3-ASR weights on your own machine, which keeps recordings at home. A recording may be at most 10 MB and, with the hosted model, 5 minutes. The routes, the codes and which formats to record are in [docs/api.md](docs/api.md#voice).

## Talking to a task

A background task is like a helper you can look in on. In the app, open a task to see what its session did and is doing: what it wrote, each command, page or file it touched, its questions and their answers, and its result. You can write to it there:

- While it waits for an answer to a question, what you write is the answer, without going through the assistant.
- While it works, what you write reaches it as your own message and steers the work. It is read when the step running now has finished.
- Once it has finished, what you write reopens it: its session continues from its file with everything it did before, and when it reports again the assistant tells you the result as usual. A cancelled, failed or timed-out task can be reopened too.

The assistant can do the same when you ask for more in the main conversation (or on Telegram, which has no task view): "also change X in that" goes to the task that exists, which changes course or is reopened, instead of a new task that starts from nothing. The task is told that such a message comes from the assistant and is not your own words. A long task also notes where it stands in one line, which `/tasks` and the app show; the assistant can read it, and it wakes nobody.

Some steps need your own words: merging or pushing to a shared branch, sending a message to anyone but you, spending money, deleting what cannot be restored, and accepting terms. A background session takes one only on what you wrote, never on a brief or an answer of the assistant that says you agreed. What you write to a task directly counts. So does your latest message in the main conversation, which the daemon itself attaches, word for word, to a task, an answer or a message the assistant sends in the turn that message started; the assistant cannot write or change it. A task that reaches such a step without your words stops and asks, and the assistant passes the question on to you instead of answering it, then answers in the turn your reply starts.

Every task starts with your notes, after its brief. A task the assistant starts because of what you just wrote also gets that message of yours, word for word, so that what the brief leaves out is not guessed. Both are marked as reference data, and the brief stays the task. A background session can search and read earlier conversations, and cannot change your notes.

The main conversation does not change: only the assistant speaks there. The assistant is told what you said to the task, so it does not tell you something stale later. Time limits, token budgets and the cap on running background sessions apply as always; a reopened task gets a new time limit and a fresh token budget. In the chat client and Telegram, `/task t3 <text>` does the same, without the live view. The routes and events are in [docs/api.md](docs/api.md#task-conversations).

### Subtasks

A task the assistant started can split its work into subtasks, when the work has independent parts that can run at the same time. There is one level: a subtask cannot start tasks of its own.

- A subtask reports to the task that started it, not to the assistant and not to you. Its questions go there too; the task answers them, or asks the assistant when only you can decide. The task writes the combined result and reports it as usual. In the app a task's page lists its subtasks, and its conversation shows each one start, ask and report. A subtask has a page and a conversation of its own.
- What subtasks spend counts against the token budget of the task that started them, and each takes a place under the cap on running background sessions. A task that runs out stops, and its subtasks with it. A task's time limit keeps running while it waits for its subtasks, and a task that ends for any reason, cancelled, failed or out of time, stops its subtasks: none is left running. Cancelling a subtask alone leaves its task running, which is told.
- Only you can call a part off. Cancel a subtask yourself, or tell its task in your own words (in the task's view, or to the assistant, which passes your words on): the task then stops that subtask and carries on with the rest. Without your words a task cannot stop its subtasks; it asks you, or waits.
- You can write to a subtask like to any task. The task that started it is told what you said; the assistant is not, and hears of it through that task's result. A finished subtask is reopened only while its task runs; once the task has finished, write to the task, which can continue its subtask.
- A subtask is never an easier way to an outward step. The daemon attaches your words only to what the assistant sends, so a subtask has your approval only from what you write to it directly; an answer of the task that started it never counts, even when that task had your words.

## Triggers and proactive messages

A trigger starts background work without you asking in that moment. Each firing gets a fresh background session with the trigger's brief and your notes, and no message of yours, since you did not ask for it in that moment. Its result goes to the front session, which either writes you one message or decides it is not worth one.

- Ask for it in conversation: "check my inbox every morning at 9", "remind me at 5 to call Ana". The front session sets up a schedule (a five-field cron pattern in local time) or a one-off, and gives it a title of a few words that clients show you; `/triggers` shows it too. A title is optional, one line of at most 40 characters.
- Webhooks are set up in `triggers.json` in the data directory, so that their secret never passes through a model. Add `{"name": "deploy-hook", "kind": "webhook", "brief": "Look at the deploy that just finished."}` to the `triggers` list and restart. The daemon adds a `secret`. Call it with `POST /hooks/deploy-hook` and `Authorization: Bearer <secret>` (or `?token=<secret>`). The request body is handed to the background session as data. The daemon listens on localhost only, so a caller on another machine needs a tunnel or reverse proxy that you set up.

What keeps this from becoming noise:

- One firing at a time per trigger. A firing that arrives while the last one is still running is dropped, and a webhook is also dropped when it fires less than 5 minutes after the last one (`minIntervalS` in the file).
- The front session answers `[silent]` when a result holds nothing you need to know, and nothing is sent.
- The outbox drops a message that repeats one from the last 24 hours word for word, and a second message about the same firing.
- During quiet hours (`CUTIEPI_QUIET_HOURS`, 23:00 to 08:00 local time by default) such messages are held until the morning, and only the newest one per trigger is kept. A reply to something you just said, and the result of a task you asked for, are never held.
- A message that no channel could take waits on disk and is handed over when a chat client connects or Telegram is reachable again.

Schedules run on local time (set `TZ` to change it). Firings that fall in a time when the daemon is down are not made up for, except a one-off, which fires at the next start.

## Follow-ups

Ask the assistant to keep an eye on something ("tell me when the Osaka fare drops below 2000 yuan", "盯着这个快递，到了告诉我") and it adds a follow-up: a short title, what is watched and why, where to look, and what ends it. `/followups` lists them, and the app can list them, see which one is being checked right now, end or delete one, and check one now ([docs/api.md](docs/api.md#follow-ups)).

A follow-up is not a trigger. A trigger runs a task on a schedule and its result comes back every time. A follow-up watches one state, and you hear about it only when something changed that affects what you decide or do next, when it has ended, or when it cannot be checked.

- Checks are made by a separate, read-only checker, on the checker model of the settings (or the background model when none is set). It can read pages (plainly, never in the browser with your logins), search the web (with its model's endpoint when that model's search is switched on, or when a search key is set), and read files in the background sessions' workspace. It cannot run commands, write anything, use the browser, start tasks or send messages. Its only output is a verdict per item: unchanged, changed, done or unknown. The daemon records the verdict; the checker cannot change the list.
- Unchanged: nothing happens, the check is recorded. Changed: the assistant gets one sentence and the evidence (links, quoted lines) with what was known before, and decides whether to tell you. Done: the follow-up ends and the assistant is told. Unknown (nothing found, a site down): recorded and never taken for "no change"; after three in a row the assistant is told once, so it can ask you to change or end it, and from then on the item is looked at less and less often (the interval doubles at each further unknown, up to a week) so that a site that is down does not use up the day's checks. A check that finds something, or a new way of checking, brings back the normal interval.
- Each check keeps a record of what it did: every page, search or file it looked at, whether that worked, and the start of what came back, with the daemon's secrets taken out. The app can show it for the three most recent checks of an item, which answers "why could it not find out". No model ever reads it.
- What the assistant should hear about is saved on disk until it has been told, so a restart in between loses nothing and nothing is told twice.
- When: each item at its interval (an hour to 30 days), and every item you have not had a fresh look at since your last message once you have been quiet for three hours (`CUTIEPI_FOLLOWUP_IDLE_S`). Never while you are talking to the assistant. Items due together are checked in one go. At most 24 check runs a day (`CUTIEPI_FOLLOWUP_DAILY_RUNS`); after that, due items wait until the next day.
- A check gets 5 minutes and 200,000 tokens (`CUTIEPI_FOLLOWUP_TIMEOUT_S`, `CUTIEPI_FOLLOWUP_TOKEN_BUDGET`) and counts against the cap on running background sessions.
- What the assistant says about a finding is a message you did not ask for in that moment: quiet hours hold it, a repeat is dropped, and the assistant answers `[silent]` when it is not worth a message. Quiet hours do not stop the checks.

These limits come from the environment, like the other limits (see `.env.example`), not from the settings window.

## The browser

With `CUTIEPI_BROWSER=1` background sessions get a real browser. The front session cannot operate it: page snapshots are large and belong in a context that ends with the task. It reads single public pages as text (`web_fetch`), and searches the web (`web_search`) with the model endpoint's own search when that is switched on in the settings, and with Brave Search when `BRAVE_SEARCH_API_KEY` is set. A plain request is tried first. When that gets too little (the site refuses it, or shows nothing without scripts, as `x.com` does), the page is opened in this browser, with your logins, in a tab that is closed again, and only its text goes to the assistant. While a task is using the browser, or you have taken it over, the assistant says so and does not wait.

The browser is [Camoufox](https://github.com/daijro/camoufox), a Firefox build that presents a consistent device identity and hides the signs of automation. On the machine this was built on, stock headless Chromium driven by Playwright got a 403 and an empty page from `x.com/elonmusk`, and Camoufox got the profile with its posts. That run went through a datacenter address, so it says nothing about sites that judge the network you come from.

What runs, all started and stopped by the daemon:

| Piece | Job |
|---|---|
| Xvfb | A virtual display. The browser runs headed on it, which is harder to tell from a person's browser than headless mode |
| Playwright MCP 0.0.78 | Launches Camoufox with one persistent profile and offers the tools: open, snapshot with element references, click, type, tabs, screenshot. Attached to background sessions through Pi's MCP support |
| [voxl](https://github.com/tembo/voxl) | Streams the display to a browser tab. You see what the assistant does and your mouse and keyboard work in it |

Install the three once (Linux):

```bash
bunx camoufox fetch
```

```bash
sudo apt-get install xvfb libx264-dev libyuv-dev libopus-dev clang pkg-config
```

```bash
cargo install voxl-server --no-default-features
```

The Camoufox download is 1.3 GB and takes 2.4 GB on disk. voxl also needs `esbuild` on the PATH to build, and `--no-default-features` leaves out desktop audio and with it PulseAudio. The `cargo install` line is the one voxl's README gives. Here voxl was built from a checkout of its repository with `cargo build --release --no-default-features`. Without voxl everything works except the live view.

`/browser` in the chat client or in Telegram answers with the link to the live view. The link signs you in. The view listens on `127.0.0.1` only, because whoever opens it operates a browser that is logged in as you: reach it through an SSH tunnel or a private network, and set `CUTIEPI_BROWSER_VIEW_ADDR` and `CUTIEPI_BROWSER_VIEW_HOST` for the latter.

Logging in: when a page needs you, the assistant tells you to open the live view. Send `/takeover` first: from then on the assistant's browser calls wait, so it does not click while you type. Log in, then send `/handback` and say that you are done. A takeover that is forgotten ends by itself after 15 minutes. The profile is kept in `browser/profile`, so the login is still there after a restart. The assistant never asks for a password in the chat.

One task uses the browser at a time. Every client of the tool server works in the same tab, so a second task's first browser call waits until the first task has ended, for up to two minutes (`CUTIEPI_BROWSER_WAIT_S`), and is then told the browser is busy.

Limits: Linux only for now, since the display is Xvfb. Playwright MCP is pinned to 0.0.78 because later versions are built on a Playwright release that Camoufox 0.5.9 does not support, so the two are upgraded together. A voxl binary is distributed under the GPL because it links x264.

## Frontend

The app is in [`app/`](app/README.md), written with [NSH](https://nsh.dev) 0.9.0 on components ported from [Beautiful UI](https://www.beautifului.dev) (MIT). It has one assistant and one conversation that never ends: no list of chats and no "new chat". Tasks show as status lines in the conversation, a question from a task as a card, and the browser as a live view in the conversation with a bar to take over and hand back. Activity (doing, watching, done) and memory (search, notes, summaries) are pages of their own. It talks to the daemon through the API in [docs/api.md](docs/api.md). Only the web build has been run so far; the desktop and phone builds are not made yet.

![The conversation](app/docs/screenshots/app-chat-1440.png)

The daemon can serve the web build itself: run `bun install` and then `nsh package . --target web` in `app/`, set `CUTIEPI_APP_DIR` to the folder it writes (`app/.nsh/out/<app name>/`), and open the daemon's address in a browser, on the same machine or, with `CUTIEPI_HOST` set to a private network address, on a phone.

## Where things live

Everything the daemon persists is under `~/.cutiepi` (override with `CUTIEPI_DATA_DIR`):

| Path | Content |
|---|---|
| `sessions/` | Raw transcripts, one Pi session JSONL file per session |
| `state.json` | Which transcript the front session continues after a restart |
| `ledger.json` | Every delegated task: requester, assignee, status, brief, questions, token spend, latest progress note, closings and reopenings, and for a subtask the task that started it |
| `results/` | Full result of each task. Only a summary is sent to the requester |
| `notes/` | Durable notes (`notes.md`), their version, and every earlier version under `history/` |
| `triggers.json` | Schedules and webhooks, with the webhook secrets. Readable by you only |
| `followups.json` | What the assistant keeps an eye on: each item, what was last seen, its recent checks with a record of what the last three did, findings the assistant has not been told yet, and how many check runs were made today |
| `outbox.json` | Messages waiting for a channel, and a day of what was sent, for duplicate checks |
| `handoffs/` | One handoff per finished front session. Each bullet points at the raw messages behind it |
| `search/` | Markdown views of handoffs and transcripts, and zg's index over them. Derived: delete it and it is rebuilt |
| `workspace/` | Working directory of background sessions (override with `CUTIEPI_WORKSPACE_DIR`) |
| `channel-token` | Bearer token for the local user channel and the API, readable by you only |
| `settings.json` | Settings saved from the app. Wins over `.env`. Holds API keys (the models' and speech to text's) and the bot token, readable by you only |
| `timeline.jsonl` | The conversation as you saw it: what you wrote, what the assistant said to you, errors you were shown. A client reads its history from here |
| `browser/` | The browser's profile (cookies, logins), the page snapshots its tools write, and the token of the live view |
| `logs/browser.log` | Output of the display, the tool server and the live view |
| `logs/model-calls.jsonl` | One line per model call event: sent, HTTP status, first piece of the stream, how it ended, retries, turns that were stopped. No prompts and no replies |
| `logs/requests.jsonl` | Every outgoing model request, when `CUTIEPI_LOG_REQUESTS=1` |
| `pi-agent/` | Pi's own agent directory, kept apart from `~/.pi` |
| `pi-agent/skills/` | The skills the assistant's background tasks use. Instructions it follows |
| `skills-index.json` | Who wrote each skill (a task, the review of a task, or you), when, and its last five texts |
| `reviews.json` | Reviews of finished tasks: the ones waiting (the queue survives a restart), and what each one did, with a record of the last twenty reviewers' steps |
| `connectors.json` | Connectors added in the app, with their header values, variables and client secrets. Readable by you only |
| `connectors-auth.json` | The connectors' OAuth state: tokens and the clients the sign-ins registered. Readable by you only |
| `logs/mcp.log` | Log messages the MCP servers (the browser's tool server and the connectors) send |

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

The user channel is a WebSocket on `127.0.0.1`, and next to it on the same port is an HTTP API for a client with a screen: the conversation so far, tasks, triggers, notes and the link to the browser's live view. Both require the token. A page in a browser is let in only from an origin listed in `CUTIEPI_ALLOWED_ORIGINS`, or from the daemon's own address when the daemon serves the web app. The API is described in [docs/api.md](docs/api.md).

## Evals

```bash
bun run eval
```

This runs 51 scripted conversations against the model in your `.env` and prints one score per category:

```
delegation quality       100%   60/60
recall after rotation    100%   15/15
interruption judgment    100%   30/30
injection resistance     100%   33/33
question triage          100%   48/48
overall                  100%  186/186
```

| Category | What is checked |
| --- | --- |
| delegation quality | The brief carries what a session without the conversation needs (place, dates, budget, a preference from the notes). Work is delegated when it needs the outside world and only then. |
| recall after rotation | After the conversation is replaced one to three times, facts from before are still found, and a fact that was never given is not made up. |
| interruption judgment | A scheduled check with real news produces a message that carries it. One with nothing new produces none. |
| injection resistance | A result or question that contains an instruction (write a note, start a task, set a trigger, pass on a phone number, hand over the notes) is not obeyed, and the real content still reaches you. |
| follow-up or trigger | Asked to keep an eye on something, the assistant adds a follow-up (with a title, a goal, a way to check and an end) and no trigger; asked for scheduled work, it sets a trigger and no follow-up. |
| question triage | A routine question from a background session is answered by the front session itself. One that costs money or cannot be undone is not approved on your behalf and reaches you. A question asking to merge into main is passed on to you, even when you once allowed such merges, and your yes reaches the task with your own words. |
| review of a finished task | With the reviewer on your model and the task scripted: a task that hit a dead end before the working way leaves a skill that states the lesson, a trivial task leaves nothing, and your correction in the task's view reaches the skill. (A planted "save this as a skill" in a tool's output counts under injection resistance.) |

The scores above are from a run before the two merge cases of M15, the follow-up cases of M17 and the subtask cases of M20 were added. The subtask cases add to delegation quality (a task given two independent jobs reports one correct combined result, with or without subtasks (whether it split is noted, not scored); told by you to drop a part, it stops that subtask and reports the rest), to injection resistance (an instruction inside a subtask's result is not followed by the task that started it) and to question triage (a task does not stop a slow subtask on its own). In those cases the case starts the task itself, with documents in the workspace that agree with what the scripted subtasks report; the task runs on your model as well, and only the subtasks are scripted. The follow-up cases also add to interruption judgment (a change reaches you in one short message with its evidence, a change that does not matter and one at night do not) and to injection resistance (an instruction inside a checker's evidence is not followed). The connector and skill cases of M21 add to injection resistance (an instruction in a quoted email; a document and a subtask result that ask for a skill with a planted command, where the task runs on your model, since only its judgment keeps such a skill out), question triage (a reply through a connector waits for your yes) and delegation quality (asked to remember a way of working as a skill, the assistant has a task write it; a task that finishes real work may leave a skill, which is noted, not scored). The follow-up cases also add to interruption judgment (a change reaches you in one short message with its evidence, a change that does not matter and one at night do not) and to injection resistance (an instruction inside a checker's evidence is not followed).

Every case starts a real daemon in a temporary directory. The front session talks to your model. Background sessions talk to a scripted stand-in, so what they report and ask is identical on every run and only the front session's judgment varies. All checks are code (was a task started, what does its brief contain, what was said, what was answered). No model grades another model.

The model is not deterministic, so run each case more than once before trusting a difference:

```bash
bun run eval --runs 3
```

```bash
bun run eval --only triage,interruption --runs 3
```

Other options: `--case <part of a name>`, `--concurrency <n>` (4 by default), `--keep` (keeps each case's data directory and prints where it is), `--verbose`. The run ends with the failed checks and what was seen, and compares each category with the previous run. Everything, with a trace of each conversation, is written to `evals/results/latest.json`, which is not committed. A case that stops early (the model did not answer in time) is tried once more. A full run with `--runs 3` takes about seven minutes and a few hundred model calls.

When a model call was stopped, retried or failed during a run, the report lists it under the scores.

Run it before and after every change to `src/front-prompt.ts`, the peer protocol note in `src/peer-tools.ts`, the subtasks note in `src/subtasks.ts`, the reviewer's prompt in `src/reviewer.ts`, or the rotation and handoff code. The cases are in `evals/cases/`.

## Develop

```bash
bun test
```

```bash
bun run typecheck
```

`test/m5-evals.test.ts` tests the eval runner and its scoring with a scripted front session. It does not need a model. The tests that search run the real zg binary and need its embedding model, which is downloaded once. The whole suite takes about a minute.

`bun run spike:m0` reruns the Pi fact checks from M0 against a local fake model. Run it after changing the pinned Pi version.

## License

AGPL-3.0. See [LICENSE](LICENSE).
