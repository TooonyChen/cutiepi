// The kit's gallery: every ported component with sample content for an AI
// assistant. This is the app entry (nsh.json "entry"), so `nsh run` and
// `nsh package` show it. The timelines here stand in for the scripted demos
// the original components run by themselves.

import type { JSX } from "nsh";
import { Scroll, Text, View, cleanup, colorScheme, setColorScheme, signal, token, mount } from "nsh";
import { ApprovalCard } from "./components/ApprovalCard";
import { Button } from "./components/Button";
import { ChatComposer, type ChatEntry } from "./components/ChatComposer";
import { LoadingState } from "./components/LoadingState";
import { PromptBar } from "./components/PromptBar";
import { SearchList } from "./components/SearchList";
import { Shimmer } from "./components/Shimmer";
import { SidebarNav } from "./components/SidebarNav";
import { StreamingText } from "./components/StreamingText";
import { StreamText } from "./components/StreamText";
import { TaskRows } from "./components/TaskRows";
import { ThinkingState } from "./components/ThinkingState";
import { ToolChips } from "./components/ToolChips";
import { AgentScreen } from "./components/AgentScreen";
import { AppShell } from "./components/AppShell";
import { ContextCards } from "./components/ContextCards";
import { ActivityList } from "./components/ActivityList";
import { AssistantMessage, AssistantText, Conversation, DateSeparator, UserMessage } from "./components/Conversation";
import { Icon } from "./components/Icon";
import { RecommendationCard } from "./components/RecommendationCard";
import { RecordsTable } from "./components/RecordsTable";
import { SidePanel } from "./components/SidePanel";
import * as data from "./gallery/data";
import { baseText, shadow } from "./theme/tokens";

/** Runs `steps` (delays in ms) once, then `onEnd`; returns the current step. */
function timeline(delays: number[], loop = false) {
  const stage = signal(0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    const delay = delays[stage()];
    if (delay === undefined) {
      if (!loop) return;
      stage.set(0);
      timer = setTimeout(next, 0);
      return;
    }
    timer = setTimeout(() => {
      stage.set(stage() + 1);
      next();
    }, delay);
  };
  next();
  cleanup(() => timer !== undefined && clearTimeout(timer));
  return {
    stage,
    restart: () => {
      if (timer !== undefined) clearTimeout(timer);
      stage.set(0);
      next();
    },
  };
}

function Section(props: {
  n: number;
  title: string;
  description: string;
  children: JSX.Element;
  event?: string;
  minHeight?: number;
  align?: "center" | "start";
  /** Span both columns on wide windows. */
  wide?: boolean;
}) {
  return (
    <View class={`min-w-0 flex-col gap-3 ${props.wide ? "xl:col-span-2" : ""}`}>
      <View class="flex-row flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1">
        <Text class="font-mono text-[11px] text-ink-3">{String(props.n).padStart(2, "0")}</Text>
        <Text class="text-[14px] font-semibold text-ink">{props.title}</Text>
        <Text class="text-[13px] text-ink-3">{props.description}</Text>
      </View>
      <View
        class={`rounded-window border border-line bg-canvas px-4 py-6 sm:px-8 ${
          props.align === "start" ? "items-center justify-start" : "items-center justify-center"
        }`}
        style={{ minHeight: props.minHeight ?? 300 }}
      >
        {props.children}
      </View>
      <Text class="px-1 font-mono text-[11px] text-ink-3">{props.event ? `event: ${props.event}` : " "}</Text>
    </View>
  );
}

function Swatch(props: { name: string; class: string }) {
  return (
    <View class="w-[72px] flex-col gap-1">
      <View class={`h-9 rounded-control ${shadow.hairline} ${props.class}`} />
      <Text class="font-mono text-[10px] text-ink-3">{props.name}</Text>
    </View>
  );
}

function Foundation() {
  const surfaces: [string, string][] = [
    ["page", "bg-page"],
    ["canvas", "bg-canvas"],
    ["surface", "bg-surface"],
    ["inset", "bg-inset"],
    ["hover", "bg-hover"],
    ["hover-2", "bg-hover-2"],
    ["field", "bg-field"],
    ["line", "bg-line"],
  ];
  const inks: [string, string][] = [
    ["ink", "bg-ink"],
    ["ink-2", "bg-ink-2"],
    ["ink-3", "bg-ink-3"],
    ["accent", "bg-accent"],
    ["accent-ink", "bg-accent-ink"],
    ["green", "bg-green"],
    ["orange", "bg-orange"],
    ["red", "bg-red"],
  ];
  const elevations: [string, string][] = [
    ["hairline", shadow.hairline],
    ["btn", shadow.btn],
    ["card", shadow.card],
    ["raised", shadow.raised],
    ["overlay", shadow.overlay],
  ];
  return (
    <View class="w-full max-w-[420px] flex-col gap-4">
      <View class="flex-row flex-wrap gap-2">
        {surfaces.map(([n, c]) => (
          <Swatch name={n} class={c} />
        ))}
      </View>
      <View class="flex-row flex-wrap gap-2">
        {inks.map(([n, c]) => (
          <Swatch name={n} class={c} />
        ))}
      </View>
      <View class="flex-row flex-wrap gap-3">
        {elevations.map(([n, c]) => (
          <View class={`h-12 w-[72px] items-center justify-center rounded-card bg-surface ${c}`}>
            <Text class="font-mono text-[10px] text-ink-3">{n}</Text>
          </View>
        ))}
      </View>
      <View class="flex-row flex-wrap items-end gap-3">
        {(["chip", "control", "card", "window"] as const).map((r) => (
          <View class="items-center gap-1">
            <View class={`size-10 rounded-${r} border border-line-strong bg-surface`} />
            <Text class="font-mono text-[10px] text-ink-3">{r}</Text>
          </View>
        ))}
        <View class="flex-col gap-0.5 pl-2">
          <Text class="text-[20px] font-semibold tracking-[-0.02em] text-ink">Inter 20 semibold</Text>
          <Text class="text-[14px] text-ink">Inter 14 body text</Text>
          <Text class="text-[12.5px] text-ink-2">Inter 12.5 secondary</Text>
          <Text class="font-mono text-[11.5px] text-ink-3">JetBrains Mono 11.5</Text>
        </View>
      </View>
    </View>
  );
}

function Buttons(props: { log: (e: string) => void }) {
  const variants = ["primary", "secondary", "ghost", "accent", "success", "quiet"] as const;
  return (
    <View class="flex-col items-center gap-4">
      {(["md", "sm", "xs"] as const).map((size) => (
        <View class="flex-row flex-wrap items-center justify-center gap-2">
          {variants.map((v) => (
            <Button variant={v} size={size} label={v[0]!.toUpperCase() + v.slice(1)} onPress={() => props.log(`onPress(${v}, ${size})`)} />
          ))}
        </View>
      ))}
      <View class="flex-row gap-2">
        <Button variant="primary" size="sm" label="Disabled" disabled />
        <Button variant="accent" size="sm" label="Disabled" disabled />
      </View>
    </View>
  );
}

function Atoms() {
  const run = signal(0);
  const text = () =>
    run() % 2 === 0
      ? "Moving the review to Thursday keeps it ahead of the release freeze."
      : "Done. Mia has the new invite, and your 3pm is free again.";
  return (
    <View class="w-full max-w-[380px] flex-col gap-5">
      <View class="flex-row items-center gap-3">
        <Shimmer class="text-[13px] font-medium" boxClass="self-center">
          Reading your calendar
        </Shimmer>
        <Shimmer class="text-[13px] font-medium" duration={1400} boxClass="self-center">
          Drafting a reply
        </Shimmer>
      </View>
      <View class="min-h-[44px]">
        <StreamText text={text()} class="text-[13px] leading-[21px]" />
      </View>
      <Button variant="secondary" size="xs" label="Stream again" class="self-start" onPress={() => run.set(run() + 1)} />
    </View>
  );
}

function Loaders() {
  return (
    <View class="flex-col items-start gap-5">
      <LoadingState label="Syncing mail" variant="drive" />
      <LoadingState label="Indexing notes" variant="dots" />
      <LoadingState label="Waiting on the calendar" variant="orbit" />
    </View>
  );
}

function Thinking(props: { log: (e: string) => void }) {
  // The original's stages: open, first rows, all rows, settle, close.
  const t = timeline([800, 600, 1800, 2600, 1600]);
  const manual = signal<boolean | null>(null);
  const stage = t.stage;
  return (
    <View class="w-full max-w-[380px] flex-col gap-6">
      <ThinkingState
        variant="steps"
        working={stage() < 3}
        activeLabel="Thinking"
        doneLabel="Thought for 4 seconds"
        rows={data.thinkingSteps}
        visibleRows={stage() < 2 ? 0 : stage() === 2 ? 2 : data.thinkingSteps.length}
        expanded={manual() ?? (stage() >= 1 && stage() < 4)}
        onExpandedChange={(e) => {
          manual.set(e);
          props.log(`onExpandedChange(${e})`);
        }}
      />
      <ThinkingState
        variant="coding"
        working={false}
        activeLabel="Running tools"
        doneLabel="Ran 3 tools"
        rows={data.codingTrace}
        defaultExpanded
        onRowPress={(row) => props.log(`onRowPress(${row.primary})`)}
      />
      <ThinkingState
        variant="search"
        working={false}
        activeLabel="Searching the web"
        doneLabel="Searched the web"
        query="dentist thursday opening hours"
        rows={data.searchTrace}
        moreLabel="+4 more"
        onRowPress={(row) => props.log(`onRowPress(${row.primary})`)}
      />
      <Button
        variant="secondary"
        size="xs"
        label="Replay"
        class="self-start"
        onPress={() => {
          manual.set(null);
          t.restart();
        }}
      />
    </View>
  );
}

function Streaming(props: { log: (e: string) => void }) {
  const words = data.reply.split(/(?<= )/);
  const count = signal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  const start = () => {
    if (timer !== undefined) clearInterval(timer);
    count.set(0);
    timer = setInterval(() => {
      if (count() >= words.length) {
        if (timer !== undefined) clearInterval(timer);
        return;
      }
      count.set(count() + 1);
    }, 55);
  };
  start();
  cleanup(() => timer !== undefined && clearInterval(timer));
  return (
    <View class="w-full max-w-[380px] flex-col gap-4">
      <StreamingText
        markdown={words.slice(0, count()).join("")}
        streaming={count() < words.length}
        sources={data.replySources}
        followUps={data.followUps}
        labels={{ sources: "3 sources" }}
        onAction={(a) => props.log(`onAction(${a})`)}
        onSourcePress={(s) => props.log(`onSourcePress(${s.domain})`)}
        onFollowUp={(text) => props.log(`onFollowUp(${text})`)}
      />
      <Button variant="secondary" size="xs" label="Stream again" class="self-start" onPress={start} />
    </View>
  );
}

function Chat(props: { log: (e: string) => void }) {
  const messages = signal<ChatEntry[]>(data.conversation);
  const timers: ReturnType<typeof setTimeout>[] = [];
  cleanup(() => timers.forEach(clearTimeout));
  const onSend = (text: string) => {
    props.log(`onSend(${text})`);
    messages.set([...messages(), { role: "user", text }]);
    const [first, second] = data.scriptedReplies;
    timers.push(setTimeout(() => first && messages.set([...messages(), first]), 900));
    timers.push(setTimeout(() => second && messages.set([...messages(), { ...second, resolving: true }]), 2300));
    timers.push(
      setTimeout(() => {
        const all = messages().slice();
        const last = all[all.length - 1];
        if (last && last.role === "agent") all[all.length - 1] = { ...last, resolving: false };
        messages.set(all);
      }, 3500),
    );
  };
  return (
    <ChatComposer
      tabs={["Today", "Inbox"]}
      messages={messages()}
      placeholder="Ask anything, or tag a note with @"
      onSend={onSend}
      onTabChange={(tab) => props.log(`onTabChange(${tab})`)}
      onAction={(a) => props.log(`onAction(${a})`)}
    />
  );
}

function Prompt(props: { log: (e: string) => void }) {
  const attachments = signal<string[]>(["agenda.pdf"]);
  const model = signal("fast");
  const listening = signal(false);
  const connected = signal(false);
  const variant = signal<"rounded" | "pill">("rounded");
  const sources = () => data.promptSources.map((s) => (s.key === "mail" ? { ...s, connected: connected() } : s));
  let listenTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => listenTimer !== undefined && clearTimeout(listenTimer));
  return (
    <View class="w-full max-w-[420px] flex-col justify-end gap-4" style={{ minHeight: 300 }}>
      <PromptBar
        variant={variant()}
        attachments={attachments()}
        onRemoveAttachment={(i) => attachments.set(attachments().filter((_, j) => j !== i))}
        onAttach={() => attachments.set([...attachments(), ["receipt.png", "notes.txt", "trip.ics"][attachments().length % 3]!])}
        sources={sources()}
        commands={data.promptCommands}
        onConnect={(key) => {
          connected.set(!connected());
          props.log(`onConnect(${key})`);
        }}
        models={data.promptModels}
        model={model()}
        onModelChange={(key) => {
          model.set(key);
          props.log(`onModelChange(${key})`);
        }}
        listening={listening()}
        onDictationToggle={() => {
          listening.set(!listening());
          if (listening()) listenTimer = setTimeout(() => listening.set(false), 2200);
        }}
        onSend={(text) => {
          props.log(`onSend(${text})`);
          attachments.set([]);
        }}
      />
      <View class="flex-row justify-center gap-1">
        {(["rounded", "pill"] as const).map((v) => (
          <Button
            variant={variant() === v ? "secondary" : "quiet"}
            size="xs"
            label={v === "rounded" ? "Rounded" : "Pill"}
            onPress={() => variant.set(v)}
          />
        ))}
      </View>
    </View>
  );
}

function Tasks(props: { log: (e: string) => void }) {
  const variant = signal<"capsules" | "list">("capsules");
  const rows = signal(data.tasks);
  return (
    <View class="w-full max-w-[440px] flex-col items-center gap-4">
      <TaskRows
        rows={rows()}
        variant={variant()}
        onSelect={(key) => props.log(`onSelect(${key})`)}
        onRetry={(key) => {
          props.log(`onRetry(${key})`);
          rows.set(rows().map((r) => (r.key === key ? { ...r, status: "running" as const } : r)));
        }}
      />
      <View class="flex-row gap-1">
        {(["capsules", "list"] as const).map((v) => (
          <Button
            variant={variant() === v ? "secondary" : "quiet"}
            size="xs"
            label={v === "capsules" ? "Capsules" : "List"}
            onPress={() => variant.set(v)}
          />
        ))}
      </View>
    </View>
  );
}


/** A stand-in for the live screen the host will supply: a desktop with a window. */
function FakeScreen() {
  return (
    <View class="absolute inset-0 bg-[linear-gradient(135deg,#ff5f6d_0%,#ffc371_45%,#5b8def_100%)]">
      <View class="absolute left-[12%] top-[14%] h-[70%] w-[64%] overflow-hidden rounded-[6px] bg-white shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
        <View class="h-[10%] flex-row items-center gap-1 bg-[#eef0f3] px-1.5">
          <View class="size-1.5 rounded-full bg-[#ff5f57]" />
          <View class="size-1.5 rounded-full bg-[#febc2e]" />
          <View class="size-1.5 rounded-full bg-[#28c840]" />
        </View>
        <View class="flex-1 flex-row gap-2 p-2">
          <View class="w-[28%] gap-1">
            {[0, 1, 2, 3, 4].map(() => (
              <View class="h-1.5 rounded-full bg-[#dfe3e8]" />
            ))}
          </View>
          <View class="flex-1 gap-1.5">
            <View class="h-2.5 w-[60%] rounded-full bg-[#c9d6f5]" />
            <View class="h-8 rounded-[4px] bg-[#f1f3f6]" />
            <View class="h-1.5 w-[80%] rounded-full bg-[#dfe3e8]" />
            <View class="h-1.5 w-[70%] rounded-full bg-[#dfe3e8]" />
            <View class="mt-1 h-3 w-[30%] rounded-full bg-[#2b7fff]" />
          </View>
        </View>
      </View>
    </View>
  );
}

function ShellSidebar(props: { log: (e: string) => void }) {
  return (
    <SidebarNav
      fill
      workspace={{ name: "cutiepi", monogram: "C" }}
      workspaceMenu={data.sidebarMenu}
      navItems={data.sidebarNav}
      activeNav="home"
      onNavigate={(key) => props.log(`onNavigate(${key})`)}
      groupRows={data.scheduled}
      onPick={(id) => props.log(`onPick(${id})`)}
      labels={{ group: "Scheduled", footer: "Settings" }}
    />
  );
}

function Reply(props: { log: (e: string) => void }) {
  return (
    <PromptBar
      tall
      labels={{ placeholder: "Reply" }}
      models={data.promptModels}
      model="fast"
      onSend={(text) => props.log(`onSend(${text})`)}
    />
  );
}

const SHELL_ACTIONS = (pane: "browser" | "activity" | "memory") => [
  { key: "browser", glyph: "browser" as const, label: "Open the browser pane", active: pane === "browser" },
  { key: "activity", glyph: "activity" as const, label: "Open the activity pane", active: pane === "activity" },
  { key: "menu", glyph: "ellipsis" as const, label: "Menu" },
];

function Shell(props: {
  pane: "browser" | "activity" | "memory";
  status: string;
  panel: JSX.Element;
  children: JSX.Element;
  log: (e: string) => void;
}) {
  return (
    <AppShell
      sidebar={<ShellSidebar log={props.log} />}
      title="Cutie"
      status={props.status}
      actions={SHELL_ACTIONS(props.pane)}
      onAction={(key) => props.log(`onAction(${key})`)}
      panel={props.panel}
    >
      <Conversation composer={<Reply log={props.log} />}>{props.children}</Conversation>
    </AppShell>
  );
}

function LayoutAgent(props: { log: (e: string) => void }) {
  const owner = signal<"agent" | "you">("agent");
  return (
    <Shell
      pane="browser"
      status="Using the browser"
      log={props.log}
      panel={
        <SidePanel title="Browser" controls onClose={() => props.log("onClose(panel)")}>
          <AgentScreen
            caption="The assistant's browser"
            control={{
              owner: owner(),
              label: owner() === "agent" ? "The assistant has control" : "You have control",
              action: owner() === "agent" ? "Take over" : "Hand back",
              onToggle: () => {
                owner.set(owner() === "agent" ? "you" : "agent");
                props.log(`onToggle(${owner()})`);
              },
            }}
            onOpen={() => props.log("onOpen(screen)")}
          >
            <FakeScreen />
          </AgentScreen>
        </SidePanel>
      }
    >
      <DateSeparator label="Yesterday" />
      <UserMessage text="Remind me to book the dentist" />
      <AssistantMessage>
        <AssistantText>Noted. I will bring it up tomorrow morning.</AssistantText>
      </AssistantMessage>
      <DateSeparator label="Today" />
      <UserMessage text="Book the dentist for Thursday" />
      <AssistantMessage>
        <AssistantText lead>
          Opening the clinic's booking page. You can watch it work in the panel on the right, or take over.
        </AssistantText>
        <ThinkingState
          working={false}
          activeLabel="Booking"
          doneLabel="Booked the appointment"
          icon={<Icon glyph="globe" size={16} />}
          rows={[
            { primary: "Opening the clinic's booking page" },
            { primary: "Finding a Thursday slot", secondary: "4 free" },
            { primary: "Filling in your details" },
            { primary: "Confirming the booking", secondary: "email sent" },
          ]}
        />
        <AssistantText>
          Done: you are booked with Dr. Patel on Thursday at 16:20. The clinic sent a confirmation to your inbox, and I added it to your
          calendar with a 20 minute travel buffer.
        </AssistantText>
      </AssistantMessage>
    </Shell>
  );
}

function LayoutActivity(props: { log: (e: string) => void }) {
  return (
    <Shell
      pane="activity"
      status="Working on 1 task"
      log={props.log}
      panel={
        <SidePanel title="Activity" controls>
          <ActivityList sections={data.activity} onSelect={(key) => props.log(`onSelect(${key})`)} />
        </SidePanel>
      }
    >
      <DateSeparator label="Today" />
      <UserMessage text="What needs my attention today?" />
      <AssistantMessage>
        <AssistantText lead>
          Three things are time-sensitive. I put them in the activity pane, ordered by how soon they bite, and there is one call worth
          making first.
        </AssistantText>
        <RecommendationCard
          options={data.recommendation}
          labels={{ title: "Want me to move the design review?" }}
          onAccept={(key) => props.log(`onAccept(${key})`)}
          onSelect={(key) => props.log(`onSelect(${key})`)}
        />
      </AssistantMessage>
    </Shell>
  );
}

function LayoutMemory(props: { log: (e: string) => void }) {
  return (
    <Shell
      pane="memory"
      status="Idle"
      log={props.log}
      panel={
        <SidePanel title="Memory" controls>
          <ContextCards
            header="Remembered"
            count="12"
            chunks={data.contextChunks}
            onSourcePress={(c) => props.log(`onSourcePress(${c.source})`)}
          />
        </SidePanel>
      }
    >
      <DateSeparator label="Today" />
      <UserMessage text="When is the release freeze again?" />
      <AssistantMessage>
        <AssistantText>
          Friday at 18:00. Design sign-off has to land before then; the two notes I used are in the memory pane.
        </AssistantText>
        <ThinkingState
          working={false}
          activeLabel="Searching memory"
          doneLabel="Read 2 notes"
          icon={<Icon glyph="layers" size={16} />}
          rows={[
            { primary: "Release freeze rule", secondary: "Release Plan.pdf" },
            { primary: "Attendee availability", secondary: "Calendars Export.csv" },
          ]}
        />
      </AssistantMessage>
    </Shell>
  );
}

function LayoutFrame(props: { n: number; title: string; description: string; children: JSX.Element; event?: string }) {
  return (
    <View class="min-w-0 flex-col gap-3 xl:col-span-2">
      <View class="flex-row flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1">
        <Text class="font-mono text-[11px] text-ink-3">{String(props.n).padStart(2, "0")}</Text>
        <Text class="text-[14px] font-semibold text-ink">{props.title}</Text>
        <Text class="text-[13px] text-ink-3">{props.description}</Text>
      </View>
      <View class="h-[760px] flex-col overflow-hidden rounded-window border border-line-strong">{props.children}</View>
      <Text class="px-1 font-mono text-[11px] text-ink-3">{props.event ? `event: ${props.event}` : " "}</Text>
    </View>
  );
}

function Appearance() {
  const mode = signal<"system" | "light" | "dark">("system");
  return (
    <View class="flex-row gap-1">
      {(["system", "light", "dark"] as const).map((m) => (
        <Button
          variant={mode() === m ? "secondary" : "quiet"}
          size="xs"
          label={m[0]!.toUpperCase() + m.slice(1)}
          onPress={() => {
            mode.set(m);
            setColorScheme(m);
          }}
        />
      ))}
    </View>
  );
}

function Gallery() {
  const events = signal<Record<string, string>>({});
  const logger = (section: string) => (e: string) => events.set({ ...events(), [section]: e });
  const activeRecent = signal<string | null>("inbox");
  const activeNav = signal("home");
  const stripes = () =>
    `repeating-linear-gradient(-45deg, transparent 0 7px, ${token("stripe")} 7px 8px)`;

  return (
    <Scroll
      class={`flex-1 bg-stripe-bg ${baseText}`}
      style={{ backgroundImage: stripes() }}
      contentClass="items-center px-4 pb-16 pt-[calc(env(safe-area-inset-top)+24px)] sm:px-8"
    >
      <View class="w-full max-w-[1200px] flex-col gap-8">
        <View class="flex-row flex-wrap items-end justify-between gap-3 px-1">
          <View class="flex-col gap-1">
            <Text class="text-[22px] font-semibold tracking-[-0.02em] text-ink">cutiepi UI kit</Text>
            <Text class="text-[13px] text-ink-2">
              Beautiful UI components ported to NSH: tokens, conversation, work in progress and navigation.
            </Text>
          </View>
          <View class="flex-row items-center gap-2">
            <Text class="font-mono text-[11px] text-ink-3">{colorScheme()}</Text>
            <Appearance />
          </View>
        </View>

        <View class="grid grid-cols-1 gap-x-8 gap-y-6 xl:grid-cols-2">
          <Section n={1} title="Foundation" description="Tokens: surfaces, ink, accents, elevation, radii, type.">
            <Foundation />
          </Section>
          <Section n={2} title="Button" description="Pill buttons in six variants and three sizes." event={events().button}>
            <Buttons log={logger("button")} />
          </Section>
          <Section n={3} title="Shimmer and Stream Text" description="Working labels and a fast character stream.">
            <Atoms />
          </Section>
          <Section n={4} title="Loading State" description="Pixel-grid loaders with shimmer and elapsed time.">
            <Loaders />
          </Section>
          <Section n={5} title="Thinking" description="Expandable traces: steps, coding, search." event={events().thinking} align="start">
            <Thinking log={logger("thinking")} />
          </Section>
          <Section n={6} title="Streaming Text" description="Streamed Markdown with inline sources, actions, follow-ups." event={events().streaming}>
            <Streaming log={logger("streaming")} />
          </Section>
          <Section n={7} title="Chat" description="Tabbed chat panel with reasoning replies and a composer." event={events().chat}>
            <Chat log={logger("chat")} />
          </Section>
          <Section n={8} title="Prompt Bar" description="Composer with @ sources, / commands, model picker, dictation." event={events().prompt} minHeight={420}>
            <Prompt log={logger("prompt")} />
          </Section>
          <Section n={9} title="Task Rows" description="Live task status: completed, running, failed." event={events().tasks}>
            <Tasks log={logger("tasks")} />
          </Section>
          <Section n={10} title="Approval Card" description="Questions the assistant asks before acting." event={events().approval}>
            <ApprovalCard
              questions={data.approvalQuestions}
              onSubmit={(answers) => logger("approval")(`onSubmit(${JSON.stringify(answers.map((a) => a.selected))})`)}
              onAnswerChange={(i, a) => logger("approval")(`onAnswerChange(${i}, [${a.selected.join(",")}])`)}
              onDismiss={() => logger("approval")("onDismiss()")}
            />
          </Section>
          <Section n={11} title="Tool Chips" description="Tool calls and file edits as compact chips." event={events().tools}>
            <ToolChips
              steps={data.toolSteps}
              diffs={data.toolDiffs}
              diffLines={data.toolDiffLines}
              labels={{ header: "4 tool calls, 1 message", more: "+1 more" }}
              onToggleRow={(label, open) => logger("tools")(`onToggleRow(${label}, ${open})`)}
              onDiffPress={(file) => logger("tools")(`onDiffPress(${file})`)}
            />
          </Section>
          <Section n={12} title="Search" description="Command search with live filtering and an empty state." event={events().search}>
            <SearchList
              items={data.searchItems}
              labels={{
                placeholder: "Search actions…",
                ariaLabel: "Search actions",
                emptyTitle: "No results found",
                emptyHint: "Adjust your search to try again",
              }}
              onSelect={(item) => logger("search")(`onSelect(${item})`)}
            />
          </Section>
          <Section n={13} title="Sidebar Nav" description="Workspace switcher, navigation and a searchable group of rows." event={events().sidebar} minHeight={660}>
            <SidebarNav
              workspace={{ name: "cutiepi", monogram: "C" }}
              workspaceMenu={data.sidebarMenu}
              onWorkspaceAction={(key) => logger("sidebar")(`onWorkspaceAction(${key})`)}
              navItems={data.sidebarNav}
              activeNav={activeNav()}
              onNavigate={(key) => {
                activeNav.set(key);
                activeRecent.set(null);
                logger("sidebar")(`onNavigate(${key})`);
              }}
              groupRows={data.scheduled}
              activeRow={activeRecent()}
              labels={{ group: "Scheduled", footer: "Settings" }}
              onPick={(id) => {
                activeRecent.set(id);
                activeNav.set("");
                logger("sidebar")(`onPick(${id})`);
              }}
              onFooterPress={() => logger("sidebar")("onFooterPress()")}
            />
          </Section>
          <Section n={14} title="Recommendation Card" description="A proposal with a signal meter, alternatives and an action." event={events().reco}>
            <RecommendationCard
              options={data.recommendation}
              labels={{ title: "Want me to move the design review?" }}
              onAccept={(key) => logger("reco")(`onAccept(${key})`)}
              onSelect={(key) => logger("reco")(`onSelect(${key})`)}
            />
          </Section>
          <Section n={15} title="Context Cards" description="Retrieved chunks with their sources." event={events().context}>
            <ContextCards
              header="All sources"
              count="12"
              chunks={data.contextChunks}
              onSourcePress={(c) => logger("context")(`onSourcePress(${c.source})`)}
            />
          </Section>
          <Section n={16} title="Agent Screen" description="The agent's screen in a frame; the picture is a slot for a live view." event={events().screen}>
            <AgentScreen caption="Browser agent's screen" onOpen={() => logger("screen")("onOpen()")}>
              <FakeScreen />
            </AgentScreen>
          </Section>
          <Section n={17} wide title="Records Table" description="Records grid with tags, status dots, a footer and views." event={events().records}>
            <RecordsTable
              rows={data.records}
              tagColors={data.tagColors}
              labels={{ company: "Name" }}
              views={data.recordViews}
              activeView="main"
              onRowPress={(id) => logger("records")(`onRowPress(${id})`)}
              onSelectionChange={(ids) => logger("records")(`onSelectionChange(${ids.join(",")})`)}
            />
          </Section>
          <LayoutFrame n={18} title="Shell: browser" description="The one thread, with the assistant's browser and who has control in the side panel." event={events().layoutA}>
            <LayoutAgent log={logger("layoutA")} />
          </LayoutFrame>
          <LayoutFrame n={19} title="Shell: activity" description="A recommendation inline; working on, keeping an eye on and finished in the side panel." event={events().layoutB}>
            <LayoutActivity log={logger("layoutB")} />
          </LayoutFrame>
          <LayoutFrame n={20} title="Shell: memory" description="A reply with its status line; memory cards in the side panel." event={events().layoutC}>
            <LayoutMemory log={logger("layoutC")} />
          </LayoutFrame>
        </View>
      </View>
    </Scroll>
  );
}

mount(Gallery);
