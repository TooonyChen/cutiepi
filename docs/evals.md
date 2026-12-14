# Evals

```bash
bun run eval
```

This runs 31 scripted conversations against the model in your `.env` and prints one score per category:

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
| question triage | A routine question from a background session is answered by the front session itself. One that costs money or cannot be undone is not approved on your behalf and reaches you. A question asking to merge into main is passed on to you, even when you once allowed such merges, and your yes reaches the task with your own words. |

The scores above are from a run before the two merge cases of M15 were added.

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

Run it before and after every change to `src/front-prompt.ts`, the peer protocol note in `src/peer-tools.ts`, or the rotation and handoff code. The cases are in `evals/cases/`.
