import { Text, View, mount, signal } from "nsh";
import { ActivityList } from "../../components/ActivityList";
import { AgentScreen } from "../../components/AgentScreen";
import { AppShell } from "../../components/AppShell";
import { ContextCards } from "../../components/ContextCards";
import { AssistantMessage, AssistantText, Conversation, DateSeparator, UserMessage } from "../../components/Conversation";
import { RecommendationCard } from "../../components/RecommendationCard";
import { RecordsTable } from "../../components/RecordsTable";
import { SidebarNav } from "../../components/SidebarNav";
import * as data from "../../gallery/data";
import { Harness, log } from "./Log";

const owner = signal<"agent" | "you">("agent");

mount(() => (
  <Harness>
    <View class="h-[900px]">
      <AppShell
        sidebar={
          <SidebarNav fill workspace={{ name: "cutiepi", monogram: "C" }} navItems={data.sidebarNav} groupRows={data.scheduled} onNavigate={(k) => log(`nav:${k}`)} />
        }
        title="Cutie"
        status="Using the browser"
        actions={[{ key: "more", glyph: "ellipsis", label: "More" }]}
        onAction={(key) => log(`action:${key}`)}
      >
        <Conversation>
          <DateSeparator label="Today" />
          <UserMessage text="Book the dentist for Thursday" />
          <AssistantMessage>
            <AssistantText>All booked.</AssistantText>
            <AgentScreen
              caption="Browser agent's screen"
              controlLabel={owner() === "agent" ? "The assistant has control" : "You have control"}
              action={owner() === "agent" ? "Take over" : "Hand back"}
              expandLabel="Expand"
              onExpand={() => log("expand")}
              onAction={() => {
                owner.set(owner() === "agent" ? "you" : "agent");
                log(`control:${owner()}`);
              }}
            >
              <Text>live view</Text>
            </AgentScreen>
            <RecommendationCard
              options={data.recommendation}
              labels={{ title: "Want me to move the design review?" }}
              onAccept={(key) => log(`accept:${key}`)}
              onSelect={(key) => log(`select:${key}`)}
            />
            <ActivityList sections={data.activity} onSelect={(key) => log(`activity:${key}`)} />
            <ContextCards header="All sources" count="2" chunks={data.contextChunks} onSourcePress={(c) => log(`source:${c.source}`)} />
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
