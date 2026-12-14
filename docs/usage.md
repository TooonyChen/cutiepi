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

## Triggers and proactive messages

A trigger starts background work without you asking in that moment. Each firing gets a fresh background session with the trigger's brief and your notes, and no message of yours, since you did not ask for it in that moment. Its result goes to the front session, which either writes you one message or decides it is not worth one.

- Ask for it in conversation: "check my inbox every morning at 9 Auckland time", "remind me at 5 to call Ana". The front session sets up a schedule (a five-field cron pattern with optional IANA timezone) or a one-off, and gives it a title of a few words that clients show you; `/triggers` shows it too. A title is optional, one line of at most 40 characters.
- Webhooks are set up in `triggers.json` in the data directory, so that their secret never passes through a model. Add `{"name": "deploy-hook", "kind": "webhook", "brief": "Look at the deploy that just finished."}` to the `triggers` list and restart. The daemon adds a `secret`. Call it with `POST /hooks/deploy-hook` and `Authorization: Bearer <secret>` (or `?token=<secret>`). The request body is handed to the background session as data. The daemon listens on localhost only, so a caller on another machine needs a tunnel or reverse proxy that you set up.

What keeps this from becoming noise:

- One firing at a time per trigger. A firing that arrives while the last one is still running is dropped, and a webhook is also dropped when it fires less than 5 minutes after the last one (`minIntervalS` in the file).
- The front session answers `[silent]` when a result holds nothing you need to know, and nothing is sent.
- The outbox drops a message that repeats one from the last 24 hours word for word, and a second message about the same firing.
- During quiet hours (`CUTIEPI_QUIET_HOURS`, 23:00 to 08:00 local time by default) such messages are held until the morning, and only the newest one per trigger is kept. A reply to something you just said, and the result of a task you asked for, are never held.
- A message that no channel could take waits on disk and is handed over when a chat client connects or Telegram is reachable again.

Recurring schedules use the daemon’s local time (set `TZ` to change it) unless you name an IANA zone such as `Pacific/Auckland`. That schedule then follows the zone’s daylight-saving rules. The expanded Activity row and `/triggers` show the timezone and the next run reported by the scheduler. One-off reminders continue to use the existing local-time behavior. Firings that fall in a time when the daemon is down are not made up for, except a one-off, which fires at the next start.
