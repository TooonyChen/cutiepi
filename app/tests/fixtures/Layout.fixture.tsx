import { mount } from "nsh";
import { AgentScreen } from "../../components/AgentScreen";
import { AppShell } from "../../components/AppShell";
import { ContextCards } from "../../components/ContextCards";
import { ActivityList } from "../../components/ActivityList";
import { AssistantMessage, AssistantText, Conversation, DateSeparator, UserMessage } from "../../components/Conversation";
import { RecommendationCard } from "../../components/RecommendationCard";
import { RecordsTable } from "../../components/RecordsTable";
import { SidePanel } from "../../components/SidePanel";
import { SidebarNav } from "../../components/SidebarNav";
import { Text, View, signal } from "nsh";
import * as data from "../../gallery/data";
import { Harness, log } from "./Log";

const owner = signal<"agent" | "you">("agent");

mount(() => (
  <Harness>
    <View class="h-[700px]">
      <AppShell
        sidebar={
          <SidebarNav fill workspace={{ name: "cutiepi", monogram: "C" }} navItems={data.sidebarNav} groupRows={data.scheduled} />
        }
        title="Cutie"
        status="Using the browser"
        actions={[
          { key: "browser", glyph: "browser", label: "Open the browser pane", active: true },
          { key: "activity", glyph: "activity", label: "Open the activity pane" },
          { key: "menu", glyph: "ellipsis", label: "Menu" },
        ]}
        onAction={(key) => log(`action:${key}`)}
        panel={
          <SidePanel title="Agent" controls onClose={() => log("panelClose")}>
            <AgentScreen
              caption="Browser agent's screen"
              onOpen={() => log("open")}
              control={{ owner: owner(), label: owner() === "agent" ? "The assistant has control" : "You have control", action: owner() === "agent" ? "Take over" : "Hand back", onToggle: () => { owner.set(owner() === "agent" ? "you" : "agent"); log(`control:${owner()}`); } }}
            >
              <Text>live view</Text>
            </AgentScreen>
            <ActivityList sections={data.activity} onSelect={(key) => log(`activity:${key}`)} />
            <ContextCards header="All sources" count="2" chunks={data.contextChunks} onSourcePress={(c) => log(`source:${c.source}`)} />
          </SidePanel>
        }
      >
        <Conversation>
          <DateSeparator label="Today" />
          <UserMessage text="Book the dentist for Thursday" />
          <AssistantMessage>
            <AssistantText>All booked.</AssistantText>
            <RecommendationCard
              options={data.recommendation}
              labels={{ title: "Want me to move the design review?" }}
              onAccept={(key) => log(`accept:${key}`)}
              onSelect={(key) => log(`select:${key}`)}
            />
          </AssistantMessage>
        </Conversation>
      </AppShell>
    </View>
    <View class="h-[420px]">
      <RecordsTable
        rows={data.records.slice(0, 5)}
        tagColors={data.tagColors}
        views={data.recordViews}
        activeView="main"
        onViewChange={(key) => log(`view:${key}`)}
        onRowPress={(id) => log(`row:${id}`)}
        onSelectionChange={(ids) => log(`selection:${ids.join(",")}`)}
      />
    </View>
  </Harness>
));
