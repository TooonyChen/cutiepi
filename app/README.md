# cutiepi UI kit

A presentational component kit for the cutiepi frontend, written in NSH 0.9.0 TSX. The components are ports of
[Beautiful UI](https://www.beautifului.dev) (MIT, (c) 2026 Shane Levine; license in
`third-party/beautiful-ui/LICENSE`). They take props and report callbacks; they hold no data, fetch nothing and store
nothing. Sample content lives in `gallery/data.ts`, which only the gallery and the test fixtures import.

What changed from the originals, and why, is in `PORTING.md`.

## Layout

| Path | What |
|---|---|
| `nsh.json` | App manifest: entry `Gallery.tsx`, theme file, Tailwind extensions (radii, shadows, easings) |
| `theme/theme.json` | Design tokens (shadcn `cssVars` format), light and dark |
| `theme/tokens.ts` | Shadow class pairs, base text classes, easing curves; imports the fonts |
| `theme/motion.ts` | The foundation's fade-up, pop-in and fade-in as motion specs |
| `theme/fonts/` | Inter 4.1 (400, 500, 600) and JetBrains Mono 2.304 (400, 500), WOFF2 |
| `components/` | One component per file, plus `icons.ts` (path data) |
| `Gallery.tsx`, `gallery/data.ts` | The gallery entry and its sample data |
| `tests/` | Headless tests (`*.test.tsx`) and the fixture entries they open (`tests/fixtures/`) |
| `third-party/` | Licenses: Beautiful UI (MIT), shadow-plugin (MIT, shadow values), Inter and JetBrains Mono (OFL 1.1) |
| `docs/screenshots/` | Gallery screenshots (web target) |

## Run, test, build

Put NSH on the path first: `export PATH="$HOME/.nsh/bin:$PATH"`. From this directory:

```sh
nsh run . --target web          # the gallery in a browser (also: linux, macos, tui, ...)
nsh test .                      # headless tests (29)
NSH_TSC=../node_modules/.bin/tsc nsh check .   # type check with TypeScript 7
nsh package . --target web      # static site in .nsh/out/cutiepi-ui/
nsh test . --target tui         # the same tests in the terminal host (see PORTING.md for the 4 that differ)
```

The web build needs to be served over HTTP (it loads WebAssembly), for example
`python3 -m http.server -d .nsh/out/cutiepi-ui 8766`.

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

**Icon** `glyph` (a name from `icons.ts` or `{ d: string[]; fill?: boolean }` on a 24 grid), `size?` (16),
`strokeWidth?` (2), `rotate?` (degrees, animated), `class?` (colour with `text-*`).

**Shimmer** `children` (string), `class?` (text classes), `duration?` (ms, 1800), `boxClass?` (default `self-start`;
use `self-center` in rows).

**StreamText** `text`, `charsPerTick?` (2), `tickMs?` (9), `blurTail?` (6), `caret?` (true), `caretHeight?` (15),
`tone?` (`ink` `ink-2` `ink-3` `accent-ink`), `class?`, `onProgress?()`, `onDone?()`.

**EntityChip** `name`, `color?`, `monogram?`. **ValuePill** `children` (string), `tone?` (`neutral` `green` `orange`
`red` `accent`). Both sit inline when placed inside a `<Text>`.

### Conversation

**PromptBar** `variant?` (`rounded` `pill`), `tall?`, `labels?` (`placeholder`, `listening`, `sourcesHint`,
`commandsHint`, `noMatches`, `connect`, `connected`), `value?` + `onChange?(text)` (own), `onSend?(text)`,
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
`onExpandedChange?` (default: open while working), `defaultExpanded?`, `onRowPress?(row, i)`, `icon?`. With an icon
and `working={false}` it is the shell's one-line status under a reply.

**LoadingState** `label`, `variant?` (`drive` `dots` `orbit`), `elapsed?` (seconds; counts from mount when left out).
`LoaderGrid` and `formatElapsed` are exported too.

**Conversation** (the shell's thread) `Conversation` `composer?`, `narrow?`, children; `UserMessage` `text`;
`AssistantMessage` children (16pt apart: text, status lines, cards); `AssistantText` `children` (string), `lead?`
(muted); `DateSeparator` `label`. Each takes `narrow?` when inside a side panel.

### Work in progress

**TaskRows** `rows: TaskRow[]` (`key label amount status step? details[]`, status `pending` `running` `failed`
`done`), `variant?` (`capsules` `list`), `labels?` (`completed`, `failed`), `defaultOpen?` (keys), `onSelect?(key)`
(row pressed), `onToggleRow?(key, open)`, `onRetry?(key)`, `class?`. Each header has `testID` `task-<key>`.

**ActivityList** `sections: { key, label, rows: TaskRow[] }[]` (empty sections are left out), `onSelect?`, `onRetry?`.

**ApprovalCard** `questions: { q, type: "radio" | "check", options }[]`, `labels?` (`skip continue send
customPlaceholder sentMessage startOver reopen`), `onSubmit?(answers)` (each `{ selected: number[], custom }`),
`onAnswerChange?(i, answer)`, `onDismiss?()`, `resettable?` (true).

**ToolChips** `steps: ToolStep[]` (`kind` `think` `write` `run` `read`, `label chip mono? detailMono? detail[]`),
`diffs?: { file, add, del }[]`, `diffLines?: Record<file, { text, tone: "add" | "del" | "ctx" }[]>`, `labels` (`header`,
`more`), `defaultOpen?`, `onOpenChange?`, `onToggleRow?(label, open)`, `onDiffPress?(file)`, `onMorePress?()`.

**RecommendationCard** `options: RecommendationOption[]` (`key`, `body` parts: string, `{ entity }`, `{ value, tone? }`
or `{ strong }`, `short`, `signal` 0 to 3, `tone` `green` `orange` `neutral`, `label`, `cta`, `ctaVariant?`), `labels`
(`title` required; `alternatives otherOptions accepted`), `onAccept?(key)`, `onSelect?(key)`.

**ContextCards** `chunks: { title, meta, body, source, badge, badgeClass }[]`, `header`, `count`,
`onSourcePress?(chunk, i)`. Used for memory cards in the shell.

**AgentScreen** children (the picture slot: an image or a live view from the host), `caption`, `aspect?`
(2964 / 1856), `openLabel?`, `onOpen?()`, `control?: { owner: "agent" | "you", label, action, onToggle? }` (the bar
above the picture: who has control, and Take over / Hand back).

### Navigation and layout

**SidebarNav** `workspace: { name, monogram, glyph? }`, `workspaceMenu?: { key label glyph separator? }[]` +
`onWorkspaceAction?(key)`, `navItems: { key label glyph count? }[]`, `activeNav?`, `onNavigate?(key)`, `groupRows: { id,
label }[]` (a labelled, searchable group), `activeRow?`, `onPick?(id)`, `onFooterPress?()`, `footerIcon?`, `labels?`
(`group searchPlaceholder groupEmpty footer`), `collapsed?` + `onCollapsedChange?` (own), `fill?` (else 600pt high).

**SearchList** `items`, `labels` (`placeholder ariaLabel emptyTitle emptyHint`), `query?` + `onQueryChange?` (own),
`onSelect?(item)`, `initialCount?` (5).

**AppShell** `sidebar?`, `title` (the assistant's name), `status?`, `actions?: { key, glyph, label, active? }[]` +
`onAction?(key)`, children (the main window), `panel?` (a SidePanel), `compact?` (default: window narrower than
1024pt, which hides the sidebar and the panel), `class?`.

**SidePanel** `title`, children, `width?` (360), `controls?` (back, forward, menu, close), `onBack?`, `onForward?`,
`onMenu?`, `onClose?`, `padded?` (true: scrolls with 16pt padding).

**RecordsTable** `rows: { id name tags last strength website? }[]` (strength `strong` `weak` `veryweak` `none`),
`tagColors?` (base CSS colour per tag), `labels?`, `selected?` + `onSelectionChange?` (own), `onRowPress?(id)`,
`onLinkPress?(url)`, `onAddCalculation?`, `onAddProperty?`, `views?: { key label count iconClass? }[]` + `activeView?`
+ `onViewChange?`, `onSortFilter?`, `onNewView?`, `fill?`.

**GlideMenu** `createGlide()` returns `{ row(key), moveTo(key), leave(), Highlight }`: the gliding hover layer used
by the menus above.

## Gallery

`Gallery.tsx` shows every component with sample content (sections 1 to 17) and three app shells built from them
(18 to 20): the thread with the assistant's browser and who has control, the thread with a recommendation and the
activity pane, and the thread with memory cards. The header switches the appearance (System, Light, Dark). Under each
section, `event:` shows the last callback.
