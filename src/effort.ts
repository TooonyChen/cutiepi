// How hard a model thinks before it answers: the thinking levels the daemon can ask of
// an OpenAI-compatible endpoint. They are Pi's thinking level names (checked against
// Pi's type in model.ts) without "off": for an endpoint Pi treats as OpenAI's, "off"
// sends nothing, which is what no effort at all already does. Measured in
// docs/pi-facts.md. No Pi imports here.

export const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type Effort = (typeof EFFORTS)[number];

export const isEffort = (value: unknown): value is Effort => typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
