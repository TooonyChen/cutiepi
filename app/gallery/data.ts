// Sample content for the gallery: an AI assistant's day. Components never
// import this file; it only feeds the gallery and the test fixtures.

import type { ActivitySection } from "../components/ActivityList";
import type { ApprovalQuestion } from "../components/ApprovalCard";
import type { ChatEntry } from "../components/ChatComposer";
import type { ContextChunk } from "../components/ContextCards";
import type { RecommendationOption } from "../components/RecommendationCard";
import type { RecordRow, RecordView } from "../components/RecordsTable";
import type { PromptCommand, PromptModel, PromptSource } from "../components/PromptBar";
import type { SidebarMenuItem, SidebarNavItem, SidebarRow } from "../components/SidebarNav";
import type { StreamingSource } from "../components/StreamingText";
import type { TaskRow } from "../components/TaskRows";
import type { TraceRow } from "../components/ThinkingState";
import type { DiffRow } from "../components/CodeBlock";
import type { ToolDiff, ToolDiffLine, ToolStep } from "../components/ToolChips";

export const conversation: ChatEntry[] = [
  { role: "user", text: "What changed in my inbox since this morning?" },
  {
    role: "agent",
    label: "Inbox",
    sub: "Mail scan",
    time: "3s",
    body: "Read 23 new messages; 4 need a reply today, the rest are newsletters and receipts.",
  },
  {
    role: "agent",
    label: "Calendar",
    sub: "Conflict check",
    time: "2s",
    body: "Your 3pm design review now overlaps the dentist; Mia asked to move the review.",
  },
];

export const scriptedReplies: Extract<ChatEntry, { role: "agent" }>[] = [
  { role: "agent", label: "Notes", sub: "Search", time: "2s", body: "Found last week's notes on the same topic." },
  { role: "agent", label: "Draft", sub: "Writing", time: "4s", body: "Drafted a short answer; it is in your outbox for review." },
];

export const reply = `Your **3pm design review** overlaps the dentist at 3:30 [[1]]. Mia offered two other slots:

- Thursday 10:00, after standup
- Friday 14:00, before the release freeze [[2]]

Thursday keeps the review ahead of the freeze, so I would take that one.`;

export const replySources: StreamingSource[] = [
  { name: "Calendar", domain: "calendar.app", monogram: "C", color: "#2f6fec" },
  { name: "Mia Chen (mail)", domain: "mail.app", monogram: "M", color: "#e56d24" },
  { name: "Release plan", domain: "notes.app", monogram: "N", color: "#1f7a5f" },
];

export const followUps = ["Move the review to Thursday 10:00", "Ask Mia whether Friday still works"];

export const thinkingSteps: TraceRow[] = [
  { primary: "Reading today's calendar" },
  { primary: "Scanning unread mail" },
  { primary: "Matching people to events", secondary: "6 people" },
  { primary: "Writing the morning brief" },
];

export const codingTrace: TraceRow[] = [
  { primary: "Read", secondary: "notes/today.md", mono: true },
  { primary: "Edit", secondary: "ledger.json", mono: true, add: 12, del: 3 },
  { primary: "Run", secondary: "cutiepi sync --dry-run", mono: true },
];

export const searchTrace: TraceRow[] = [
  { primary: "Dentist opening hours", secondary: "smiledental.example" },
  { primary: "Thursday train times", secondary: "rail.example" },
  { primary: "Release freeze policy", secondary: "wiki.example" },
];

export const tasks: TaskRow[] = [
  {
    key: "inbox",
    label: "Triaged the morning inbox",
    amount: "23 messages",
    status: "done",
    details: [
      { label: "Replies drafted", meta: "4" },
      { label: "Archived newsletters", meta: "17" },
    ],
  },
  {
    key: "calendar",
    label: "Resolve calendar conflicts",
    amount: "2 events",
    status: "running",
    step: 2,
    details: [
      { label: "Checking attendees' free time", meta: "5 people" },
      { label: "Proposing new slots", meta: "68%" },
    ],
  },
  {
    key: "expenses",
    label: "File last month's receipts",
    amount: "9 receipts",
    status: "failed",
    step: 3,
    details: [
      { label: "Scanned receipts", meta: "9/9" },
      { label: "Upload to expenses", meta: "timeout" },
    ],
  },
];

export const approvalQuestions: ApprovalQuestion[] = [
  {
    q: "Send the rescheduling email to Mia?",
    type: "radio",
    options: ["Send it now", "Let me edit it first", "Don't send"],
  },
  {
    q: "Who else should be told?",
    type: "check",
    options: ["Design team channel", "Your manager", "Nobody else"],
  },
  {
    q: "Block the old slot for focus time?",
    type: "radio",
    options: ["Yes, 3pm to 4pm", "No, leave it free"],
  },
];

export const toolSteps: ToolStep[] = [
  {
    kind: "think",
    label: "Thinking",
    chip: "Planning the reschedule…",
    detail: [
      { text: "Thursday keeps the review ahead of the release freeze." },
      { text: "Mia is free at 10:00; two attendees are not at 14:00." },
    ],
  },
  {
    kind: "read",
    label: "Read",
    chip: "notes/release-plan.md",
    mono: true,
    detail: [{ text: "Freeze starts Friday 18:00." }, { text: "Design sign-off is due before the freeze." }],
  },
  {
    kind: "run",
    label: "Check calendars",
    chip: "cal freebusy --week",
    mono: true,
    detailMono: true,
    detail: [{ text: "✓ 5 calendars read" }, { text: "✓ Thu 10:00 free for all" }],
  },
  {
    kind: "write",
    label: "Write 18 lines",
    chip: "drafts/mia.eml",
    mono: true,
    detailMono: true,
    detail: [
      { text: "+ Subject: Moving the design review", tone: "add" },
      { text: "+ Would Thursday 10:00 work for you?", tone: "add" },
    ],
  },
];

export const toolDiffs: ToolDiff[] = [
  { file: "drafts/mia.eml", add: 18, del: 0 },
  { file: "ledger.json", add: 12, del: 3 },
  { file: "today.md", add: 2, del: 1 },
];

export const toolDiffLines: Record<string, ToolDiffLine[]> = {
  "drafts/mia.eml": [
    { text: "Subject: Moving the design review", tone: "add" },
    { text: "Hi Mia,", tone: "add" },
    { text: "Would Thursday 10:00 work for you?", tone: "add" },
  ],
  "ledger.json": [
    { text: '"t14": {', tone: "ctx" },
    { text: '  "status": "open",', tone: "del" },
    { text: '  "status": "waiting",', tone: "add" },
    { text: '  "waitingOn": "mia",', tone: "add" },
    { text: "}", tone: "ctx" },
  ],
  "today.md": [
    { text: "- [ ] Design review 15:00", tone: "del" },
    { text: "- [ ] Design review (moving)", tone: "add" },
  ],
};

export const promptSources: PromptSource[] = [
  { key: "attach", name: "Add photos & files", desc: "Upload from your device", glyph: "clip", attach: true },
  { key: "notes", name: "Notes", desc: "Everything you asked me to remember", glyph: "layers" },
  { key: "ledger", name: "Task ledger", desc: "Open and waiting tasks", glyph: "chart" },
  { key: "web", name: "Web search", desc: "Real-time news and info", glyph: "web" },
  { key: "mail", name: "Mail", desc: "Read and draft email", glyph: "reply", connect: true },
];

export const promptCommands: PromptCommand[] = [
  { key: "brief", name: "/brief", desc: "Morning brief" },
  { key: "remind", name: "/remind", desc: "Set a reminder" },
  { key: "delegate", name: "/delegate", desc: "Hand a task to a background session" },
  { key: "summarize", name: "/summarize", desc: "Digest the thread so far" },
];

export const promptModels: PromptModel[] = [
  { key: "large", name: "Large", tag: "Most capable", celebrate: true },
  { key: "fast", name: "Fast", tag: "Everyday" },
  { key: "local", name: "Local", tag: "Offline" },
];

export const sidebarNav: SidebarNavItem[] = [
  { key: "home", label: "Home", glyph: "home" },
  { key: "activity", label: "Activity", glyph: "activity", count: "3" },
  { key: "people", label: "People", glyph: "userAdd" },
];

export const sidebarMenu: SidebarMenuItem[] = [
  { key: "new", label: "New workspace", glyph: "plus", separator: true },
  { key: "settings", label: "Workspace settings", glyph: "gear" },
  { key: "invite", label: "Invite people", glyph: "userAdd" },
  { key: "signout", label: "Sign out", glyph: "signOut", separator: true },
];

export const scheduled: SidebarRow[] = [
  { id: "brief", label: "Morning brief, 7:30" },
  { id: "inbox", label: "Inbox sweep, hourly" },
  { id: "invoice", label: "Chase the overdue invoice" },
  { id: "trip", label: "Train prices to Leeds" },
  { id: "plants", label: "Water the garden, Sunday" },
  { id: "reading", label: "Weekly reading digest" },
  { id: "bills", label: "Bills due this month" },
  { id: "backup", label: "Photo backup check" },
];

export const searchItems = [
  "Summarize today's mail",
  "Find a free hour on Thursday",
  "Draft a reply to Mia",
  "Show open tasks",
  "Plan the Leeds trip",
  "Remind me about the invoice",
  "Archive old newsletters",
];


export const recommendation: RecommendationOption[] = [
  {
    key: "thursday",
    body: [
      "Move the design review to Thursday 10:00 with ",
      { entity: { name: "Mia Chen", color: "#e08a3c" } },
      " and keep a buffer of ",
      { value: "30 min", tone: "green" },
    ],
    short: "Thursday 10:00, everyone free",
    signal: 3,
    tone: "green",
    label: "High confidence",
    cta: "Accept",
    ctaVariant: "accent",
  },
  {
    key: "friday",
    body: ["Hold it on ", { value: "Friday 14:00" }, " before the freeze; two people would join late."],
    short: "Friday 14:00, two people late",
    signal: 2,
    tone: "orange",
    label: "Needs review",
    cta: "Configure",
    ctaVariant: "primary",
  },
  {
    key: "async",
    body: ["Skip the meeting and send an ", { strong: "async review doc" }, " instead."],
    short: "Async review doc instead",
    signal: 0,
    tone: "neutral",
    label: "No signal",
    cta: "Send the doc",
    ctaVariant: "primary",
  },
];

export const contextChunks: ContextChunk[] = [
  {
    title: "Release freeze rule",
    meta: "310 characters",
    body: "Design sign-off must land before the freeze starts on Friday at 18:00; late changes need the release lead's approval.",
    source: "Release Plan.pdf",
    badge: "PDF",
    badgeClass: "bg-red",
  },
  {
    title: "Attendee availability",
    meta: "1,120 characters",
    body: "Thursday 10:00: 5 of 5 free. Friday 14:00: 3 of 5 free; Mia and Jon join at 14:30.",
    source: "Calendars Export.csv",
    badge: "CSV",
    badgeClass: "bg-green",
  },
];

export const tagColors: Record<string, string> = {
  Work: "oklch(0.62 0.18 293)",
  Family: "oklch(0.67 0.19 3)",
  Friend: "oklch(0.70 0.13 162)",
  Client: "oklch(0.76 0.13 70)",
  Vendor: "oklch(0.71 0.16 48)",
  School: "oklch(0.72 0.10 221)",
  Health: "oklch(0.64 0.19 27)",
  Neighbour: "oklch(0.77 0.16 122)",
  Travel: "oklch(0.80 0.15 101)",
};

export const records: RecordRow[] = [
  { id: "mia", name: "Mia Chen", tags: ["Work", "Client"], last: "2 hours ago", strength: "strong", website: "miachen.example.com" },
  { id: "jon", name: "Jon Park", tags: ["Work"], last: "Yesterday", strength: "strong", website: "jonpark.example.com" },
  { id: "sam", name: "Sam Ortiz", tags: ["Family", "Friend"], last: "3 days ago", strength: "strong" },
  { id: "ada", name: "Ada Brooks", tags: ["Client", "Work"], last: "2 weeks ago", strength: "weak", website: "brooks-studio.example.com" },
  { id: "dent", name: "Smile Dental", tags: ["Health", "Vendor"], last: "5 weeks ago", strength: "weak", website: "smiledental.example.com" },
  { id: "lee", name: "Lee Varga", tags: ["School", "Friend"], last: "2 months ago", strength: "veryweak" },
  { id: "ines", name: "Ines Moreau", tags: ["Friend", "Travel"], last: "4 days ago", strength: "strong", website: "ines.example.com" },
  { id: "pat", name: "Pat Okafor", tags: ["Neighbour"], last: "No contact", strength: "none" },
  { id: "rail", name: "Northern Rail", tags: ["Travel", "Vendor"], last: "9 days ago", strength: "weak", website: "rail.example.com" },
  { id: "kai", name: "Kai Lindqvist", tags: ["Work", "Client", "Travel"], last: "over 1 year ago", strength: "veryweak", website: "kai.example.com" },
  { id: "nora", name: "Nora Haddad", tags: ["Family"], last: "6 days ago", strength: "strong" },
  { id: "acct", name: "Fernhill Accounting", tags: ["Vendor", "Client"], last: "about 1 month ago", strength: "weak", website: "fernhill.example.com" },
  { id: "tom", name: "Tom Becker", tags: ["School"], last: "No contact", strength: "none" },
  { id: "yuki", name: "Yuki Sato", tags: ["Work", "Friend"], last: "24 days ago", strength: "weak", website: "yukisato.example.com" },
  { id: "gym", name: "Riverside Gym", tags: ["Health", "Neighbour"], last: "8 days ago", strength: "strong", website: "riverside-gym.example.com" },
];

export const recordViews: RecordView[] = [
  { key: "main", label: "Main", count: 15 },
  { key: "work", label: "Work", count: 5, iconClass: "text-[oklch(0.62_0.18_293)]" },
  { key: "clients", label: "Clients", count: 4, iconClass: "text-accent" },
  { key: "family", label: "Family", count: 2, iconClass: "text-accent" },
];


export const activity: ActivitySection[] = [
  { key: "working", label: "Working on", rows: [tasks[1]!] },
  {
    key: "watching",
    label: "Keeping an eye on",
    rows: [
      {
        key: "train",
        label: "Train prices to Leeds",
        amount: "under \u00a340",
        status: "pending",
        step: 1,
        details: [
          { label: "Last checked", meta: "09:40" },
          { label: "Cheapest so far", meta: "\u00a346" },
        ],
      },
      tasks[2]!,
    ],
  },
  { key: "finished", label: "Finished", rows: [tasks[0]!] },
];

// Code Block: the original's sample file, as a listing and as a diff.
export const codeLines = [
  "export async function churnBatch() {",
  '  const flavor = await getFlavor("pistachio");',
  "  const base = await dairy.fetch({ flavor });",
  '  await freezer.store(base, { temp: "-16C" });',
  "  if (!base.approved) return null;",
  "  return base.gallons;",
  "}",
];

export const codeDiff: DiffRow[] = [
  { old: 1, cur: 1, type: "ctx", pieces: [{ text: "export async function churnBatch() {" }] },
  { old: 2, cur: 2, type: "ctx", pieces: [{ text: '  const flavor = await getFlavor("pistachio");' }] },
  { old: 3, cur: 3, type: "ctx", pieces: [{ text: "  const base = await dairy.fetch({ flavor });" }] },
  { old: 4, cur: null, type: "del", pieces: [{ text: "  await freezer.store(base, { temp: " }, { text: '"-14C"', change: "del" }, { text: " });" }] },
  { old: null, cur: 4, type: "add", pieces: [{ text: "  await freezer.store(base, { temp: " }, { text: '"-16C"', change: "add" }, { text: " });" }] },
  { old: null, cur: 5, type: "add", pieces: [{ text: "  if (!base.approved) return null;" }] },
  { old: 5, cur: 6, type: "ctx", pieces: [{ text: "  return base.gallons;" }] },
  { old: 6, cur: 7, type: "ctx", pieces: [{ text: "}" }] },
];
