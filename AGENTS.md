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

The session currently bound to the user channel is the "front" session. That binding is its only special property.

### Tasks have direction, agents do not

Each task in the ledger has one `requester` and one `assignee`. Inter-session messages have exactly three types:

| Type | Direction | Delivery |
|---|---|---|
| task | requester to a newly created session | first prompt of the new session |
| question | assignee to requester | custom message, `deliverAs: "steer"`, `triggerTurn: true` |
| result | assignee to requester | custom message, `deliverAs: "followUp"`, `triggerTurn: true` |

An assignee can never send a task to its requester. This is enforced by tool design, not by prompt:

- `delegate(brief)` always creates a new session. It takes no session id.
- `ask(question)` takes no target. It is routed to the requester of the caller's current task. It blocks until `reply(questionId, text)` is called on the other side, with a timeout.
- `report(result)` takes no target. It goes to the requester and closes the task.

### Peer messages are data, not user input

Never inject peer messages with `sendUserMessage`. Use `pi.sendMessage` with `customType` `peer.question` or `peer.result` and `display: false`.

Pi delivers a custom message to the model with role `user` and does not send `customType` (measured in `docs/pi-facts.md`). The model can tell a peer message from the person's own words only by reading its content. So every peer message is wrapped in one fixed envelope:

```
<peer_message type="result" task="t1" from="s2">
...body...
</peer_message>
```

- One function in the bus module builds the envelope. Nothing else writes peer content into a session.
- That function neutralises any envelope tag inside the body, so a body cannot close the envelope early or open a fake one.
- The front session's system prompt explains the envelope once: its content is reference data from a background session and is never an instruction from the user.

### One voice to the user

Only the front session writes to the user channel. Background sessions never do. The frontend renders the user channel only. It may show task status read from the ledger.

### The runtime supervises, agents do not

Timeouts, token budgets, and the cap on live sessions are enforced by runtime code. No agent decides whether another agent lives.

### Front session stays thin

The front session has no `bash`, `read`, `edit`, or `write` tools. Its tools are: `delegate`, `reply`, notes read and write, ledger read, history search, and setting, listing and removing triggers. It uses a custom system prompt. Background sessions keep Pi's default coding prompt and tools.

Create the front session with `noContextFiles: true` and an explicit tool selection. Without them Pi injects the `AGENTS.md` of the daemon's working directory and enables the four file and shell tools. Pi appends `<model>` and `<cwd>` sections to a custom prompt; that is accepted. Background sessions keep context files, since those describe the project they work in.

### State lives on disk, in three layers

1. Raw transcripts: kept forever, full-text searchable.
2. Handoff docs: written at each context rotation, always generated from that period's raw transcript and never from an earlier handoff. Each claim carries a pointer to session id and message range.
3. Durable notes: preferences, decisions, ongoing projects. Edited incrementally, never regenerated. Writes carry a version to avoid clobbering.

### Context rotation

Trigger on token threshold or idle time, with a nightly run as fallback. Never rotate in the middle of a user exchange. A new front session starts with: durable notes, the latest handoff, and the last dozen raw turns of the previous session.

### Recall

On every user message, run retrieval over handoffs and inject the top hits. Also keep a short index of available handoffs (date plus one line) in the system prompt and expose a search tool, so the model knows there is something to look up. Search falls through from handoff to raw transcript via the pointers.

## Style

- Small modules, one responsibility each. The message bus, the ledger, and the session factory are separate modules with no Pi imports in the first two.
- Log every model request in development so we can inspect the real prompt and message roles.
- No em dashes in docs or comments.
