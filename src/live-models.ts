// The models sessions run on, changeable while the daemon runs. Every session gets a
// model runtime of its own, so a change touches one session at a time: sessions
// created later start on the new model, and the front session is switched in place
// between two turns (Pi's setModel; measured in docs/pi-facts.md).

import { createHash } from "node:crypto";
import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelConfig } from "./config.ts";
import type { ModelSlot } from "./settings.ts";
import { BACKGROUND_PROVIDER_ID, CHECKER_PROVIDER_ID, createModel, type ModelHandle, PROVIDER_ID, providerConfig, thinkingLevelOf } from "./model.ts";

/**
 * Stands in while no model is configured, so a session can exist and Pi does not pick a
 * model of its own from the environment. The `.invalid` domain never resolves, so a
 * request on it reaches nobody. The daemon does not prompt a session while it is in use.
 */
export const PLACEHOLDER_MODEL: ModelConfig = {
	baseUrl: "http://unconfigured.invalid/v1",
	apiKey: "unconfigured",
	id: "unconfigured",
	contextWindow: 128_000,
	maxTokens: 1024,
};

const fingerprint = (config: ModelConfig) => createHash("sha256").update(JSON.stringify(config)).digest("hex");

export class LiveModels {
	private main: ModelConfig | undefined;
	private background: ModelConfig | undefined;
	private checker: ModelConfig | undefined;
	/** Which model each runtime was last given. */
	private readonly given = new WeakMap<ModelRuntime, string>();
	private generation = 0;
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private readonly piAgentDir: string) {}

	/** `background` undefined: background sessions run on the main model. `checker` undefined: checks run on the background model. */
	set(main: ModelConfig | undefined, background: ModelConfig | undefined, checker?: ModelConfig): void {
		this.main = main;
		this.background = background;
		this.checker = checker;
	}

	/** A main model is configured. */
	get ready(): boolean {
		return this.main !== undefined;
	}

	/** The model a kind of session runs on: the checker falls back to the background model, which falls back to the main model. */
	private resolve(which: ModelSlot): { config: ModelConfig; provider: string } {
		if (which === "checker" && this.checker) return { config: this.checker, provider: CHECKER_PROVIDER_ID };
		if (which !== "main" && this.background) return { config: this.background, provider: BACKGROUND_PROVIDER_ID };
		return { config: this.main ?? PLACEHOLDER_MODEL, provider: PROVIDER_ID };
	}

	private target(which: ModelSlot): ModelConfig {
		return this.resolve(which).config;
	}

	/** The model for a new session, on a runtime of its own. A session keeps it until it ends (the front session is moved by sync). */
	async create(which: ModelSlot): Promise<ModelHandle> {
		const { config, provider } = this.resolve(which);
		const handle = await createModel(config, this.piAgentDir, provider);
		this.given.set(handle.modelRuntime, fingerprint(config));
		return handle;
	}

	/** The session does not run on the main model as it is configured now. */
	behind(session: AgentSession): boolean {
		return this.given.get(session.modelRuntime) !== fingerprint(this.target("main"));
	}

	/**
	 * Moves a session created with create("main") to the main model as it is now. Only
	 * between turns: a session in the middle of one is left alone and returns false, and
	 * the caller tries again once the turn is over. Calls run one after another.
	 */
	sync(session: AgentSession): Promise<boolean> {
		const job = this.queue.then(() => this.syncNow(session));
		this.queue = job.catch(() => undefined);
		return job;
	}

	private async syncNow(session: AgentSession): Promise<boolean> {
		if (!this.behind(session) || session.isStreaming) return false;
		const config = this.target("main");
		const runtime = session.modelRuntime;
		// A new provider name for each change: the old registration stays as it was until the
		// session has moved, so a turn that started in between still reaches the model it started on.
		const provider = `${PROVIDER_ID}-${++this.generation}`;
		runtime.registerProvider(provider, providerConfig(config));
		const model = runtime.getModel(provider, config.id);
		if (!model) throw new Error(`model "${config.id}" could not be registered`);
		const previous = session.model?.provider;
		await session.setModel(model);
		// setModel keeps the level the session had, clamped to the new model. The effort in the
		// settings is set explicitly, so a change of effort alone also reaches the session.
		session.setThinkingLevel(thinkingLevelOf(config));
		if (previous && previous !== provider) runtime.unregisterProvider(previous);
		this.given.set(runtime, fingerprint(config));
		return true;
	}
}
