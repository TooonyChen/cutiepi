import { mount, signal } from "nsh";
import { ChatComposer, type ChatEntry } from "../../components/ChatComposer";
import { PromptBar } from "../../components/PromptBar";
import * as data from "../../gallery/data";
import { Harness, log } from "./Log";

const messages = signal<ChatEntry[]>(data.conversation);
const model = signal("fast");

mount(() => (
  <Harness>
    <ChatComposer
      tabs={["Today", "Inbox"]}
      messages={messages()}
      placeholder="Ask anything"
      onSend={(text) => {
        log(`chat:${text}`);
        messages.set([...messages(), { role: "user", text }]);
      }}
      onTabChange={(tab) => log(`tab:${tab}`)}
    />
    <PromptBar
      labels={{ placeholder: "Write a message" }}
      sources={data.promptSources}
      commands={data.promptCommands}
      models={data.promptModels}
      model={model()}
      onModelChange={(key) => {
        model.set(key);
        log(`model:${key}`);
      }}
      onSend={(text) => log(`prompt:${text}`)}
    />
  </Harness>
));
