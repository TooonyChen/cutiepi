// How a follow-up stands and what of it may be pressed, decided from the daemon's data alone.
// Pure functions, no UI and no words (the screens put those on).

import type { FollowupCheck, FollowupView } from "./types";

/**
 * How a follow-up stands, the first that applies: a check this app started is running, it ended
 * (met its end condition, or was ended), it cannot be checked (the daemon's default of three
 * unknown checks in a row, or the assistant was told so), something changed in the last day, or
 * it is simply watched.
 */
export type FollowupState = "checking" | "done" | "cancelled" | "cannot" | "changed" | "watching";

/** A change this recent still marks the item (the app's choice; the API has no such notion). */
export const CHANGED_RECENTLY_MS = 24 * 60 * 60 * 1000;

/** Unknown checks in a row that make an item one that cannot be checked: the daemon's default (`CUTIEPI_FOLLOWUP_UNKNOWN_LIMIT` is not in the API). */
export const UNKNOWN_LIMIT = 3;

export const isEnded = (item: Pick<FollowupView, "status">) => item.status !== "active";

/** The newest check that found a change, if any. */
export function lastChange(item: Pick<FollowupView, "history">): FollowupCheck | undefined {
  for (let i = item.history.length - 1; i >= 0; i--) {
    const check = item.history[i] as FollowupCheck;
    if (check.verdict === "changed") return check;
  }
  return undefined;
}

export function followupState(item: FollowupView, now: number, checking: boolean): FollowupState {
  if (item.status === "done") return "done";
  if (item.status !== "active") return "cancelled";
  if (checking) return "checking";
  if (item.backoffMinutes !== undefined || item.unknownReported || item.unknownStreak >= UNKNOWN_LIMIT) return "cannot";
  const change = lastChange(item);
  if (change && now - Date.parse(change.at) < CHANGED_RECENTLY_MS) return "changed";
  return "watching";
}

/** A check whose record of what it did may be asked for: it has a number and the daemon keeps its record. */
export const hasTrace = (check: FollowupCheck): check is FollowupCheck & { n: number } => check.hasTrace === true && typeof check.n === "number";

/** The checks to show, newest first. */
export const newestFirst = (history: readonly FollowupCheck[]): FollowupCheck[] => [...history].reverse();

/** Active items first in the order the daemon lists them; ended ones, most recently ended first. */
export function activeFollowups(list: readonly FollowupView[]): FollowupView[] {
  return list.filter((item) => !isEnded(item));
}

export function endedFollowups(list: readonly FollowupView[]): FollowupView[] {
  return list
    .filter(isEnded)
    .sort((a, b) => Date.parse(b.endedAt ?? b.updatedAt) - Date.parse(a.endedAt ?? a.updatedAt));
}

/** What could be a link in a line: up to a space, a quote or an angle bracket. */
const CANDIDATE = /https?:\/\/[^\s<>"'`]+/gi;
/** Punctuation a sentence puts after a link, never part of it. */
const TRAILING = /[).,;:!?\]}，。；：！？）】」』、]+$/;

/**
 * An address the app may open in the browser: http or https with a host, as the URL parser
 * reads it. Anything else (`javascript:`, `data:`, `file:`, an app's own scheme, no address at
 * all) is not, whoever supplied it.
 */
export function isWebLink(address: string | null | undefined): address is string {
  if (!address) return false;
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return false;
  }
  return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
}

/**
 * The http and https addresses in a line of evidence, in order and without repeats. Nothing
 * else is ever a link: not `javascript:`, not `data:`, not an address in some other scheme, and
 * not one the URL parser does not accept. Nothing is fetched here.
 */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const match of text.match(CANDIDATE) ?? []) {
    const candidate = match.replace(TRAILING, "");
    if (!isWebLink(candidate)) continue;
    if (!out.includes(candidate)) out.push(candidate);
  }
  return out;
}
