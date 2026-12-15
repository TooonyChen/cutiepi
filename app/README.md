# cutiepi app

The screen of cutiepi, the always-on personal assistant: one conversation that never ends, an activity page and a
memory page. It is written in NSH 0.9.0 TSX on a component kit ported from [Beautiful UI](https://www.beautifului.dev)
(MIT, (c) 2026 Shane Levine; license in `third-party/beautiful-ui/LICENSE`). It talks to the daemon in `../src`
through the client API described in `../docs/api.md` and nothing else. What changed from the kit's originals is in
`PORTING.md`; the approved design is in `../docs/design/`.

## Where components come from

The owner's rule, for every screen: **use the Beautiful UI ports that already exist in `components/` where one fits
the job; for anything else use shadcn-nsh; never write a component of our own.** No further Beautiful UI component is
ported (the owner: the ones that are usable are all in use). A small, recorded extension of an existing port's props
stays acceptable when nothing else works.

- Beautiful UI is our NSH port in `components/` (from the registry at `https://www.beautifului.dev/r/registry.json`,
  MIT; what changed is in `PORTING.md`). It comes first where one of its ports fits: its `Button`, `SidebarNav`,
  `SearchList`, `PromptBar`, `TaskRows`, `ContextCards` and the rest. Nothing more is ported from it.
- shadcn-nsh 0.19.0 is in `components/ui/`, added only with its CLI at that exact version
  (`npx shadcn-nsh@0.19.0 add <name>`; see `PORTING.md` for serving the tag's registry when GitHub raw files are not
  reachable). It covers what Beautiful UI lacks, composed as its docs show: a settings row is `Field` with
  `FieldLabel`, `FieldDescription`, the control and `FieldError`, with a `Separator` under it; a group heading is
  `FieldLegend`; confirmations are `AlertDialog`; the window is `Dialog`; list rows are `Item` (in a `Pressable` when
  the row is pressed); a card is `Card`; a page-wide notice is `Alert`; nothing-here is `Empty`; what an action came to
  is a `Toast` (one `Toaster`, in `screens/Main.tsx`); work under way is a `Spinner`, as a Beautiful UI Button's
  `leading` element; code, a command and its output are a `CodeBlock`. Copied files are not edited; an edit that cannot be avoided is recorded in `PORTING.md`.
- When neither library has it, it is composed where it is used, from the two libraries' components, with `View` and
  `Text` for layout and plain copy only. Pieces shared by several screens of one area live next to them
  (`screens/settings/common.tsx`: the settings `Row`, `Group`, `DaemonGate`, `Actions`, `notify`), not in
  `components/`.
- The owner decided that `AppShell`, `Conversation`, `ActivityList` and `AgentScreen`, ported from Beautiful UI's demo
  app rather than its registry, count as Beautiful UI and stay as they are.
- Icons are lucide's (ISC; the set shadcn/ui and shadcn-nsh use), from the `lucide` package pinned in
  `app/package.json`, imported one by one in `components/icons.ts`; nothing is drawn by hand. A library component's
  own icon prop (MenuItem's `icon`) takes the same nodes (`glyphs.<name>`).
- `nsh/base` is used directly only inside the library components (the Beautiful UI ports are built on it), never in
  a screen.
- Icon-only buttons (the settings window's close and back) have no tooltip: Beautiful UI's Button does not pass one
  through, and the port is not edited for it. They carry an accessibility label.
- A shadcn-nsh copy that nothing uses any more is removed, with its `PORTING.md` line.

## Layout

| Path | What |
|---|---|
| `nsh.json` | App manifest: name `cutiepi`, entry `App.tsx`, theme file, Tailwind extensions. No `capabilities`, so the app may reach the address the user types (a declared list could not know it) |
| `App.tsx` | The entry: first-run screen, or the main screen once a connection is saved |
| `strings.ts`, `locales/app.yml` | Every word the app shows, in Chinese and English: the text is in `locales/app.yml` (nsh/i18n's format) and `strings.ts` reads it with `t()`; screens only use `strings.ts` |
| `locales/ui.yml` | shadcn-nsh's own words (close, more, ...), trimmed to Chinese and English |
| `nsh-ui.json`, `lib/ui/`, `components/ui/`, `themes/` | shadcn-nsh 0.19.0, copied in (see `PORTING.md`) |
| `data/` | The data layer, no UI: `api.ts` (HTTP client), `store.ts` (state as signals, socket, reconnect and catch-up, follow-ups and the checks asked for here), `followups.ts` (a follow-up's state, ended or not, the links an evidence line may offer), `transport.ts` (the real fetch and WebSocket), `settings.ts` (address and token on the device), `daemonSettings.ts` (the daemon's own settings: models, search, Telegram, quiet hours), `prefs.ts` (name, language and appearance on the device), `format.ts` (dates, schedules, durations, how long ago and when next in words), `connectors.ts` (the connectors and their presets, adding, changing, signing in and out, and the GitHub CLI's state; secret values only ever sent), `skills.ts` (the skills: list, read, delete, and who wrote one), `taskConversation.ts` (one task's own conversation while its page is open: entries by number, older pages, live entries and text over the socket, catching up after a reconnect, messages to the task), `taskThread.ts` (how a task's conversation reads: runs of steps folded, the open question, the step it is on), `route.ts` (the open task or follow-up in the web page's address), `voice.ts` (speech to text: record, stop by hand or before the daemon's limits, transcribe, hand the text back), `recorder.ts` (what a recorder is, the format to record in, WAV from PCM), `webRecorder.ts` (the browser's microphone on the web target), `types.ts` |
| `screens/` | `Main` (shell, sidebar, header status, 更多 menu, the questions, the Toaster), `AccountMenu` (the account row and its menu, `DisconnectConfirm`), `ChatPage`, `BrowserBlock`, `ActivityPage`, `TaskPage` (one task's own page), `FollowupPage` (one follow-up's own page), `followups.tsx` (what the follow-up screens share: state and verdict icons, the rows), `subtasks.tsx` (what the subtask screens share: a subtask's state icon, its label, the marker, the list), `toastRoom.ts` (a bottom composer moves up while a toast shows), `voice.tsx` (the microphone of a composer: the PromptBar's dictation button, the recording row, the text into the field), `MemoryPage`, `ConnectForm`, `settings/` (the settings window, its sections, among them `ConnectorsSection` and `SkillsSection`, and `common.tsx`: the pieces they share) |
| `components/` | The kit: one component per file, plus `icons.ts` (the app's icon names, each a lucide icon) |
| `package.json`, `bun.lock` | The app's one package, `lucide` at an exact version (the icon nodes); `bun install` in `app/` |
| `theme/` | Design tokens, fonts, motion |
| `Gallery.tsx`, `gallery/data.ts` | The component gallery, a second entry |
| `dev/daemon.ts` | A daemon to develop against (below) |
| `tests/` | Headless tests and the fixture entries they open |
| `docs/screenshots/` | `app-<screen>-<width>.png` (dark unless named light, Chinese unless named en), `phones-en.png` (two phone shots side by side) and the gallery |

## Run the app

Put NSH on the path first: `export PATH="$HOME/.nsh/bin:$PATH"`. Then, from the repository root, start a daemon to
talk to (or use the real one):

```sh
bun run app/dev/daemon.ts                 # prints the address and the token
bun run app/dev/daemon.ts --browser       # also a real browser and its live view (Camoufox and voxl)
bun run app/dev/daemon.ts --app app/.nsh/out/cutiepi   # also serves the web build at its own address
bun run app/dev/daemon.ts --lang en       # the scripted model, triggers and notes in English
```

and from `app/`:

```sh
nsh run . --target web                    # the app in a browser (also: linux, macos, ios, android, tui)
nsh run Gallery.tsx --target web          # the component gallery
nsh package . --target web                # a static site in .nsh/out/cutiepi/
```

The first run asks for the daemon's address and token. On the web the address starts as the page's own origin, as
the daemon will serve the app itself; type another one to reach a daemon elsewhere. A page from another origin must
be listed in the daemon's `CUTIEPI_ALLOWED_ORIGINS` (the dev daemon allows `http://localhost:8766`,
`http://127.0.0.1:8766` and `http://localhost:5173`; `--origin a,b` replaces them). The address and the token are
kept with NSH's `Storage`; the token is never shown or logged. "连接设置" changes or forgets them.

### The dev daemon

`dev/daemon.ts` starts the real daemon (`startDaemon`) in a temporary data directory on port 4718 (`--port`), with
the fake model of `test/support/fake-llm.ts` scripted so the app has something to show:

| Say | What happens |
|---|---|
| anything | a short Markdown reply after a moment |
| something with 任务 or the word task | the front session delegates; the background session writes a result and reports |
| something with 提问 or the word ask | the background session asks "要订带早餐的房间吗？" ("Should I book a room with breakfast?") and waits; your next message answers it (or answer it on the task's page) |
| something with 浏览器 or the word browser (with `--browser`) | the background session opens a local login page in the real browser, then asks "要现在登录 X 吗？", so the browser stays in its hands until you answer |
| (the microphone) | speech to text is set up with a scripted provider (`test/support/fake-asr.ts`, the Qwen style) that answers every recording with "明天下午三点开会，提醒我带电脑。"; the log names each recording's media type and size, nothing more |
| something with 长任务 | the background session works slowly: a few words, then five shell steps of about three seconds each (the first prints markup, which the task's page shows as plain text), then it reports. A message written to it on its page starts five more steps (steering it); one written once it has finished reopens it the same way |
| something with 拆分 | the background session splits the work: it starts two subtasks (the invoices and the contracts), each working slowly (four shell steps of about four seconds) before it reports, waits for both and reports the combined result, so a parent with subtasks, its strip, its subtask rows and a subtask's own page can be watched |
| something with 技能 | the background session writes a skill (travel-booking) into the skills folder with its file tools and reports, so 设置 > 技能 shows one cutiepi wrote |
| 整理上下文 (or `POST /session/new`) | the handoff writer answers with a title and two points with pointers, which the memory page shows and searches |

Use `--lang en` for English replies, the login page, triggers and notes in screenshots. The long-task, subtask, skill,
voice, and follow-up fixtures retain their scripted Chinese content.

获取模型 lists three models with what a real gateway says about them: `fake-chat` (low, medium, high, ultra),
`fake-chat-2` (none, low, high) and `fake-small` (no thinking levels), with their context windows and output limits.
Two connectors are added at start, each a local fake MCP server (`test/support/fake-mcp.ts`): Notes, connected, with two
read-only tools and one that deletes, and Mail, which signs in with OAuth (the fake server approves at once: 打开登录页面
ends on the daemon's loopback address, which completes the sign-in by itself, and that address can also be pasted).
Two skills are written into the skills folder before the daemon starts (pdf-tools with a script, and meeting-notes),
which the daemon puts down to the person. Two triggers and two notes are seeded at start; one trigger has a title and the other does not, so both ways of
naming a trigger show. Five follow-ups are seeded through the daemon's own store, with checks recorded the way the
runtime records them: one that changed three hours ago (its evidence holds markup and `javascript:` links, which the
app shows as text, and an https address it offers as a link), one simply watched, one that cannot be checked and
backs off to every 2 days, one that ended done and one ended by hand; the latest checks keep a record of their
steps. 现在检查 runs the real checker against the fake model, which lists the workspace and after a few seconds finds
the delivery (顺丰快递) arrived and anything else unchanged, so the turning icon and the live update show. With
`--due-soon` the delivery falls due 40 seconds after start and the runtime looks for due items every 5 seconds, so
a check the daemon starts by itself can be watched turning. With `--browser` it uses the Camoufox and voxl builds named by
`DEV_CAMOUFOX` and `DEV_VOXL`, which it needs (there are no defaults), on X display 97. With `--app` the daemon
serves the web build (`nsh package . --target web` writes `app/.nsh/out/cutiepi`), so the app is same-origin and its
first run asks only for the token. A real model and API
keys are not needed. It type checks with `cd app/dev && ../../node_modules/.bin/tsc --noEmit -p tsconfig.json`.

## Test

```sh
nsh test .                                          # 206 headless tests
nsh check --tsc ../node_modules/@typescript/typescript-linux-x64/lib/tsc .   # type check (TypeScript 7)
```

- `tests/store.test.tsx`: the data layer on a fake daemon and a manual clock: first page and scrolling back,
  reconnect with backoff and catch-up after a gap, a message pushed twice, streaming pieces replaced by the final
  message, a sent message settled by its echo, sending over HTTP while disconnected, task events, a refused token,
  the memory search's debounce, the refusal code of 整理上下文.
- `tests/names.test.tsx`: what triggers and triggered tasks are called, with and without a title.
- `tests/followups.test.tsx`: follow-ups on the fake daemon, which answers their routes (list, a check's record,
  check now with each refusal, end, delete) and pushes `followups_changed` (the harness's `followupControls` make the
  assistant add one, a check end, one go elsewhere, a check be refused): 在留意's two groups and the count, each state
  as an icon named for screen readers (in the list and the sidebar), times in words, the last thing seen as text, the
  ended ones folded; a follow-up's page (goal, check, end, interval, checks newest first); a changed check's sentence,
  observation and evidence as literal text with only the https address offered as a link (markup and `javascript:`
  links in several forms are neither rendered nor offered); a check's record in the task page's three levels with its
  output as text and its time and tokens, a record no longer kept (404) showing nothing; the back-off in words; 现在检查
  turning the item in the page, the list and the sidebar until the check is recorded, and each refusal code in the
  app's words; 结束跟进 and 删除 asking first, a no changing nothing, 删除 only once ended; the list kept live (one added,
  one deleted elsewhere, its open page saying so); a daemon without follow-ups (404: nothing new, triggers as before,
  a page opened anyway saying so) and one without check records (no steps, no back-off); the empty state; the
  sidebar's rows; an address naming a follow-up; the daemon's `checking` (a check it starts turning in the list, the sidebar and the page and stopping when it says, the short acknowledgement after 现在检查 when a check never starts, an older daemon's own turn until the check is recorded); English; a phone. `tests/format.test.tsx` checks the times in both
  languages.
- `tests/settings.test.tsx`: the account row, its menu (设置, Ctrl+, and 断开连接 asking first), the name, language
  and appearance kept across a restart, the connection section (the token never in a field or the tree, and its
  断开连接 asking the same question as the menu, a no keeping the connection), the sections (the active one selected,
  Escape closing the window, Ctrl+, opening it again), and the window on a phone. The app tests pin the system language to Chinese (`locale: "zh-CN"`); `tests/format.test.tsx`
  also checks the English dates and schedules.
- `tests/models.test.tsx`: 设置 > 模型's three purposes on the fake daemon, which keeps the background and checker
  models' own fields, shows them with `inherited`, and refuses `which: "checker"` when told it is older: the rows
  and what is shown followed; the list fetched on first opening, once, searchable, a choice saving at once with the
  efforts and limits the endpoint gave and an effort the model lacks dropped; 默认 and the fallback efforts, a model
  without levels disabling the picker, efforts the daemon kept offered without a fetch; a background model of its
  own, its effort or the conversation's, following again without asking when only its name is its own and asking
  first otherwise; the checker following background tasks; a name typed by hand; the endpoint area (the key never
  shown, 获取模型 and 测试连接 with what is typed, a refusal under its field; a model chosen from the list of an address
  and key not saved saved only with them, in one change; the kept list dropped when another client saves another
  address; 保存 sending only what was changed, a key typed alone not sending back an address another client changed;
  测试连接, 获取模型 and 测试搜索 on another origin without a key of its own refused by the daemon, said under the key field
  in the app's words); one 高级 per purpose, holding another endpoint
  for background tasks and checks above the limits (named with the model it runs on, shown open by itself when its
  own, back to the same one), the conversation's holding the limits only; daemons from before the checker,
  `inherited`, efforts and model lists; English; a phone.
- `tests/webSearch.test.tsx`: 使用接口自带的联网搜索 (the switch and its text, saving at once; 测试搜索 with unsaved
  values, its pending line while the form stays usable, each outcome with the unconfirmed answer as literal text,
  first line only, or empty; a refused value under its field; nothing saved), background tasks and checks following
  it with a switch of their own only on an endpoint of their own, a daemon without `webSearch`, English, a phone.
- `tests/daemonSettings.test.tsx`: the daemon's settings on the fake daemon, which answers `GET` and `PATCH /settings`
  the model test and the model list with the daemon's checks and pushes the `settings` event: the search model and
  the case with no models listed (the rest of 模型 is in `tests/models.test.tsx`), 渠道 (the bot's state, a refused token, binding a chat from the waiting list, unbinding, a new token sent once,
  removing it after a question), 通知 (quiet hours on, off, and a wrong time), a change made elsewhere shown at once on
  the event, the not-ready conversation and its jump to 设置 > 模型 (wide and on a phone), a daemon without settings
  (404), the repository link, and 模型, 渠道 and 通知 in English. Also what an action came to as a Toast that goes away, while a refusal by field stays under its field.
- `tests/subtasks.test.tsx`: subtasks on the fake daemon (`addParentTask`: a parent t5 with three subtasks; the
  harness's `subtaskControls` make one report, the parent stop one at the person's request, the parent finish): the
  parent's strip of chips with their state icons, folded and unfolded, the total tokens with the subtasks in the
  header, each `subtask_started` row with the subtask's tokens, a `subtask_question` as literal text, the headline
  waiting for the subtasks; a row and a chip opening the subtask's page, which names its parent, back and the parent's
  name returning to it; stopping a subtask asking first, and the parent's own stop naming its running subtasks; a
  subtask stopped at the person's request shown stopped, not failed, in the strip, its rows and its own result card; a
  result's first line only; `parent_not_running` replacing the composer with the way to the parent; the activity page
  (no rows for subtasks, the parent's marker, its row unfolded to them, 打开); the conversation (only the parent's line,
  with the count, and a subtask's question not waiting on the person); a phone (folded to one line); a daemon without
  subtasks; English.
- `tests/connectors.test.tsx`: 设置 > 连接器 on the fake daemon, which answers the connector routes with their checks
  and refusal codes, the sign-in in two halves and `/github`, and pushes `connectors`: each state as an icon and words
  with the tool count, the line that the conversation never gets a connector; a connector's tools (descriptions as
  literal text, the read-only, outward and checker marks, kept current after a switch), its switches saving at once,
  重新连接, deleting after asking; adding one (the presets first; a local program under its warning; a missing field said
  before sending; a refused name and command under their fields in the app's words; secret values sent once, recorded
  as `<typed>`, never in the tree; the daemon's check bringing its tools); a preset filling the form, a client secret
  refused without a client id; signing in (the box with its text and expiry, the authorization address never shown,
  `wrong_address`, `wrong_state` and `provider_refused` in the app's words, a pasted address completing it, signing
  out, cancelling); a local connector with no sign-in; GitHub logged out with how to log in as literal text; a daemon
  without connectors (no section); English; a phone.
- `tests/skills.test.tsx`: 设置 > 技能 on the fake daemon, which answers the skill routes with their refusal codes and
  pushes `skills`: what a skill is, the folder and how to add one; each skill's name, description as literal text, who
  wrote it (from `author`), size, scripts and latest change; what could not be loaded; the read view (SKILL.md, text
  files and earlier versions as literal text, no link, a binary named only); deleting after asking, a bundled one
  offering none, `outside` in the app's words; a skill written elsewhere appearing on the event; the empty state; a
  daemon without skills (no section) and one without the skills index (just "added"); English; a phone.
- `tests/thread.test.tsx`: where tasks go in the conversation (`data/thread.ts`), and that live events and a reload
  give the same order.
- `tests/task.test.tsx`: a task's page on the fake daemon, which also answers the task conversation routes and events
  (`tests/fixtures/fakeDaemon.ts`; the harness's `controls` make it write, finish a step, drop the connection or
  refuse): each way in (the status line, an activity row, the question card's chip) and back; a task's state as an
  icon, not a word; every kind of entry; steps in three levels (the folded line with nothing of any command, "Running" turning to "Ran" live when the last step ends, a failed last step too, one and many in both languages; the list of tool names; a row's code blocks); tool
  output as plain text (markup in it shown as written, nothing opened); the text being written and live entries;
  older pages; answering, steering and reopening, each refusal code in the app's words (an unknown one with the
  daemon's reason, the text kept); catching up after a reconnect with nothing twice; unfollowing on leaving; 停止
  asking first; the main card's 回复 still going through the assistant; a daemon without task pages; an address
  naming a task; English; a phone. Also: an opened step's code blocks (the per-tool heading, Copy giving the exact
  text, a cut output said so, a running step's command before its output), the status line's right chevron (and the
  old daemon's down one), the composer moving out of a toast's way on the task page and in the conversation, and the
  header counting running tasks once nothing waits. `tests/taskThread.test.tsx`: `data/taskThread.ts` and `data/route.ts` alone.
- `tests/voice.test.tsx`: the microphone with a fake recorder (`fakeRecorder` in `tests/fixtures/fakeDaemon.ts`, which
  also answers the voice routes): start, stop and cancel, the text put in the field after what is typed and never
  sent, a microphone denied, missing or without a usable format, each refusal code, nothing heard, stopping by
  itself before the time and the size limits, the button opening 设置 > 语音 when voice is not set up, no button on an
  old daemon or without a microphone, the task page, English, a phone; 设置 > 语音 (loading, the key never shown, a
  refused language under its field, a save with only what changed, 测试 with what is typed, another address
  without its own key and an unreachable address, the other service, an old daemon, English). `tests/recorder.test.tsx`: the format chosen, WAV, and how
  dictated text joins what is typed.
- `tests/app.test.tsx`: each screen on an in-memory daemon (`tests/fixtures/fakeDaemon.ts`): the conversation, task
  lines and the question card and their order, the composer without a model control, the browser block and its
  full-window dialog (Escape closes it), the activity page's actions (立即运行's result as a toast), memory (the raw
  messages card and its close button, clearing the search, nothing found as an empty state), the 更多 menu and a
  refused 整理上下文, the phone drawer. `tests/firstrun.test.tsx`: the real entry's first run with the network stubbed.
- `tests/icons.test.tsx`: every icon name resolves to a lucide node the canvas can draw, and only `globe` and `web`
  share one.
- The other files test the kit's components.

## Screens

- **对话**: the history with day separators (今天, 昨天, then dates); older messages load when you scroll to the
  top. Assistant text is streaming Markdown; errors are quiet rows of their own. A message shows at once and is
  settled by the daemon's echo. Return sends, Shift+Return breaks the line. Each task that started within the shown
  history is a status line, right after the assistant's reply that handed it off: the task's name, with its state as an
  icon (a turning loader while it works, a clock while it waits for you, a check, a cross), not as words, and a
  chevron pointing right. Pressed, it opens the task's page (below); on a daemon without task pages it opens in place to the brief, the questions and
  answers, and the result. A task waiting for an answer adds a question card
  right after the message that relayed the question; until such a message arrives, both stay at the end
  (`data/thread.ts`). The card: "回复" focuses the
  composer and still answers through the assistant, "其他做法" offers "停止任务", and the task's chip opens its page.
  Only the assistant speaks in this conversation. A parent task (one that started subtasks) has one status line like
  any task, with a small count ("整理发票和合同 · 2 个子任务"); subtasks get no line, card or question here: their
  questions and results go to their parent, never to the person, and the header neither waits on nor counts them. While a task or the user holds the browser, the browser block shows at the
  end: who holds it, a full-window button, and "接管" / "完成，交还".
- **Names**: a trigger is shown by its `title`, or by the start of its brief when it has none; a task a trigger
  started is shown by that trigger's title while the trigger exists (`data/names.ts`). This holds in the sidebar's
  在留意, on the activity page and in the conversation.
- **活动**: 正在做 (running tasks, with 停止), 在留意 (see below), 已完成 (newest first, 20 at a time). Subtasks get no rows
  of their own: a parent's row carries a small marker (the Split icon, the count and each subtask's state icon), and
  pressing it unfolds the row to its subtasks indented (state icon, label, tokens or 在等回答, a chevron), each opening
  its page, with 打开 for the parent's own page. Each heading has its count
  in a pill. A task's state is its row's icon (a turning ring at work, a clock while it waits for you) and the amount
  how long, not a word. A task's row opens the task's page (on a daemon without task pages, its detail, with 停止); a
  trigger's row opens to its detail.
- **在留意** holds two kinds of things, under two plain headings, so the difference shows without a word of jargon:
  **按时做的事** (triggers: work run on a schedule, which reports every time; their schedule in words, 立即运行, and
  删除 after a confirmation; what 立即运行 came to shows as a toast) and **盯着的事** (follow-ups: a state watched,
  which is heard of only when it changes). A follow-up's row (a shadcn-nsh Item on a card) has its state as an icon
  named for screen readers (an eye while watched, a ringing bell for a change in the last day, an alert when it cannot
  be checked, a turning loader while a check asked for here runs, a check or a stop sign once ended), its title, when
  it was looked at and when it will be ("2 小时前看过，明天 08:00 再看"; for one that backs off "查不到，改为每 2 天看一次"),
  and the last thing seen in one line, as text. Ended ones are folded at the end of the group ("已结束的 2 件"), since
  已完成 holds tasks. With no follow-up, one line says how to get one: there is no way to add or edit one in the app,
  the person asks cutiepi. The count in the heading is the triggers and the active follow-ups. The sidebar's 在留意
  lists the triggers (a clock) and then the follow-ups being watched (their state icon); a follow-up's row opens its
  page, a trigger's the activity page. A daemon without follow-ups (404) shows 在留意 as before: triggers only, no
  headings, no icons.
- **跟进页** (a follow-up's own page, like a task's: in place of the main window's content, with 返回): its title and
  state icon; 现在检查 (a toast says it started, or why not by the daemon's `code` in the app's words). An item
  turns while the daemon's `checking` says a check runs, whoever started it, in the list, the sidebar and its page;
  after 现在检查 the app's own turn lasts only until the daemon's next `followups_changed`, or 5 seconds. With a daemon
  from before `checking`, the app's own turn lasts until the check is recorded, or six minutes at most and 结束跟进 (asking first) for an active item, 删除 (asking first) only for an ended one, so a
  watched item is ended before it is deleted; 这件事 (what is watched, how it is checked, when it ends, how often, how
  it ended), 最近看到的 (the last observation and when), and 最近几次检查 newest first: when and why it ran, the verdict
  as an icon named for screen readers, the observation, for a change or an end the sentence and the evidence. A check
  whose record the daemon keeps shows what the check session did as a task's steps (the same three levels, with
  TaskPage's own `Steps`), and how long it took, what it spent, how it ended when it did not finish and what it was
  checked with, in a muted line. Observations, notes, evidence and step output came from web pages: literal text,
  never markup; only an http or https address in the evidence is a link, a button under its line, opened when pressed
  and never fetched by the app. On the web the address names it (`#followup=f1`).
- **任务页** (a task's own page, in place of the main window's content; the sidebar stays, and on a phone it fills the
  screen under the bar): a header with 返回 (back to the page it was opened from), the task's name, its state as an icon
  (named for screen readers), a reopened mark with the count, and 停止 while it runs (asking first). Then its
  conversation (`GET /tasks/:id/messages`, newest page first, older ones when you scroll to the top, kept live with
  `follow_task`, caught up with `after` after a reconnect, unfollowed when the page goes): the brief, what its session
  wrote (Markdown, streaming as it writes), its steps (Beautiful UI's ToolChips, in three levels: a run of consecutive steps
  is one folded line, "正在运行 N 条命令" with a turning icon while one of them is in progress and "运行了 N 条命令"
  (with how many failed) once all have ended, folded by default; opened, it lists the steps, each only its state or
  kind icon, the tool's name and a chevron, with nothing of what it was called with; a step opened shows what it was called with (命令 for a shell, 路径 for a file tool, 网址 for an address, else
  输入) and what came back (输出) in two shadcn-nsh CodeBlocks with Copy, the output as plain text that wraps (it is the
  daemon's excerpt of at most 2,000 characters, so the block is not given a height of its own) with a line under it
  when the daemon cut it, and a failed step's output in the danger tone; while the task works, a LoadingState under
  the conversation names the tool it runs and for how long, or a moving grid while it thinks), the person's own words on the right, questions and who answered (cutiepi for you, or you),
  quiet lines for notices and reopenings, and the result in a card. At the bottom a composer talks to the task
  (回复任务; for a finished task, saying that writing reopens it): what a message did (answered, passed on, reopened)
  or why it was refused, by the daemon's `code` in the app's words, is a Toast, and a refused message goes back into
  the composer. While a toast shows, the composer moves up out of its way (shadcn-nsh's Toaster sits at the bottom and
  has no option to sit elsewhere; the conversation's composer does the same). While the task waits on a question, its card sits above the composer and the composer has the focus.
  **A parent's page** (a background task that started subtasks): a strip under the header lists them as chips (each its
  state icon and label, opening the subtask's page; a stop control on hover or focus, always shown on a phone, that
  asks first), with 收起; on a phone it starts folded as one line (Split icon, "2 个子任务" and the state icons). The
  header adds the total tokens with the subtasks in a muted line ("共 48,200 tokens（含子任务）", not on a phone), and 停止
  says it stops the running subtasks too. In the conversation `subtask_started` is a row like a step's (state icon,
  "开了子任务：label", the subtask's tokens when the list has them, a chevron) that opens the subtask's page;
  `subtask_question` is a row with the question as literal text, in the waiting colour while the subtask waits;
  `subtask_result` is a row with done, failed or stopped and the result's first line; `subtask_stopped` a quiet line
  with the reason. A subtask its parent stopped at the person's request shows a stopped icon (CircleSlash2), not a
  failure, everywhere. While the parent runs no tool and its subtasks work, the headline says "等 N 个子任务的结果".
  **A subtask's page** is the task page with the header "parent label › subtask label" (the parent's label opens the
  parent; 返回 returns to the parent, in the history's place) and its own tokens. When the daemon refuses a message with
  `parent_not_running`, the composer gives way to an Alert saying the parent has finished and to write to it, with
  打开父任务. A daemon without subtasks shows none of this.
  On the web the address names the open task (`#task=t3`), so a reload comes back to it and the browser's back
  leaves it. A daemon without task pages: nothing opens one, and a page opened anyway says the daemon is too old.
- **记忆**: a search over earlier conversations (debounced; it takes seconds and says so; a clear button empties it),
  长期笔记, 以前的摘要, each an empty state while there is nothing. A result or a summary opens the raw messages
  behind it in a card with a close button.
- **Composer**: the field, the microphone and the send button on one row. The daemon has no attachments or model
  choice, so the app shows none of them.
- **Microphone** (in the conversation and on a task's page; speech to text only): pressed, it records, the button
  shows a level meter and a row above the composer says 正在录音 with the time and has 取消; pressed again, it stops,
  the row says 正在转成文字, and the text goes into the field after what is typed, with the focus in the field. Nothing
  is sent: the person reads it and sends it. It stops by itself a second before the daemon's `voice.maxSeconds` and
  near `voice.maxBytes`, and says so. It records Opus in WebM (or Ogg) where the browser's recorder makes it, else
  16 kHz mono WAV built from PCM, never mp4, and only formats `voice.accepts` lists. A denied microphone, no
  microphone, a browser that records no usable format and each refusal `code` of the daemon have the app's words
  (an unknown code keeps the daemon's reason). The recording is held in memory only, never stored or logged. While
  speech to text is not set up on the daemon, the button (设置语音输入) opens 设置 > 语音, so the person finds where
  to set it up; on a daemon without speech to text, or a platform where the app cannot reach a microphone (every
  target but the web), there is no button. A browser gives a page the microphone only in a secure context: the app
  has to be opened over https or on localhost (`http://localhost` or `http://127.0.0.1`). Opened over plain http from
  another machine (a LAN address), it has no microphone to use, so the button (为什么不能语音输入) stays and, pressed,
  says in a Toast that https or localhost is needed; nothing is recorded.
- **Header**: "cutiepi", a status (the first that applies: 已断开，正在重连 / 还没有模型 / 你在操作浏览器 / N 件事在等你 /
  N 个任务在进行 / 正在用浏览器 / 正在回复 / 空闲) and 更多 (整理上下文 after a confirmation, 设置). When the daemon refuses
  整理上下文, the app says why in its own words, by the refusal's `code`.
- On a narrow window (below 1024pt) there is no window chrome; the menu button opens the sidebar as a drawer.
- **Account row** (sidebar footer): an avatar with the name's first character, the name (set in 设置, 我 / Me by
  default) and the daemon's host, or 未连接. It opens a menu above it: the address, 设置 (Ctrl+, or ⌘, where there
  is a keyboard; the shortcut works) and 断开连接, which asks once, then forgets the address and token and goes back
  to the connect screen. Collapsed, the row is the avatar alone.
- **设置** (a window; full screen with a list of sections first on a phone): 通用 (name, language 跟随系统 / 中文 /
  English, appearance 跟随系统 / 浅色 / 深色; all kept on this device and applied at once), 连接 (state, address,
  token typed masked and never shown, an empty field keeping the saved one; API version, daemon version, browser,
  断开连接), and the daemon's own settings below. Escape closes it. What a save or a test came to (已保存, the time a
  test took, why it failed) shows as a toast in the window's corner for a few seconds; a value refused by its field
  stays under that field, which turns red.
  - **语音**: speech to text: 服务方式 (Qwen, or an OpenAI-compatible transcription server), 地址 (for Qwen with a hint
    that it holds the workspace id and the region, and that keys differ per region), API 密钥 (write-only, as for the
    models), 模型名 (qwen3-asr-flash for Qwen unless set) and 语言 (a code, or empty for the model to tell), 测试 (the
    daemon sends a short tone with what is typed; nothing is saved; another address without a key of its own is
    refused, said under the key field) and 保存, and a muted line saying that recordings
    go to this address. A refused value is shown under its own field; a daemon without speech to text gets one plain
    line.
  - **模型**, around the three things models are used for: **前台对话** (the conversation, `models.main`), **后台任务**
    (background tasks, `models.background`) and **跟进检查** (follow-up checks, `models.checker`, a row only when the
    daemon has it). Each purpose is one row: its name and one line on what runs on it, and two outline pickers
    (shadcn-nsh Select in its outline variant, rounded, with the Cpu and Gauge icons), the model and the thinking
    effort; they sit beside the text in a window and wrap under it on a phone. Choosing in a picker saves at once (a
    toast; a refusal by the row). The model picker fetches the endpoint's list the first time it opens (once per
    endpoint), searchable, with 手动填写… for a name it does not list (an inline field under the row); background
    tasks and follow-up checks also offer 跟前台对话一样 / 跟后台任务一样. A value a purpose follows is shown muted with the
    followed value ("fake-chat · 跟前台对话一样"), as the daemon's `inherited` says. Choosing a model sends its name,
    what the endpoint said of its efforts and limits, and `effort: null` when the new model lacks the effort. The
    effort picker is 默认 (main) or the follow entry (the others), then the model's own levels in the endpoint's order
    and under its names, or the daemon's `models.fallbackEfforts` for a model nothing is known about; it is disabled
    and says 没有思考强度 for a model without levels. Following again sets the whole slot to `null` (the API needs a
    model name on a slot object, so the name alone cannot be cleared); it asks first unless `inherited` shows that
    nothing but the name is its own. A change to a slot that follows as a whole also names the model it runs on, as
    the daemon requires. Each purpose has one 高级 disclosure. For background tasks and
    follow-up checks it holds 用另一个接口 first (the purpose's own address and key, its own 测试连接, its own web search
    switch with 测试搜索, and 改回同一个接口), then the context window and output limit; it opens by itself while
    `inherited` says the endpoint or key is the purpose's own. The conversation's 高级 holds the two limits only. The
    limits are saved with 保存 (a number that is not one is refused before sending), with 改回跟…一样 for the others.
    Below, **接口**: the main address and the API key (typed masked, never shown or kept; an empty field keeps it),
    saved with 保存, which sends only what the person changed (an address not typed in follows the saved one, also
    while a key is typed); 获取模型 with what is typed (the pickers then use that list; for an address or key typed and not
    saved, only the conversation's picker offers it, and a model chosen there waits, with a line under the row saying
    so, to be saved with the address and key by 保存, its effort too; typing again drops it); a list kept for an
    endpoint goes when its saved address or key changes, here or in another client; 测试连接 with what is typed (the time
    it took, or why it failed, as a toast; a refused value under its field, and an address on another origin than the
    saved one without a key of its own, which the daemon refuses as the saved key goes only to the saved address, said
    under the key field in the app's words, as for 获取模型, 测试搜索 and 语音's 测试; a line under the buttons, here, under
    用另一个接口 and in 语音, says the tests take what is typed and save nothing); and 使用接口自带的联网搜索, a shadcn-nsh
    Switch that saves at once, with what it means (the queries go to the endpoint's provider, each search adds
    tokens, often thousands) and the fallback in one line (the search API when the endpoint's search is not
    available and one is configured). Background tasks and follow-up checks follow it; only a purpose with its own
    endpoint shows its own switch, with 改回跟…一样 while it has a choice of its own. 测试搜索 asks the endpoint's own
    search one question with what is typed, saving nothing: the button waits (it can take half a minute) with a line
    saying so while the rest stays usable, then says 搜索了 (the searches, tokens and seconds), 接口没有搜索,
    没法确认它搜索了 with the answer's first line as literal text (or that it was empty), or why it failed. 历史搜索:
    zg's local models only, or the current one alone when the daemon lists none. Older daemons: without `checker`
    two rows; without `inherited` a slot of its own is shown as its own and following always asks; without efforts
    no effort picker and no 获取模型; a list route answering 404 loses 获取模型 and keeps typing; without `webSearch`
    no switch.
  - **连接器** (only where the daemon has connectors; named so beside the existing 连接, the daemon connection): what a
    connector is, and one muted line that the assistant you talk to never uses one (it hands the work to a background
    task). The list: each connector's title, its state as an icon and words (已关闭, 正在连接, 已连接, 需要登录, 出错了 with
    the reason) and its tool count. A connector opens to its state and address (or program and arguments; header and
    variable names with their values masked), 启用, 后台任务 and 跟进检查 (with the text docs/api.md proposes), the muted
    line, 每个动作都先问 (`outward: "all"`), its sign-in where it needs or holds one, 删除连接器 (asking first), 重新连接 and its
    tools: the name, the server's description as literal text, and marks for 只读, 要你同意 and 跟进检查可用. 登录 starts a
    sign-in; 打开登录页面 opens the authorization address in the browser only when pressed (it is never shown); the box
    says what docs/api.md proposes (if the page will not load, copy its address and paste it here) and when the sign-in
    ends; each refusal code is said in the app's words under the box. 退出登录 signs out. 添加连接器 opens a dialog (a
    shadcn-nsh Dialog): the presets first (recommended, can send), then a form, a remote server (address, headers with
    masked values, OAuth client id, secret and scope) or a local program (command, arguments one per line, variables
    with masked values, under the warning docs/api.md proposes); a refusal is said under the field it names. Secret
    values are typed, sent once and never shown, filled in or kept. Below, a GitHub card: gh installed or not, its
    version, the accounts and hosts, and `howToLogIn` as literal text while nobody is logged in. Kept current by the
    `connectors` event.
  - **技能** (only where the daemon has skills): what a skill is (docs/api.md's proposal, for the assistant that writes
    its own skills), how to add one (ask cutiepi in the conversation) and the folder. The list: name, description as
    text, who wrote it (cutiepi 自带, 你让加的, cutiepi 自己写的, from the daemon's `author`; just 已添加 from a daemon without
    it), size, 带脚本, the latest change and by whom, and what the daemon could not load. A skill opens to SKILL.md, its
    text files and the earlier texts of its SKILL.md, each as literal text in a CodeBlock (never markup, links never
    followed), a binary file named only; 删除技能 for an added one, asking first, with each refusal code in the app's
    words. View and delete only: the assistant writes and changes skills. Kept current by the `skills` event.
  - **渠道**: the Telegram bot's state (没有开启, 正在启动, 在运行 with the bot's name, or the error), its token (as the
    key above; 移除令牌 asks first) and the chat it serves. Until one is bound, the chats that wrote to the bot are
    listed with 绑定; once bound, the chat (with the name it had in that list) and 解除绑定.
  - **通知**: quiet hours, a switch and two times, in the daemon computer's time.
  - **关于**: versions, the source code (opens https://github.com/TooonyChen/cutiepi) and licenses. The daemon's
    version shows 不知道 until `/status` reports one.
  - The daemon's sections follow the `settings` event, so a change made in another client or by the bot shows at once;
    what is being typed is kept. A daemon too old to have settings (404) gets one plain line instead.
- **Not ready**: while the daemon says no model is configured (`models.ready` false), the conversation ends with a
  card that says so and opens 设置 > 模型 directly (also on a phone), and the header says 还没有模型. The daemon's
  one answer meanwhile ("No model is configured yet...") is shown in the app's language.
- **Language**: Chinese and English, following the system unless chosen. Dates, durations and schedules follow it;
  what cutiepi says does not change.

# The component kit

## Theme

Colour tokens are classes: `bg-surface`, `text-ink-2`, `border-line`, `bg-green-tint`, `text-accent-ink`, and so on,
switching with the appearance by themselves. Radii: `rounded-chip` (6), `rounded-control` (8), `rounded-card` (10),
`rounded-window` (14). Box shadows cannot read tokens, so each elevation is a class pair in `theme/tokens.ts`
(`shadow.card` is `"shadow-card dark:shadow-card-dark"`; also `hairline`, `btn`, `raised`, `overlay`, `insetField`).
The shadcn tokens NSH's own components read (`background`, `foreground`, `primary`, `border`, ...) are mapped onto
Beautiful UI's (`page`, `ink`, `accent`, `line`, ...). Inter is `font-sans`, JetBrains Mono `font-mono`.

## Components

Callbacks are optional unless noted. "Own" state means the component keeps UI state (open, draft text, selection)
inside unless a controlled prop is given.

### Foundation

**Button** `label?`, `variant?` (`primary` `secondary` `ghost` `accent` `success` `quiet`, default `secondary`),
`size?` (`xs` `sm` `md`, default `md`), `disabled?`, `expanded?`, `leading?`, `trailing?` (elements),
`accessibilityLabel?`, `testID?`, `class?`, `onPress?`. `buttonClass(variant, size)` gives the classes alone.

**Icon** `glyph` (a name from `icons.ts`, or a lucide icon node), `size?` (16), `rotate?` (degrees, animated),
`class?` (colour with `text-*`). Every icon is stroked at `ICON_STROKE` (1.75 on lucide's 24 grid), in
`currentColor`, with shadcn-nsh's `drawIcon`; the sparkle is filled. In a terminal an icon is a character.

**Shimmer** `children` (string), `class?` (text classes), `duration?` (ms, 1800), `boxClass?` (default `self-start`;
use `self-center` in rows).

**StreamText** `text`, `charsPerTick?` (2), `tickMs?` (9), `blurTail?` (6), `caret?` (true), `caretHeight?` (15),
`tone?` (`ink` `ink-2` `ink-3` `accent-ink`), `class?`, `onProgress?()`, `onDone?()`.

**EntityChip** `name`, `color?`, `monogram?`, `onPress?` (makes it a button), `accessibilityLabel?`, `testID?`. **ValuePill** `children` (string), `tone?` (`neutral` `green` `orange`
`red` `accent`). Both sit inline when placed inside a `<Text>`.

### Conversation

**PromptBar** `variant?` (`rounded` `pill`), `tall?`, `hideAttach?`, `hideDictation?`, `focusKey?` (a change focuses the field; with `hideAttach` and no `models`, the bar is bare: the field, the microphone unless `hideDictation`, and the send button on one row), `labels?` (`placeholder`, `listening`, `sourcesHint`,
`commandsHint`, `noMatches`, `connect`, `connected`, `dictate`, `stopDictating`), `value?` + `onChange?(text)` (own), `onSend?(text)`,
`attachments?` + `onRemoveAttachment?(i)`, `onAttach?()`, `sources?: PromptSource[]` (`@` menu: `key name desc glyph?
icon? attach? connect? connected?`), `commands?: PromptCommand[]` (`/` menu), `onConnect?(key)`, `models?:
PromptModel[]` (`key name tag celebrate?`) + `model?` + `onModelChange?(key)`, `listening?` + `onDictationToggle?()`.
Return sends, or picks the first menu row while a menu is open.

**ChatComposer** `tabs`, `activeTab?` + `onTabChange?` (own), `messages: ChatEntry[]` (`{ role: "user", text }` or
`{ role: "agent", label, sub, time, body, resolving? }`), `placeholder`, `onSend?(text)` (trimmed), `onAction?("new" |
"history" | "more")`, `height?` (288). The field is multi-line: Return sends, Shift+Return breaks the line.

**StreamingText** `markdown`, `streaming`, `sources?: StreamingSource[]` (`name domain image? monogram? color?`),
`followUps?`, `labels?` (`sources`, `followUps`), `fill?`, `onAction?("copy" | "retry" | "up" | "down")`,
`onSourcePress?(source, i)`, `onFollowUp?(text, i)`. Write citations as `[[n]]` (n counts sources from 1).

**ThinkingState** `variant?` (`steps` `reasoning` `search` `coding`), `working`, `activeLabel`, `doneLabel`, `rows:
TraceRow[]` (`primary secondary? mono? add? del? href?`), `visibleRows?`, `query?`, `moreLabel?`, `expanded?` +
`onExpandedChange?` (default: open while working), `defaultExpanded?`, `onRowPress?(row, i)`, `icon?`, `chevron?`
(`toggle`, or `go`: the header goes somewhere, its chevron points right and does not turn). With an icon
and `working={false}` it is the shell's one-line status under a reply.

**LoadingState** `label`, `variant?` (`drive` `dots` `orbit`), `elapsed?` (seconds; counts from mount when left out).
`LoaderGrid` and `formatElapsed` are exported too.

**Conversation** (the one thread) `Conversation` `composer?`, `narrow?`, `onReachTop?()` (load older turns; the
reader's place is kept when they arrive), `bottomInset?`, children; it stays at the bottom while the reader is there.
`UserMessage` `text`, `pending?`; `AssistantMessage` children (16pt apart); `AssistantText` `children`, `lead?`;
`AssistantMarkdown` `markdown`, `streaming?`; `NoticeRow` `text`; `DateSeparator` `label`; `Turn` children.

### Work in progress

**TaskRows** `rows: TaskRow[]` (`key label amount status step? details[] detailText? actions? pillLabel?`, status
`pending` `running` `failed` `done` `scheduled` (a clock)), `variant?` (`capsules` `list`), `labels?` (`completed`,
`failed`), `defaultOpen?` (keys), `onSelect?(key)` (row pressed), `onToggleRow?(key, open)`, `onRetry?(key)`,
`noRetry?`, `onAction?(rowKey, actionKey)` (the buttons of an open row), `class?`. Each header has `testID` `task-<key>`.

**ActivityList** `sections: { key, label, rows: TaskRow[] }[]` (empty sections are left out), `onSelect?`, `onRetry?`.

**ApprovalCard** `questions: { q, type: "radio" | "check", options }[]`, `labels?` (`skip continue send
customPlaceholder sentMessage startOver reopen`), `onSubmit?(answers)` (each `{ selected: number[], custom }`),
`onAnswerChange?(i, answer)`, `onDismiss?()`, `resettable?` (true).

**ToolChips** `steps: ToolStep[]` (`kind` `think` `write` `run` `read`, `label chip mono? detailMono? detail[]`, `key?` (keeps
the row when labels repeat), `status?` (`running` a turning loader, `failed`, `stopped`: shown in place of the kind's icon); an empty `chip` leaves
the row its icon, its label and a chevron at the end; with a `key` the row's test id is `step-row-<key>`),
`diffs?: { file, add, del }[]`, `diffLines?: Record<file, { text, tone: "add" | "del" | "ctx" }[]>`, `labels` (`header`,
`more`), `defaultOpen?`, `wide?` (as wide as the conversation's column), `working?` (a turning loader beside the
header), `renderDetail?(step)` (what an open row shows
instead of its detail lines, made only while open), `onOpenChange?`, `onToggleRow?(label, open)`, `onDiffPress?(file)`,
`onMorePress?()`.

**RecommendationCard** `options: RecommendationOption[]` (`key`, `body` parts: string, `{ entity }`, `{ value, tone? }`
or `{ strong }`, `short`, `signal` 0 to 3, `tone` `green` `orange` `neutral`, `label`, `cta`, `ctaVariant?`), `labels`
(`title` required; `alternatives otherOptions accepted`), `onAccept?(key)`, `onSelect?(key)`, `keepAction?` (the
primary action keeps its label instead of turning into "accepted").

**ContextCards** `chunks: { title, meta, body, source, badge, badgeClass }[]`, `header`, `count`,
`onSourcePress?(chunk, i)`, `wide?`. Used for memory, notes and summaries.

**AgentScreen** children (the picture slot: a live view from the host), `controlLabel` (who holds it), `action`
(the pill: take over or hand back), `actionAccent?`, `onAction?()`, `expanded?`, `expandLabel`, `onExpand?()`,
`caption?`, `aspect?` (16 / 9), `fill?` (the full-window view).

### Navigation and layout

**SidebarNav** `workspace: { name, monogram, glyph? }`, `workspaceMenu?: { key label glyph separator? }[]` +
`onWorkspaceAction?(key)`, `navItems: { key label glyph count? }[]`, `activeNav?`, `onNavigate?(key)`, `groupRows: { id,
label }[]` (a labelled, searchable group), `activeRow?`, `onPick?(id)`, `onFooterPress?()`, `footerIcon?`, `labels?`
(`group searchPlaceholder groupEmpty footer`), `collapsed?` + `onCollapsedChange?` (own), `fill?` (else 600pt high).

**SearchList** `items`, `labels` (`placeholder ariaLabel emptyTitle emptyHint`), `query?` + `onQueryChange?` (own),
`onSelect?(item)`, `initialCount?` (5).

**AppShell** `sidebar?`, `title`, `status?`, `actions?: { key, glyph, label, active?, render? }[]` + `onAction?(key)`
(`render` wraps the button's look in a menu's trigger), children (the main window), `compact?` (default: window
narrower than 1024pt: no window chrome, the sidebar becomes a drawer opened by a menu button), `drawerOpen?` +
`onDrawerOpenChange?`, `menuLabel?`, `class?`.

**RecordsTable** `rows: { id name tags last strength website? }[]` (strength `strong` `weak` `veryweak` `none`),
`tagColors?` (base CSS colour per tag), `labels?`, `selected?` + `onSelectionChange?` (own), `onRowPress?(id)`,
`onLinkPress?(url)`, `onAddCalculation?`, `onAddProperty?`, `views?: { key label count iconClass? }[]` + `activeView?`
+ `onViewChange?`, `onSortFilter?`, `onNewView?`, `fill?`.

**GlideMenu** `createGlide()` returns `{ row(key), moveTo(key), leave(), Highlight }`: the gliding hover layer used
by the menus above.

**SidebarNav** also takes `renderFooter?(collapsed)`, drawn in place of the footer button (the app's account row);
unlike the button it stays when the sidebar is collapsed.

### shadcn-nsh

`components/ui/` holds the shadcn-nsh components the app uses where Beautiful UI has nothing for the job:
`alert`, `alert-dialog`, `avatar`, `card`, `code-block`, `dialog`, `empty`, `field`, `input`, `input-group`, `item`, `menu`, `pressable`, `select`,
`separator`, `spinner`, `switch`, `tabs`, `toast`, and `button`, which `dialog`, `alert-dialog` and `toast` are built
on (the screens use Beautiful UI's `Button`). They read their colors from `theme/theme.json` like the rest of the kit,
and their geometry from `themes/cutiepi.ts` (see `PORTING.md`).

## Gallery

`Gallery.tsx` (`nsh run Gallery.tsx`) shows every Beautiful UI component with sample content (sections 1 to 17) and
the app shell with the browser inline (18). Under each section, `event:` shows the last callback. (The sections that
showed our own account row, settings row and settings window went with those components.)
