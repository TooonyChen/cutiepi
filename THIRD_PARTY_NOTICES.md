# Third-party notices

cutiepi is licensed under the AGPL-3.0 (see `LICENSE`). Parts of it are adapted from the projects
below, under their own licenses, whose notices follow.

## Hermes Agent

https://github.com/NousResearch/hermes-agent

Adapted: the prompt of the reviewer of a finished task (`REVIEWER_SYSTEM_PROMPT` in
`src/reviewer.ts`) takes ideas and some phrasing from Hermes Agent's background skill review
prompt (`_SKILL_REVIEW_PROMPT`, `_LESSON_LAYER_BLOCK` and `_DO_NOT_CAPTURE_BLOCK` in
`agent/background_review.py`) and from the `skill_manage` tool's description
(`tools/skill_manager_tool.py`, "Write lessons, not logs"): what not to save (one-off work,
failures the session did not get past, errors from the machine's state, claims that a tool does not
work), lessons as rules with the reason, and changing an existing skill rather than adding a near
duplicate. The trigger after a number of tool calls follows `skills.creation_nudge_interval`
(`agent/review_signals.py`). The code is cutiepi's own.

```
MIT License

Copyright (c) 2025 Nous Research

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
