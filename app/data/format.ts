// Turning the daemon's data into the words the screens show. Pure functions.

import { locale } from "nsh";
import { s } from "../strings";

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 今天, 昨天, or the date: the label between days of the conversation. */
export function dayLabel(at: string, now: number): string {
  const t = Date.parse(at);
  const days = Math.round((startOfDay(now) - startOfDay(t)) / 86_400_000);
  if (days === 0) return s.today;
  if (days === 1) return s.yesterday;
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return sameYear ? s.monthDay(d.getMonth() + 1, d.getDate()) : s.yearMonthDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** The local day a timestamp falls on, for grouping. */
export function dayKey(at: string): string {
  const d = new Date(Date.parse(at));
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** A date with time, for memory results and summaries. */
export function shortTime(at: string, now: number): string {
  const d = new Date(Date.parse(at));
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `${dayLabel(at, now)} ${hm}`;
}

/** The short form of a task or trigger brief: its title before a colon, or its first sentence. */
export function shortBrief(brief: string, max = 18): string {
  const first = brief.split(/[：:\n。.!！?？]/)[0]?.trim() || brief.trim();
  return first.length > max ? `${first.slice(0, max)}…` : first;
}

/** How long something took, in words. */
export function duration(fromIso: string, toIso: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  if (seconds < 60) return s.seconds(seconds);
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return s.minutes(minutes);
  return s.hours(Math.round(minutes / 6) / 10);
}


/** Format an instant supplied by the daemon, not a prediction from the cron pattern. */
export function nextRunTime(at: string, timezone: string | undefined): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return at;
  if (timezone) {
    try {
      return new Intl.DateTimeFormat(locale(), {
        dateStyle: "medium", timeStyle: "long", timeZone: timezone,
      }).format(date);
    } catch {
      // Older runtimes may not include a named zone the daemon knows.
    }
  }
  return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/** A cron schedule (five fields, local time) in words, for the common shapes; else as written. */
export function scheduleInWords(kind: string, schedule: string | undefined): string {
  if (kind === "webhook") return s.onCall;
  if (!schedule) return "";
  if (kind === "at") {
    const t = Date.parse(schedule);
    if (Number.isNaN(t)) return schedule;
    const d = new Date(t);
    return s.onceAt(d.getMonth() + 1, d.getDate(), `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
  }
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) return schedule;
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  const time = /^\d+$/.test(min) && /^\d+$/.test(hour) ? `${hour.padStart(2, "0")}:${min.padStart(2, "0")}` : null;
  if (time && dom === "*" && mon === "*") {
    if (dow === "*") return s.daily(time);
    if (/^\d$/.test(dow)) return s.weekly(s.weekday(Number(dow) % 7), time);
    if (dow === "1-5") return s.weekdays(time);
  }
  if (time && /^\d+$/.test(dom) && mon === "*" && dow === "*") return s.monthly(Number(dom), time);
  if (/^\*\/(\d+)$/.test(min) && hour === "*") return s.everyMinutes(Number(min.slice(2)));
  if (min === "0" && hour === "*") return s.hourly;
  return schedule;
}
