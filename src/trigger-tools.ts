// The trigger tools of the front session, as one Pi extension: set up, list and
// remove scheduled work. Webhooks are set up in the triggers file, not here,
// because their secret should not pass through a model.

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { localTime, type TriggerRunner } from "./triggers.ts";

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: {} });

/** `getRunner` is called when a tool runs: the runner is created after the first front session. */
export function createTriggerTools(getRunner: () => TriggerRunner, now: () => Date = () => new Date()): ExtensionFactory {
	return (pi) => {
		pi.registerTool({
			name: "triggers",
			label: "List triggers",
			description: "Show the current local date and time, and every trigger: its schedule, its brief and how often it has run.",
			parameters: Type.Object({}),
			async execute() {
				const lines = getRunner().list().map((trigger) => {
					const when = trigger.kind === "webhook" ? "webhook" : `${trigger.kind} ${trigger.schedule ?? ""}`;
					return `- ${trigger.name} (${when}), started ${trigger.fired} times, dropped ${trigger.dropped}: ${trigger.brief}`;
				});
				return text(`now: ${localTime(now())}\n\n${lines.length > 0 ? lines.join("\n") : "(no triggers)"}`);
			},
		});

		pi.registerTool({
			name: "trigger_set",
			label: "Set a trigger",
			description:
				"Schedule background work: a new background session is started with the brief every time the trigger fires, and its result comes back to you. Give either cron (repeating) or at (once). A trigger with the same name is replaced. Call triggers first when you need the current date and time.",
			parameters: Type.Object({
				name: Type.String({ description: "Short name: lowercase letters, digits and hyphens, for example morning-check." }),
				cron: Type.Optional(
					Type.String({ description: 'Repeating schedule in local time, five fields: minute hour day month weekday. "0 9 * * *" is every day at 09:00.' }),
				),
				at: Type.Optional(Type.String({ description: "One moment in local time, for example 2026-12-13T09:00. The trigger is removed after it fires." })),
				brief: Type.String({
					description: "What the background session should do each time. It must stand on its own: the session knows nothing about this conversation.",
				}),
				min_interval_minutes: Type.Optional(Type.Number({ description: "Firings closer together than this are dropped. Defaults to 0: the schedule decides." })),
			}),
			async execute(_toolCallId, params) {
				if ((params.cron ? 1 : 0) + (params.at ? 1 : 0) !== 1) throw new Error("Give exactly one of cron and at.");
				const trigger = getRunner().set({
					name: params.name,
					kind: params.cron ? "cron" : "at",
					schedule: (params.cron ?? params.at) as string,
					brief: params.brief,
					...(params.min_interval_minutes !== undefined ? { minIntervalS: Math.round(params.min_interval_minutes * 60) } : {}),
				});
				return text(`Saved trigger ${trigger.name} (${trigger.kind} ${trigger.schedule ?? ""}). It is now ${localTime(now())}.`);
			},
		});

		pi.registerTool({
			name: "trigger_remove",
			label: "Remove a trigger",
			description: "Remove a trigger by name. Work it already started keeps running.",
			parameters: Type.Object({ name: Type.String() }),
			async execute(_toolCallId, params) {
				return text(getRunner().remove(params.name) ? `Removed trigger ${params.name}.` : `There is no trigger named ${params.name}.`);
			},
		});
	};
}

export const TRIGGER_TOOLS = ["triggers", "trigger_set", "trigger_remove"];
