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


/** The current browser/device zone. Do not infer it from an offset or a locale. */
export function deviceTimezone(): string | undefined {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && /^[A-Za-z]/.test(zone) ? zone : undefined;
  } catch {
    return undefined;
  }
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

const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** How long ago something happened, in words: 刚刚, 5 分钟前, 2 小时前, 3 天前, then the date. */
export function ago(at: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  if (seconds < 60) return s.justNow;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return s.minutesAgo(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return s.hoursAgo(hours);
  const days = Math.round((startOfDay(now) - startOfDay(Date.parse(at))) / 86_400_000);
  if (days <= 30) return s.daysAgo(Math.max(1, days));
  return dayLabel(at, now);
}

/** A moment to come, in words: 今天 15:00, 明天 08:00, 12 月 20 日 08:00. */
export function upcoming(at: string, now: number): string {
  const t = Date.parse(at);
  const d = new Date(t);
  const days = Math.round((startOfDay(t) - startOfDay(now)) / 86_400_000);
  const day =
    days === 0
      ? s.todayWord
      : days === 1
        ? s.tomorrowWord
        : d.getFullYear() === new Date(now).getFullYear()
          ? s.monthDay(d.getMonth() + 1, d.getDate())
          : s.yearMonthDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
  return s.dayAtTime(day, hm(d));
}

/** How often a follow-up is checked: 每小时, 每 6 小时, 每天, 每 3 天, else in minutes. */
export function everyInWords(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? s.everyDay : s.everyDays(minutes / 1440);
  if (minutes % 60 === 0) return minutes === 60 ? s.hourly : s.everyHours(minutes / 60);
  return s.everyMinutes(minutes);
}

/**
 * When a follow-up was last looked at and when it is looked at next, in one line:
 * "2 小时前看过，明天 08:00 再看", "还没看过，今天 15:00 第一次看", or for an ended one when it ended.
 */
export function followupWhen(
  item: { status: string; lastCheckedAt?: string; nextDueAt: string; endedAt?: string; updatedAt: string; backoffMinutes?: number },
  now: number,
  options: { backoff?: boolean } = {},
): string {
  if (item.status !== "active") {
    const ended = s.endedOn(dayLabelLower(item.endedAt ?? item.updatedAt, now));
    return item.lastCheckedAt ? s.joinClauses(ended, s.lastLookedAgo(ago(item.lastCheckedAt, now))) : ended;
  }
  const due = Date.parse(item.nextDueAt) > now;
  // An item that keeps coming back unknown says so first: it is looked at less often.
  if (item.backoffMinutes !== undefined && options.backoff !== false) {
    return s.joinClauses(backoffInWords(item.backoffMinutes), due ? s.nextLookAt(upcoming(item.nextDueAt, now)) : s.nextLookSoon);
  }
  if (!item.lastCheckedAt) return s.joinClauses(s.notLookedYet, due ? s.firstLookAt(upcoming(item.nextDueAt, now)) : s.firstLookSoon);
  return s.joinClauses(s.lookedAgo(ago(item.lastCheckedAt, now)), due ? s.nextLookAt(upcoming(item.nextDueAt, now)) : s.nextLookSoon);
}

/** dayLabel, for the middle of a sentence (today, yesterday in English). */
function dayLabelLower(at: string, now: number): string {
  const days = Math.round((startOfDay(now) - startOfDay(Date.parse(at))) / 86_400_000);
  if (days === 0) return s.todayWord;
  if (days === 1) return s.yesterdayWord;
  return dayLabel(at, now);
}

/** "查不到，改为每 2 天看一次": an item that keeps coming back unknown, looked at less often. */
export function backoffInWords(minutes: number): string {
  const every = everyInWords(minutes);
  // In the middle of an English sentence: "every 2 days".
  return s.backoffEvery(every.charAt(0).toLowerCase() + every.slice(1));
}

/** How long a check ran, in words: 8 秒, 2 分钟. */
export function elapsedInWords(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return s.seconds(seconds);
  return s.minutes(Math.round(seconds / 60));
}

/** A file's size: 912 B, 2.8 KB, 1.4 MB. */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(Math.round((bytes / 1024) * 10) / 10).toFixed(1)} KB`;
  return `${(Math.round((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)} MB`;
}
