// M8 spike. Throwaway code, not production. Measures what docs/pi-facts.md says about
// changing a session's model while it lives, against the local fake model server.
// Run: bun run spike/model-switch.ts

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModel, providerConfig } from "../src/model.ts";
import { createSession } from "../src/session-factory.ts";
import { startFakeLlm, systemPromptOf } from "../test/support/fake-llm.ts";

const llm = startFakeLlm();
const dir = mkdtempSync(join(tmpdir(), "cutiepi-model-switch-"));
const piAgentDir = join(dir, "pi-agent");
const sessionsDir = join(dir, "sessions");
const config = (id: string, apiKey: string) => ({ baseUrl: `${llm.url}/v1`, apiKey, id, contextWindow: 1000, maxTokens: 100 });

const handle = await createModel(config("model-a", "key-A"), piAgentDir);
const session = await createSession({ model: handle, piAgentDir, sessionsDir }, { cwd: join(dir, "cwd"), systemPrompt: "SYS", tools: [], contextFiles: false });
console.log("1. session.modelRuntime is the runtime it was created with:", session.modelRuntime === handle.modelRuntime);
await session.prompt("one", { expandPromptTemplates: false });

// Swap in place: a new provider name on the session's own runtime, then setModel.
session.modelRuntime.registerProvider("cutiepi-1", providerConfig(config("model-b", "key-B")));
await session.setModel(session.modelRuntime.getModel("cutiepi-1", "model-b")!);
session.modelRuntime.unregisterProvider("cutiepi");
console.log("2. session.model after setModel:", session.model?.provider, session.model?.id);
await session.prompt("two", { expandPromptTemplates: false });
for (const request of llm.requests) {
	console.log(`   request ${request.seq}: model=${request.body.model} auth=${request.authorization} messages=${(request.body.messages as unknown[]).length}`);
	console.log(`     system prompt: ${JSON.stringify(systemPromptOf(request))}`);
}

// A model object from another runtime is refused: setModel checks auth on the session's own runtime.
const other = await createModel(config("model-c", "key-C"), piAgentDir, "elsewhere");
await session.setModel(other.model).then(
	() => console.log("3. a model from another runtime: accepted"),
	(error: unknown) => console.log("3. a model from another runtime: refused:", (error as Error).message),
);

// Re-registering the provider name a session is using changes that session's key at once.
session.modelRuntime.registerProvider("cutiepi-1", providerConfig(config("model-b", "key-D")));
await session.prompt("three", { expandPromptTemplates: false });
console.log("4. after re-registering the same provider name, the next request carries:", llm.requests.at(-1)?.authorization);

session.dispose();
await llm.stop();
rmSync(dir, { recursive: true, force: true });
