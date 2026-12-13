# Porting notes

What changed from Beautiful UI (React DOM, Tailwind CSS 4) in this NSH 0.9.0 port. "Missing" means NSH has no
equivalent; "choice" means a deliberate change. Everything was checked on the web target (Chromium) and in headless
tests only; the last column names what a native target may render differently. Nothing here was run on macOS, iOS,
Android, Windows or Linux GTK.

| Component | What changed from the original | Why | Not checked on native targets |
|---|---|---|---|
| foundation | Tokens moved to `theme/theme.json` (cssVars, light and dark). Shadows are Tailwind theme entries in pairs (`shadow-card` / `shadow-card-dark`) with shadow-plugin's layers written out. Body stripes are a `repeating-linear-gradient` in the gallery only. `font-feature-settings` (`cv11`, `ss01`) dropped. shadcn tokens mapped onto Beautiful UI's (`primary` is the blue accent, `accent` is Beautiful UI's accent, not shadcn's hover grey). | Missing: box shadows cannot read `var()` tokens. Feature settings made ShaderEffect text render smaller on the web, and the live site does not show those alternates. `accent` keeps the original's name. | Multi-layer shadows and oklch colours on Android; Inter and JetBrains Mono shipped as WOFF2 (loaded on every platform per the docs). |
| button | `nsh/base` Button with the same classes. `inline-flex` sizing is the caller's (a column stretches it; use `self-start`). | Missing: no inline layout for views. | `brightness-95` hover filter on success. |
| shimmer | The moving gradient clipped to text (`background-clip: text`) is a `ShaderEffect` recolouring the rendered text with the same band and timing. Falls back to plain `ink-3` text without shaders or with reduced motion. | Missing: no text clipping of backgrounds. | Shaders need a GPU (wgpu); the terminal shows plain text. |
| stream-text | The leading edge fades (alpha ramp per character) but is not blurred. Colour is a token prop (`tone`) instead of inherited. | Missing: no filter on text spans; `color-mix()` with `currentColor` is refused for `color`. | |
| streaming-text | Renders streaming Markdown with `TextView` (`options.streaming`, `streamingCaret`) instead of word spans resolving out of blur. Citations are `[[n]]` via a Markdown extension. Source avatars are monograms (or an image prop) instead of inline SVG data URIs. Actions and follow-ups are `disabled` while streaming (the original only hides them). | Choice (TextView is NSH's streaming Markdown); missing: word blur. Disabled because a parent's `pointerEvents: none` did not stop presses in headless tests. | TextView's own typography on native text engines. |
| thinking-state | Driven by props (`working`, `visibleRows`, `expanded`) instead of an internal timeline. Expand uses `Collapsible reveal` (a spring) instead of a grid-rows transition. Search rows underline on hover instead of the animated underline. The min-height reservation is dropped. | Choice: presentational; missing: no CSS grid-rows animation or pseudo-elements. | Spring timing differs slightly from the 400ms bezier. |
| loading-state | Pixel grid as views with native keyframe motions. The "Surfer" video variant is not ported. Elapsed can be a prop. | Choice: the meme video is demo content. | |
| prompt-bar | `@` and `/` menus, model picker (a `Popover`), dictation meter and attachments are ported; arrow-key navigation of the menus is not (Return picks the hovered or first row). The glimm WebGL rainbow sweep is an NSH `Shader` with an animated progress, not glimm's exact look. Brand logos (Figma, Slack, Gmail) are not shipped; sources take a glyph or an `icon` element. Wide mode is decided from a measured text width, as the original. | Missing: `Input` reports no arrow keys; glimm is a DOM/WebGL library. Choice: no third-party trademarks. | The sweep was not seen in a screenshot (it lasts 650ms); popover placement as a sheet on phones. |
| chat-composer | Messages, tabs and replies are props; the scripted reply sequence lives in the gallery. The one-line input became a multi-line `Input` (Return sends, Shift+Return breaks the line). Section blur while resolving dropped (dim and scale kept). | Choice (brief); missing: no blur on views' content transitions. | Multi-line input height growth (`onContentSizeChange`). |
| task-rows | Status is a prop per row (`pending` `running` `failed` `done`) instead of a timeline. Spinner ring is a Canvas arc spun with `animate-spin`. Retry in the failed pill is pressable (`onRetry`). `onSelect` added. | Choice: presentational. | |
| approval-card | The vertical track that slides between questions is a layout animation of the card plus an entering motion of the new question. The odometer counter rolls the whole value, not each digit. Unchecked boxes use a 1.5pt border instead of an inset box shadow. | Missing: no measured DOM track; simplified roll. | Layout animation of the card height. |
| tool-chips | Steps are props (no 700ms reveal timer). The diff preview is a `HoverCard` (opens on hover, or on press on touch screens) instead of a portal positioned by hand. | Choice: presentational; NSH's HoverCard handles placement. | HoverCard as a press on touch screens. |
| sidebar-nav | "New chat" removed (the app uses 对话, 活动 with a badge, 记忆, the triggers under 在留意 and 连接设置) and the chats list is a generic labelled, searchable group (`groupRows`), for one continuous conversation. Icons are drawn for this port (the original uses a commercial icon set). Collapse animates width with a layout animation; the search field appears with one instead of a width transition. | Choice (owner); licence of the icon set. Missing: width transitions. | Layout animation of the collapse. |
| search | Same structure; the glide layer moves by an animated `translateY`. | Missing: an animated `top` only applies to sticky views. | |
| glide-menu | `createGlide()`: rows report frames with `onLayout`, the layer moves natively. Hover only, as the original. | Missing: no DOM measurement on hover. | Hover on iPad and Android pointers. |
| entity-chip, value-pill | Inline views inside `Text`; the tinted ring is a 1pt border at 30% alpha. | Missing: `color-mix()` ring shadows. | Inline view alignment in native text. |
| recommendation-card | Body is a list of parts (text, entity, value, strong) instead of React nodes. `onAccept` and `onSelect` added. | Choice: typed, presentational. | |
| context-cards | `chars` renamed `meta`; badge colour is a class prop. `onSourcePress` added. | Choice. | |
| agent-screen | Not in the registry; rebuilt from the demo app. Now a block of the conversation (approved design): a bar with who holds the browser, a full-window button and a take over / hand back pill, the picture, a caption. The picture is a slot (children) for the live view. No hover overlay or decorative cursor. | Owner's design; choice. | A native web view inside the clipped, rounded frame. |
| records-table | Built with views, not a `<table>`: header and footer stay while rows scroll; the grid scrolls sideways. Not ported: column resizing and sorting, the sticky first column, the property popover, the AI column, the "+N" overflow tag. Tag colours mix a base colour with the surface token in `color-mix()`. Empty cells show an en dash. | Missing: no sticky columns; scope. | Nested horizontal and vertical scroll views on phones. |
| app shell (`AppShell`, `Conversation`, `ActivityList`) | From the demo app's markup, then cut to the approved design: no tab strip and no side panel (one conversation; activity and memory are pages); a header with the name, a status and one 更多 button. Below 1024pt there is no window chrome and the sidebar is a drawer behind a menu button. `Conversation` keeps the reader at the bottom, loads older turns at the top and keeps the reader's place. `SidePanel` was removed. | Owner's design. | Safe-area insets on phones (only checked at 390pt in Chromium). |
| icons | Every icon, the ports' own inline ones included, is a lucide icon (see "Icons" below), drawn on a Canvas in `currentColor` with shadcn-nsh's `drawIcon`, one stroke for the app. In a terminal, icons are characters. | Owner's choice: one set (two side by side differ in stroke); missing: no SVG element. | Canvas stroke quality at small sizes on Windows and Linux. |

`AppShell`, `Conversation`, `ActivityList` and `AgentScreen` come from Beautiful UI's demo app, not its registry. The
owner decided they count as Beautiful UI components (README.md, "Where components come from") and stay as they are.

## Icons

All icons come from [lucide](https://lucide.dev) (ISC, (c) Lucide Icons and Contributors; license in
`third-party/lucide/LICENSE`), the set shadcn/ui and shadcn-nsh use. They are the `lucide` package at exactly
**1.82.0** (the version shadcn-nsh 0.19.0's own apps declare), in `app/package.json` with `app/bun.lock`; NSH
resolves it from `app/node_modules`. `components/icons.ts` imports each icon by name, so the bundle carries only
those (the web build's script went from 381,639 to 392,503 bytes, the whole package from 21,671,059 to 21,683,374).
`Icon` draws a node with shadcn-nsh's `drawIcon` (`lib/ui/icons.tsx`) in `currentColor`, so the text classes still
colour it. One stroke for the app: 1.75 on lucide's 24-unit grid (lucide's own is 2; the old glyphs were drawn at
1.8 in navigation and 2 in controls, and 1.75 sits with Inter at 13 to 14 points). shadcn-nsh's MenuItem draws its
`icon` itself at lucide's 2, so the menus' icons are a little heavier. The hand-drawn glyphs (the sidebar set, drawn
because Beautiful UI's original uses a commercial set, and the ones added for the app) and the ports' inline icons
are gone; `compose` and `pause` were unused and went with them. `sparkle` is filled, as Beautiful UI draws it. The
terminal keeps its characters (`Icon`'s map by name is unchanged).

Kept as they are, not icons: the brand's monogram tile (a letter), the "MD" file chip of the context cards (a
coloured badge with letters), the loader grid and the task spinner (animations), the records table's mixed-state bar.

| Old glyph | lucide icon |
|---|---|
| check | Check |
| x | X |
| chevronDown, chevronUp, chevronLeft, chevronRight | ChevronDown, ChevronUp, ChevronLeft, ChevronRight |
| retry | RotateCw |
| sparkle | Sparkle (filled) |
| search | Search |
| globe, web | Globe |
| copy | Copy |
| thumbUp, thumbDown | ThumbsUp, ThumbsDown |
| reply | CornerDownLeft |
| pencil | Pencil |
| terminal | Terminal |
| file | File |
| plus | Plus |
| clock | Clock |
| ellipsis | Ellipsis |
| arrowUp | ArrowUp |
| mic | Mic |
| clip | Paperclip |
| chart | ChartColumn |
| layers | Layers |
| home | House |
| userAdd | UserPlus |
| popsicle | Popsicle |
| sidebarLeft, sidebarRight | PanelLeftClose, PanelLeftOpen |
| gear | Settings |
| menu | Menu |
| list | List |
| book | BookOpen |
| expand, shrink | Maximize, Minimize |
| stop | Square |
| browser | AppWindow |
| activity | Activity |
| signOut | LogOut |
| send | Send |
| bell | Bell |
| model | Cpu |
| (new) loader, stepFailed, stepStopped, reopened | LoaderCircle, CircleX, CircleSlash2, RotateCcw (the task page: something at work, a step that failed or never finished, a reopened task) |
| records table: multi, date, single, url, external, filter, table | ListChecks, Calendar, CircleCheck, Link, ArrowUpRight, ListFilter, PanelsTopLeft (names `multiSelect`, `date`, `singleSelect`, `url`, `external`, `filter`, `table`) |
| records table: the checkbox's check | Check |
| context cards: lines, arrow | TextAlignStart (`lines`), ArrowUpRight (`external`) |
| (new) subtasks | Split (a parent task's subtasks: the strip, the marker) |
| (new) connectors: connector, connectorOff, signInNeeded, tools, readOnly, outward, signIn, warning | Plug, Unplug, KeyRound, Wrench, ShieldCheck, Hand, LogIn, TriangleAlert (a connector, one turned off, one that needs signing in, its tools, a tool marked read-only, one that waits for the person's words, signing in, a local program's warning) |
| (new) skills: skill, folder, script | ScrollText, FolderOpen, FileCode (a skill, its folder, a skill with scripts) |
| (new) follow-ups: watch, changed, cannotCheck, ended, unchanged, unknown, trash | Eye, BellRing, CircleAlert, CircleStop, Equal, CircleQuestionMark, Trash2 (a follow-up being watched, one that changed, one that cannot be checked, one ended by hand; a check that found no change or could not tell; deleting one) |

## Kit changes for the app

| Component | Change | Why |
|---|---|---|
| prompt-bar | `hideAttach`, `hideDictation` (their grid cells stay), `focusKey`. With both hidden and no models the bar is bare: one row with the field and the send button, no empty cells, and a one-line field in `tall`. The rainbow shader only mounts when a model can celebrate. The app uses the bare bar: the daemon has no attachments or model choice. | The API has nothing behind them. The idle shader logged WebGL warnings on the web. |
| prompt-bar (2) | The bare bar (plus hidden, no models) keeps the dictation button unless `hideDictation`: field, microphone and send in one row. `labels.dictate` and `labels.stopDictating` name the button for screen readers (they were English text in the port); the button has the test id `prompt-mic`. | Speech to text: the app's microphone is the port's own dictation button, in the one-row composer, named in the app's language. |
| recommendation-card | `keepAction`: the primary action keeps its label ("回复" focuses the composer instead of accepting). | The question card. |
| task-rows | A `scheduled` status (a clock), `detailText`, buttons in an open row (`actions`, `onAction`), `pillLabel`, `noRetry`. | The activity page. |
| context-cards | `wide`, and keys that let two chunks share a title. | The memory page. |
| icons | Names for the sidebar, the browser block, the settings sections and the menus (menu, list, book, expand, shrink, stop, send, bell, model, signOut), and for the task page (loader, stepFailed, stepStopped, reopened), all lucide icons now. | The sidebar, the browser block and the settings sections. |
| sidebar-nav | `renderFooter(collapsed)` draws the footer in place of the button, and stays visible when collapsed. | The account row. |
| sidebar-nav (2) | `SidebarRow.glyph`, `glyphClass` and `accessibilityLabel`, all optional: an icon before a group row's label (in its tone, turning with `animate-spin`) and the row's name for screen readers. Rows without them are drawn as before. | 在留意 holds triggers (a clock) and follow-ups (their state: watched, changed, cannot be checked, a check running); without an icon the two kinds and a follow-up's state could not be told apart in the sidebar, and no other component offers a labelled, searchable group there. A daemon without follow-ups gets rows without icons. |
| entity-chip | `onPress` (with `accessibilityLabel`, `testID`): the chip is an `nsh/base` Button with the same look and a hover fill; without it, the plain view as before. `RecommendationCard` passes its `{ entity }` parts through unchanged, so the question card's chip takes it. | The question card's task chip opens the task's page; nothing else makes the chip itself pressable. |
| tool-chips | `ToolStep.key` (rows and their open state are kept by it, else by the label as before) and `ToolStep.status` (`running`: a turning LoaderCircle; `failed`: a red CircleX; `stopped`: an orange CircleSlash2, in place of the kind's icon). | The task page's steps: the same tool often runs several times in one run (rows keyed by label would collide), and the owner asked for a step's state as an icon rather than a word, which a string label cannot carry. |
| tool-chips (2) | `wide` (620pt instead of 320pt) and `renderDetail(step)`: an open row shows what it returns in place of its detail lines, made only while the row is open. | The task page's opened steps hold two shadcn-nsh CodeBlocks (command and output), which the one-line detail rows cannot, and a run of 70 steps must not build 140 blocks it does not show. |
| tool-chips (3) | An empty `chip` draws no chip: the row is its icon, its label (taking the room) and a chevron at the end, and hovering no longer swaps the icon for a chevron. `working` draws a turning loader beside the header. A step with a `key` gives its row the test id `step-row-<key>`. | The owner's three levels for steps: a folded line ("正在运行 N 条命令" with the turning icon, then "运行了 N 条命令"), the tool names with nothing of their input, and only an opened row's code blocks. |
| task-rows (2) | `renderMarker(row)`: a small element in a row's header before its amount; `renderContent(row)`: what an open row shows under its detail text, made only while it is open. Rows without them are drawn as before. | The activity page's parent task: its marker (the subtask count and their state icons) and, unfolded, its subtasks indented, each opening its page. TaskRows' rows carry only strings and its open row only detail lines and pill actions, so neither could hold icons or pressable rows; the activity page keeps one list for parents and other tasks. |
| thinking-state | `chevron`: `go` draws a right chevron that does not turn, for a header that goes somewhere (`onExpandedChange` reports the press) instead of opening the trace. | The conversation's task status line opens the task's page; a down chevron promised it would unfold. A daemon without task pages keeps the down one. |

## shadcn-nsh

Where Beautiful UI has no component for a job, the app uses [shadcn-nsh](https://github.com/aningdev/shadcn-nsh) **0.19.0** (the rule is in `README.md`, "Where components come from")
(MIT, (c) 2026 Aning; files adapted from NSH's `examples/nsh-gallery-ui` stay Apache-2.0, (c) Longbridge; license and
notice in `third-party/shadcn-nsh/`). It was copied in with its own CLI, `npx shadcn-nsh@0.19.0 init` and
`add dialog menu avatar switch select tabs input field label separator tooltip toast kbd theme-shadcn`, reading the
registry of the `v0.19.0` tag (served from a local checkout of that tag, as this machine cannot fetch GitHub raw
files; `nsh-ui.json` names the tag's URL for later `diff`s). Later, `add alert-dialog card item pressable empty alert`
and then `add input-group badge` and later `add code-block` at the same version, the same way: the tag's built registry (`public/r/`) served on a local port and passed with
`--registry http://127.0.0.1:<port>/{name}.json`. Each `add` writes its own `theme.json` and `DESIGN.md` and points
`nsh-ui.json` at the local registry again; all three were undone each time. `kbd`, `label`, `tooltip` and `badge` were removed
once nothing used them (Beautiful UI's `ValuePill` is the activity page's count) (the menu's shortcut is `MenuShortcut`; a field's label is `FieldLabel`). Copied files belong to
the app; none was edited except `lib/ui/preset.ts` and `locales/ui.yml` (below).

How it sits on our look, without changing the existing screens:

- **Colors.** shadcn-nsh reads every color through NSH's `token()`, from the app's theme file. `init` wrote its own
  `theme.json` and pointed `nsh.json` at it; that was undone: `nsh.json` still names `theme/theme.json`, and that file
  only gained the keys shadcn-nsh reads that it lacked (`info`, `success`, `warning`, their `*-foreground`,
  `destructive-foreground`, `chart-1` to `chart-5`, `radius-md` / `-lg` / `-xl` as 8 / 10 / 14, `scrim`, `media`,
  `on-media`), each mapped onto Beautiful UI's (`info` is `accent`, `success` `green`, `warning` `orange`). No
  existing value changed. The app never calls `selectTheme`, which would replace the theme file.
- **Geometry and states.** The build-time spec (`lib/ui/preset.ts`) is `themes/cutiepi.ts`: shadcn's flat theme
  (`themes/shadcn.ts`, no gradients or glass) with one change: list rows highlight with `secondary`, because our
  `accent` is the brand blue rather than shadcn's quiet hover fill.
- **Words.** `locales/ui.yml` was trimmed to `en` and `zh`, the app's two languages, so no other language is offered.
- `init` also wrote `DESIGN.md` (the default theme's design notes) and its own `theme.json`; both were removed.
- Retaken screenshots of the conversation, activity and memory pages differ from the previous ones only in the
  sidebar's footer and in live content (times, a spinner).

| File in this app | Upstream path at `v0.19.0` |
|---|---|
| `components/ui/alert.tsx` | `packages/ui/alert.tsx` |
| `components/ui/alert-dialog.tsx` | `packages/ui/alert-dialog.tsx` |
| `components/ui/avatar.tsx` | `packages/ui/avatar.tsx` |
| `components/ui/button.tsx` | `packages/ui/button.tsx` |
| `components/ui/card.tsx` | `packages/ui/card.tsx` |
| `components/ui/code-block.tsx` | `packages/ui/code-block.tsx` |
| `components/ui/dialog.tsx` | `packages/ui/dialog.tsx` |
| `components/ui/empty.tsx` | `packages/ui/empty.tsx` |
| `components/ui/field.tsx` | `packages/ui/field.tsx` |
| `components/ui/input.tsx` | `packages/ui/input.tsx` |
| `components/ui/input-group.tsx` | `packages/ui/input-group.tsx` |
| `components/ui/item.tsx` | `packages/ui/item.tsx` |
| `components/ui/menu.tsx` | `packages/ui/menu.tsx` |
| `components/ui/pressable.tsx` | `packages/ui/pressable.tsx` |
| `components/ui/select.tsx` | `packages/ui/select.tsx` |
| `components/ui/separator.tsx` | `packages/ui/separator.tsx` |
| `components/ui/spinner.tsx` | `packages/ui/spinner.tsx` |
| `components/ui/switch.tsx` | `packages/ui/switch.tsx` |
| `components/ui/tabs.tsx` | `packages/ui/tabs.tsx` |
| `components/ui/toast.tsx` | `packages/ui/toast.tsx` |
| `lib/ui/base.ts` | `packages/theme/themes/nsh-gallery/index.ts` |
| `lib/ui/choice.tsx` | `packages/ui/lib/choice.tsx` |
| `lib/ui/corners.ts` | `packages/theme/corners.ts` |
| `lib/ui/effects.ts` | `packages/theme/effects.ts` |
| `lib/ui/feedback.ts` | `packages/ui/lib/feedback.ts` |
| `lib/ui/field-edge.ts` | `packages/ui/lib/field-edge.ts` |
| `lib/ui/field-look.ts` | `packages/ui/lib/field-look.ts` |
| `lib/ui/field-state.tsx` | `packages/ui/lib/field-state.tsx` |
| `lib/ui/haptics.ts` | `packages/ui/lib/haptics.ts` |
| `lib/ui/icons.tsx` | `packages/ui/lib/icons.tsx` |
| `lib/ui/listbox.tsx` | `packages/ui/lib/listbox.tsx` |
| `lib/ui/look.ts` | `packages/ui/lib/look.ts` |
| `lib/ui/materials.ts` | `packages/theme/materials.ts` |
| `lib/ui/measure.ts` | `packages/ui/lib/measure.ts` |
| `lib/ui/merge-spec.ts` | `packages/theme/merge-spec.ts` |
| `lib/ui/motion.tsx` | `packages/ui/lib/motion.tsx` |
| `lib/ui/paradigm.ts` | `packages/theme/paradigm.ts` |
| `lib/ui/popup.tsx` | `packages/ui/lib/popup.tsx` |
| `lib/ui/preset.ts` | `packages/theme/preset.ts` |
| `lib/ui/press-stretch.tsx` | `packages/ui/lib/press-stretch.tsx` |
| `lib/ui/runtime/colors.ts` | `packages/theme/runtime/colors.ts` |
| `lib/ui/runtime/controls.ts` | `packages/theme/runtime/controls.ts` |
| `lib/ui/runtime/feedback.ts` | `packages/theme/runtime/feedback.ts` |
| `lib/ui/runtime/metrics.ts` | `packages/theme/runtime/metrics.ts` |
| `lib/ui/runtime/motion.ts` | `packages/theme/runtime/motion.ts` |
| `lib/ui/runtime/platform-chrome.ts` | `packages/theme/runtime/platform-chrome.ts` |
| `lib/ui/runtime/state.ts` | `packages/theme/runtime/state.ts` |
| `lib/ui/runtime/surfaces.ts` | `packages/theme/runtime/surfaces.ts` |
| `lib/ui/schema.ts` | `packages/theme/schema.ts` |
| `lib/ui/sizes.ts` | `packages/ui/lib/sizes.ts` |
| `lib/ui/state.ts` | `packages/ui/lib/state.ts` |
| `lib/ui/surface.tsx` | `packages/ui/lib/surface.tsx` |
| `lib/ui/terminal-metrics.ts` | `packages/theme/terminal-metrics.ts` |
| `lib/ui/theme.ts` | `packages/theme/theme.ts` |
| `lib/ui/utils.tsx` | `packages/ui/lib/utils.tsx` |
| `locales/ui.yml` | `packages/ui/locales/ui.yml` |
| `themes/shadcn.ts` | `packages/theme/themes/shadcn/index.ts` |
| `themes/cutiepi.ts` | (ours) |

## Observed NSH behaviour this port depends on

- `ShaderEffect` with `sample_content` draws on the web target (WebGL 2 in headless Chromium).
- Explicit `font-features-*` on an ancestor make `ShaderEffect` content render smaller on the web target.
- An animated `top` is ignored for non-sticky views; `translateY` is used instead.
- In headless tests, `pointerEvents: "none"` on a parent did not stop `app.press` on a child button.
- In the web build the app runs in a frame whose `location` is `about:blank`; the page's own address is
  `document.baseURI`, which the first-run screen uses to prefill the daemon's address.
- A `Popover` trigger must not be a `Button`: the button takes the press and the popover never opens.
- In a component, `{cond ? x : props.children}` rebuilds the children whenever anything the condition reads changes;
  `<If>` keeps them (this closed open rows of the activity page on every refresh until it was fixed).
- On the web, `UrlScheme.url()` gives the page's own address (not the frame's `about:blank`); `setUrl(..., { history:
  "push" })` adds a history entry, and the browser's back then reaches the app as `UrlScheme.on("change")`. The task
  page keeps `#task=<id>` there, so a reload comes back to it (checked in Chromium with Playwright).
- In headless tests, `open(..., { modules: { nsh: { "UrlScheme.url": "<address>" } } })` stands in for that address.
- `app.shows("text:...")` also matches an input's placeholder and its value; `app.texts()` lists neither.
- A Toast stays while the pointer rests on it (sonner's pause): on a phone the toast sits over the composer, so in
  Playwright the pointer is moved away before a screenshot.
- NSH 0.9.0 has no microphone API: nothing in its core, `nsh/base`, `nsh/web` or its type declarations records audio
  (only `Sound` and `AudioPlayer` play it). On the web target the app runs in a same-origin `about:blank` frame of the
  page (the runtime's `browser/runtime.js`), where the browser's `getUserMedia`, `MediaRecorder` and `AudioContext`
  are reachable as globals, untyped; `data/webRecorder.ts` declares the few members it uses. A same-origin frame
  without an `allow` attribute keeps the microphone, whose default allowlist is `self`. Native targets have no capture
  the app can reach, so there the microphone is not shown.
- In Chromium the recording is `audio/webm;codecs=opus` (seen at the daemon as `audio/webm`, about 8 KB for 2.5 s).
- The daemon's page headers do not block the microphone: its Content-Security-Policy has no directive for it and it
  sends no Permissions-Policy. Its `script-src 'self'` would refuse an AudioWorklet module made from a blob, so the
  WAV fallback records with a ScriptProcessorNode instead.
- shadcn-nsh 0.19.0's `Toaster` takes no props: it always sits at the bottom (right on a window 700pt or wider,
  centre below), in an `Overlay` fixed to the root view. Moving it would mean editing the copied file, so a bottom
  composer moves up while a toast shows instead (`screens/toastRoom.ts`, from `onToastEvent`).
- One very tall browser viewport (over about 7000 CSS pixels at 2x) left parts of the page unpainted in Chromium, so
  the full gallery screenshots are taken in parts by scrolling.

## Terminal target

`nsh test . --target tui` opens every fixture without a crash; 25 of 29 tests pass. The four failures, as reported:
the token colour test (the terminal uses its own colours, expected), the records table's row checkbox (hidden until
hover, so it has no view in a terminal), "PromptBar: Return sends too" (`text:Plan Friday` matched no input after
typing) and "SidePanel and AgentScreen" (a log assertion after a press). The last two were not investigated further.
`nsh run . --target tui` built the gallery, but in this environment the terminal host waited for answers to its
terminal queries, so no frame was seen.
