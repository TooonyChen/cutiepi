// The trigger tools of the front session, as one Pi extension: set up, list and
// remove scheduled work. Webhooks are set up in the triggers file, not here,
// because their secret should not pass through a model.

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { IANA_TIMEZONE_HINT, namedTimezone } from "./timezone.ts";
import { localTime, TITLE_MAX_CHARS, type TriggerRunner } from "./triggers.ts";

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: {} });

/** `getRunner` is called when a tool runs: the runner is created after the first front session. */
export function createTriggerTools(
	getRunner: () => TriggerRunner,
	now: () => Date = () => new Date(),
	browserTimezone: () => string | undefined = () => undefined,
): ExtensionFactory {
	const clock = (timezone: string | undefined) => localTime(now(), timezone) + (timezone ? "" : " [daemon clock]");
	return (pi) => {
		pi.registerTool({
			name: "triggers",
			label: "List triggers",
			description: "Show the current local date and time, and every trigger: its title, schedule, timezone, next recurring run, brief and how often it has run.",
			parameters: Type.Object({
				timezone: Type.Optional(Type.String({ description: "A named IANA zone only if the person asks for a different clock. Otherwise use the initiating device zone when available." })),
			}),
			async execute(_toolCallId, params) {
				const timezone = params.timezone === undefined ? browserTimezone() : namedTimezone(params.timezone);
				if (params.timezone !== undefined && !timezone) throw new Error(IANA_TIMEZONE_HINT);
				const runner = getRunner();
				const lines = runner.list().map((trigger) => {
					const when = trigger.kind === "webhook" ? "webhook" : `${trigger.kind} ${trigger.schedule ?? ""}`;
					const title = trigger.title ? ` "${trigger.title}"` : " (no title)";
					const zone = trigger.timezone ? ` in ${trigger.timezone}` : "";
					const next = trigger.kind === "cron" ? runner.nextRunAt(trigger.name) : undefined;
					return `- ${trigger.name}${title} (${when}${zone})${next ? `, next ${next}` : ""}, started ${trigger.fired} times, dropped ${trigger.dropped}: ${trigger.brief}`;
				});
				return text(`now: ${clock(timezone)}\n\n${lines.length > 0 ? lines.join("\n") : "(no triggers)"}`);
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
					Type.String({ description: 'Repeating schedule in the trigger’s timezone. Five fields: minute hour day month weekday. "0 9 * * *" is every day at 09:00.' }),
				),
				timezone: Type.Optional(Type.Union([Type.String(), Type.Null()], {
					description: "Cron only. Set a named IANA zone or UTC when explicitly requested; use null for daemon local time. Omit to keep an existing cron's clock or use the initiating device for a new cron.",
				})),
				at: Type.Optional(Type.String({ description: "One ISO 8601 instant. Include UTC or the offset valid on that date if not daemon local time. A timestamp without offset uses the daemon clock. Removed after it fires." })),
				brief: Type.String({
					description: "What the background session should do each time. It must stand on its own: the session knows nothing about this conversation.",
				}),
				title: Type.Optional(
					Type.String({
						description: `A few words that name this for the person, in the language they write in, for example "大阪机票降价" or "Morning news". The person sees it in their list of scheduled work. It is a name, not the instruction: that goes in brief. One line, at most ${TITLE_MAX_CHARS} characters.`,
					}),
				),
				min_interval_minutes: Type.Optional(Type.Number({ description: "Firings closer together than this are dropped. Defaults to 0: the schedule decides." })),
			}),
			async execute(_toolCallId, params) {
				if ((params.cron ? 1 : 0) + (params.at ? 1 : 0) !== 1) throw new Error("Give exactly one of cron and at.");
				const runner = getRunner();
				const existing = params.cron ? runner.list().find((trigger) => trigger.name === params.name) : undefined;
				const timezone = params.cron && params.timezone === undefined
					? existing ? existing.timezone : browserTimezone()
					: params.timezone ?? undefined;
				const trigger = runner.set({
					name: params.name,
					kind: params.cron ? "cron" : "at",
					schedule: (params.cron ?? params.at) as string,
					brief: params.brief,
					...(timezone !== undefined ? { timezone } : {}),
					...(params.title !== undefined ? { title: params.title } : {}),
					...(params.min_interval_minutes !== undefined ? { minIntervalS: Math.round(params.min_interval_minutes * 60) } : {}),
				});
				const title = trigger.title ? `, titled "${trigger.title}"` : "";
				const zone = trigger.timezone ? ` in ${trigger.timezone}` : "";
				const next = trigger.kind === "cron" ? runner.nextRunAt(trigger.name) : undefined;
				return text(`Saved trigger ${trigger.name}${title} (${trigger.kind} ${trigger.schedule ?? ""}${zone}).${next ? ` Next run: ${next}.` : ""} It is now ${clock(params.cron ? timezone : browserTimezone())}.`);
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
