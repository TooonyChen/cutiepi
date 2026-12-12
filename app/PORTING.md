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
| icons | Inline SVG became path data drawn on a Canvas in `currentColor`. In a terminal, icons are characters. | Missing: no SVG element. | Canvas stroke quality at small sizes on Windows and Linux. |

## Kit changes for the app

| Component | Change | Why |
|---|---|---|
| prompt-bar | `hideAttach`, `hideDictation` (their grid cells stay), `focusKey`. With both hidden and no models the bar is bare: one row with the field and the send button, no empty cells, and a one-line field in `tall`. The rainbow shader only mounts when a model can celebrate. The app uses the bare bar: the daemon has no attachments, dictation or model choice. | The API has nothing behind them. The idle shader logged WebGL warnings on the web. |
| recommendation-card | `keepAction`: the primary action keeps its label ("回复" focuses the composer instead of accepting). | The question card. |
| task-rows | A `scheduled` status (a clock), `detailText`, buttons in an open row (`actions`, `onAction`), `pillLabel`, `noRetry`. | The activity page. |
| context-cards | `wide`, and keys that let two chunks share a title. | The memory page. |
| icons | menu, list, book, expand, shrink, stop, pause. | The sidebar and the browser block. |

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
- One very tall browser viewport (over about 7000 CSS pixels at 2x) left parts of the page unpainted in Chromium, so
  the full gallery screenshots are taken in parts by scrolling.

## Terminal target

`nsh test . --target tui` opens every fixture without a crash; 25 of 29 tests pass. The four failures, as reported:
the token colour test (the terminal uses its own colours, expected), the records table's row checkbox (hidden until
hover, so it has no view in a terminal), "PromptBar: Return sends too" (`text:Plan Friday` matched no input after
typing) and "SidePanel and AgentScreen" (a log assertion after a press). The last two were not investigated further.
`nsh run . --target tui` built the gallery, but in this environment the terminal host waited for answers to its
terminal queries, so no frame was seen.
