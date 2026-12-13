// How hard a model thinks before it answers. Endpoints name their own levels ("low",
// "xhigh", and gateway inventions such as "ultra", "persistent" or "none"), so an effort
// is any short word, sent verbatim as `reasoning_effort` (measured in docs/pi-facts.md).
// The fallback list is offered for a model the endpoint said nothing about: Pi's level
// names without "off" (for these endpoints "off" sends nothing, which is what no effort
// already does). No Pi imports here.

export type Effort = string;

export const FALLBACK_EFFORTS: readonly Effort[] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/** The most efforts kept for one model. */
export const MAX_EFFORTS = 32;

/** One word of letters, digits, hyphens and underscores, at most 32 characters. */
export const isEffort = (value: unknown): value is Effort => typeof value === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(value);

/** The efforts in a list, in its order, each once, at most MAX_EFFORTS. Undefined when it is not a list of efforts. */
export function effortList(value: unknown): Effort[] | undefined {
	if (!Array.isArray(value) || !value.every(isEffort)) return undefined;
	return [...new Set(value)].slice(0, MAX_EFFORTS);
}
