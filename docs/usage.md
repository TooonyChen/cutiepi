# Using cutiepi

How to talk to the daemon, configure it, and work with its background tasks. Installing and starting it is in the [README](../README.md#quick-start).

## Chat commands

In the chat client, `/browser` gives the link to the browser's live view, `/tasks` lists background tasks, `/kill <id>` stops one, and `/new` starts a new conversation now: the current one is summarised into a handoff and stays searchable, and tasks still running carry over to the new one. `/triggers` lists scheduled work and `/fire <name>` runs a trigger now. `/task <id> <text>` says something to a task directly (see "Talking to a task" below). None of them goes through a model.

## Telegram

To reach the assistant from your phone, and to get its messages while no terminal is open:

1. Create a bot with [@BotFather](https://t.me/BotFather) and put its token in the app's settings, or in `.env` as `TELEGRAM_BOT_TOKEN`.
2. Write anything to your bot. The daemon answers nobody yet, lists your chat in the app's settings and logs `ignored a message from chat <number>`.
3. Pick your chat in the app's settings, or put that number in `.env` as `CUTIEPI_TELEGRAM_CHAT_ID` and restart.

Only that one chat is served. The bot uses long polling, so the machine needs no public address. The same commands work there: `/tasks`, `/triggers`, `/new`, `/kill <id>`, `/fire <name>`, `/task <id> <text>`.

For messages to arrive while your laptop is closed, the daemon has to run on a machine that stays on.

## Settings

The app's settings window sets the main model, an optional separate model for background sessions, the embedding model of history search, the Telegram bot and its chat, and quiet hours. A change takes effect without a restart: the conversation moves to a new model at its next turn, and background tasks started afterwards use it.

For each model, "Fetch models" asks the endpoint which models it offers (its `/models`, with the address and key typed in the window, before anything is saved), and the model name becomes a choice from that list; the name can still be typed by hand, for endpoints that list nothing. Choosing a listed model also fills its context window and output limit when the endpoint gives them. Each model has a thinking effort: default sends nothing and leaves it to the endpoint; otherwise the choices are the levels the endpoint lists for that model, in its order and under its own names (such as low, high, xhigh or ultra), sent verbatim as `reasoning_effort`. They are remembered with the model, so they need no new fetch. A model the endpoint says has no thinking levels gets none, and a model it said nothing about (or one typed by hand) is offered minimal, low, medium, high, xhigh and max. "Test connection" sends the same effort, so a refusal shows there. A separate background model uses the main model's effort, where it has that level, unless it has its own.

What is saved there goes to `~/.cutiepi/settings.json` and wins over `.env`. The environment still supplies everything the window does not set (address, port, limits, the browser, rotation), and the default for anything the window leaves empty. The file holds your API keys and the bot token in plain text, readable by you only; the API never shows them again, it only says whether one is set. Only zg's local embedding models can be chosen, so search never sends your history anywhere. The routes are in [api.md](api.md#settings).

## Talking to a task

A background task is like a helper you can look in on. In the app, open a task to see what its session did and is doing: what it wrote, each command, page or file it touched, its questions and their answers, and its result. You can write to it there:

- While it waits for an answer to a question, what you write is the answer, without going through the assistant.
- While it works, what you write reaches it as your own message and steers the work. It is read when the step running now has finished.
- Once it has finished, what you write reopens it: its session continues from its file with everything it did before, and when it reports again the assistant tells you the result as usual. A cancelled, failed or timed-out task can be reopened too.

The assistant can do the same when you ask for more in the main conversation (or on Telegram, which has no task view): "also change X in that" goes to the task that exists, which changes course or is reopened, instead of a new task that starts from nothing. The task is told that such a message comes from the assistant and is not your own words. A long task also notes where it stands in one line, which `/tasks` and the app show; the assistant can read it, and it wakes nobody.

Some steps need your own words: merging or pushing to a shared branch, sending a message to anyone but you, spending money, deleting what cannot be restored, and accepting terms. A background session takes one only on what you wrote, never on a brief or an answer of the assistant that says you agreed. What you write to a task directly counts. So does your latest message in the main conversation, which the daemon itself attaches, word for word, to a task, an answer or a message the assistant sends in the turn that message started; the assistant cannot write or change it. A task that reaches such a step without your words stops and asks, and the assistant passes the question on to you instead of answering it, then answers in the turn your reply starts.

Every task starts with your notes, after its brief. A task the assistant starts because of what you just wrote also gets that message of yours, word for word, so that what the brief leaves out is not guessed. Both are marked as reference data, and the brief stays the task. A background session can search and read earlier conversations, and cannot change your notes.

The main conversation does not change: only the assistant speaks there. The assistant is told what you said to the task, so it does not tell you something stale later. Time limits, token budgets and the cap on running background sessions apply as always; a reopened task gets a new time limit and a fresh token budget. In the chat client and Telegram, `/task t3 <text>` does the same, without the live view. The routes and events are in [api.md](api.md#task-conversations).

### Subtasks

A task the assistant started can split its work into subtasks, when the work has independent parts that can run at the same time. There is one level: a subtask cannot start tasks of its own.

- A subtask reports to the task that started it, not to the assistant and not to you. Its questions go there too; the task answers them, or asks the assistant when only you can decide. The task writes the combined result and reports it as usual. In the app a task's page lists its subtasks, and its conversation shows each one start, ask and report. A subtask has a page and a conversation of its own.
- What subtasks spend counts against the token budget of the task that started them, and each takes a place under the cap on running background sessions. A task that runs out stops, and its subtasks with it. A task's time limit keeps running while it waits for its subtasks, and a task that ends for any reason, cancelled, failed or out of time, stops its subtasks: none is left running. Cancelling a subtask alone leaves its task running, which is told.
- Only you can call a part off. Cancel a subtask yourself, or tell its task in your own words (in the task's view, or to the assistant, which passes your words on): the task then stops that subtask and carries on with the rest. Without your words a task cannot stop its subtasks; it asks you, or waits.
- You can write to a subtask like to any task. The task that started it is told what you said; the assistant is not, and hears of it through that task's result. A finished subtask is reopened only while its task runs; once the task has finished, write to the task, which can continue its subtask.
- A subtask is never an easier way to an outward step. The daemon attaches your words only to what the assistant sends, so a subtask has your approval only from what you write to it directly; an answer of the task that started it never counts, even when that task had your words.


## Triggers and proactive messages

A trigger starts background work without you asking in that moment. Each firing gets a fresh background session with the trigger's brief and your notes, and no message of yours, since you did not ask for it in that moment. Its result goes to the front session, which either writes you one message or decides it is not worth one.

- Ask for it in conversation: "check my inbox every morning at 9 Auckland time", "remind me at 5 to call Ana". The front session sets up a schedule (a five-field cron pattern with optional IANA timezone) or a one-off, and gives it a title of a few words that clients show you; `/triggers` shows it too. A title is optional, one line of at most 40 characters.
- Webhooks are set up in `triggers.json` in the data directory, so that their secret never passes through a model. Add `{"name": "deploy-hook", "kind": "webhook", "brief": "Look at the deploy that just finished."}` to the `triggers` list and restart. The daemon adds a `secret`. Call it with `POST /hooks/deploy-hook` and `Authorization: Bearer <secret>` (or `?token=<secret>`). The request body is handed to the background session as data. The daemon listens on localhost only, so a caller on another machine needs a tunnel or reverse proxy that you set up.

What keeps this from becoming noise:

- One firing at a time per trigger. A firing that arrives while the last one is still running is dropped, and a webhook is also dropped when it fires less than 5 minutes after the last one (`minIntervalS` in the file).
- The front session answers `[silent]` when a result holds nothing you need to know, and nothing is sent.
- The outbox drops a message that repeats one from the last 24 hours word for word, and a second message about the same firing.
- During quiet hours (`CUTIEPI_QUIET_HOURS`, 23:00 to 08:00 by default), such messages are held until the window ends. Only the newest one per trigger is kept. A reply to something you just said, and the result of a task you asked for, are never held. If the daemon runs in another time zone, set **Settings → Notifications → Time zone** to a named zone such as `Pacific/Auckland`; it follows local daylight saving. Leave it blank to use the daemon’s clock. Messages already held keep their original delivery time.
- A message that no channel could take waits on disk and is handed over when a chat client connects or Telegram is reachable again.

Recurring schedules use the daemon’s local time (set `TZ` to change it) unless you name an IANA zone such as `Pacific/Auckland`. That schedule then follows the zone’s daylight-saving rules. The expanded Activity row and `/triggers` show the timezone and the next run reported by the scheduler. One-off reminders continue to use the existing local-time behavior. Firings that fall in a time when the daemon is down are not made up for, except a one-off, which fires at the next start.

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

## Follow-ups

Ask the assistant to keep an eye on something ("tell me when the Osaka fare drops below 2000 yuan", "盯着这个快递，到了告诉我") and it adds a follow-up: a short title, what is watched and why, where to look, and what ends it. `/followups` lists them, and the app can list them, see which one is being checked right now, end or delete one, and check one now ([docs/api.md](docs/api.md#follow-ups)).

A follow-up is not a trigger. A trigger runs a task on a schedule and its result comes back every time. A follow-up watches one state, and you hear about it only when something changed that affects what you decide or do next, when it has ended, or when it cannot be checked.

- Checks are made by a separate, read-only checker, on the checker model of the settings (or the background model when none is set). It can read pages (plainly, never in the browser with your logins), search the web (with its model's endpoint when that model's search is switched on, or when a search key is set), and read files in the background sessions' workspace. It cannot run commands, write anything, use the browser, start tasks or send messages. Its only output is a verdict per item: unchanged, changed, done or unknown. The daemon records the verdict; the checker cannot change the list.
- If you change what a running check watches, where it looks, when it ends, or its schedule, its old verdict isn't used. Renaming the follow-up alone doesn't discard the verdict.
- Unchanged: nothing happens, the check is recorded. Changed: the assistant gets one sentence and the evidence (links, quoted lines) with what was known before, and decides whether to tell you. Done: the follow-up ends and the assistant is told. Unknown (nothing found, a site down): recorded and never taken for "no change"; after three in a row the assistant is told once, so it can ask you to change or end it, and from then on the item is looked at less and less often (the interval doubles at each further unknown, up to a week) so that a site that is down does not use up the day's checks. A check that finds something, or a new way of checking, brings back the normal interval.
- Each check keeps a record of what it did: every page, search or file it looked at, whether that worked, and the start of what came back, with the daemon's secrets taken out. The app can show it for the three most recent checks of an item, which answers "why could it not find out". No model ever reads it.
- Findings wait on disk until the assistant has answered them: its message about one is queued for you, or it chose to say nothing. If the daemon restarts, or the assistant's model request fails, before that, the finding is offered to it again, but never once its message is already queued or sent. After three failed attempts it is no longer offered, and the app shows on that check that it couldn't confirm a notification was sent. If you cancel a watch or change its goal, how it is checked, or what ends it, its findings that have not been answered yet are dropped. The checks stay in the watch's history.
- When: each item at its interval (an hour to 30 days), and every item you have not had a fresh look at since your last message once you have been quiet for three hours (`CUTIEPI_FOLLOWUP_IDLE_S`). Never while you are talking to the assistant. Items due together are checked in one go. At most 24 check runs a day (`CUTIEPI_FOLLOWUP_DAILY_RUNS`); after that, due items wait until the next day, which starts at midnight in the time zone you selected for quiet hours (the daemon's clock when you selected none). A time you name for a check ("look again tomorrow at nine") is on your device's clock, or on that selected zone when the device's is not known.
- A check gets 5 minutes and 200,000 tokens (`CUTIEPI_FOLLOWUP_TIMEOUT_S`, `CUTIEPI_FOLLOWUP_TOKEN_BUDGET`) and counts against the cap on running background sessions.
- What the assistant says about a finding is a message you did not ask for in that moment: quiet hours hold it, a repeat is dropped, and the assistant answers `[silent]` when it is not worth a message. Quiet hours do not stop the checks.

These limits come from the environment, like the other limits (see `.env.example`), not from the settings window.
