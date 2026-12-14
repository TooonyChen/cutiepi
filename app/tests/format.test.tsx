import { setLocale } from "nsh/i18n";
import { expect, test } from "nsh/test";
import { ago, backoffInWords, dayLabel, duration, everyInWords, followupWhen, scheduleInWords, shortBrief, upcoming } from "../data/format";

test("days, schedules, durations and short briefs in words", () => {
  setLocale("zh");
  const now = new Date(2026, 11, 12, 15, 0).getTime();
  expect(dayLabel(new Date(2026, 11, 12, 8, 0).toISOString(), now)).toBe("今天");
  expect(dayLabel(new Date(2026, 11, 11, 23, 0).toISOString(), now)).toBe("昨天");
  expect(dayLabel(new Date(2026, 10, 28, 9, 0).toISOString(), now)).toBe("11 月 28 日");
  expect(dayLabel(new Date(2025, 10, 28, 9, 0).toISOString(), now)).toBe("2025 年 11 月 28 日");
  expect(scheduleInWords("cron", "0 8 * * *")).toBe("每天 08:00");
  expect(scheduleInWords("cron", "30 9 * * 1")).toBe("每周一 09:30");
  expect(scheduleInWords("cron", "0 9 * * 1-5")).toBe("工作日 09:00");
  expect(scheduleInWords("webhook", undefined)).toBe("被调用时");
  expect(scheduleInWords("cron", "*/15 * * * *")).toBe("每 15 分钟");
  expect(duration("2026-12-12T09:00:00Z", "2026-12-12T09:00:50Z")).toBe("50 秒");
  expect(duration("2026-12-12T09:00:00Z", "2026-12-12T09:03:10Z")).toBe("3 分钟");
  expect(shortBrief("大阪机票降价：每天查一次机票。")).toBe("大阪机票降价");
  expect(shortBrief("Check the inbox. Then reply.")).toBe("Check the inbox");
});

test("dates, schedules and durations follow the language", () => {
  setLocale("en");
  const now = new Date(2026, 11, 12, 15, 0).getTime();
  expect(dayLabel(new Date(2026, 11, 12, 8, 0).toISOString(), now)).toBe("Today");
  expect(dayLabel(new Date(2026, 10, 28, 9, 0).toISOString(), now)).toBe("Nov 28");
  expect(dayLabel(new Date(2025, 10, 28, 9, 0).toISOString(), now)).toBe("Nov 28, 2025");
  expect(scheduleInWords("cron", "0 8 * * *")).toBe("Every day at 08:00");
  expect(scheduleInWords("cron", "30 9 * * 1")).toBe("Every Monday at 09:30");
  expect(duration("2026-12-12T09:00:00Z", "2026-12-12T09:03:00Z")).toBe("3 min");
  setLocale("zh");
  expect(scheduleInWords("cron", "0 8 * * *")).toBe("每天 08:00");
  setLocale(null);
});

test("follow-ups: how long ago, when next, how often and a back-off, in Chinese and English", () => {
  const now = new Date(2026, 11, 13, 15, 0).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const item = (extra: Record<string, unknown> = {}) => ({
    status: "active",
    lastCheckedAt: at(13, 13),
    nextDueAt: at(14, 8),
    updatedAt: at(13, 13),
    ...extra,
  });
  setLocale("zh");
  expect(ago(at(13, 14, 59), now)).toBe("1 分钟前");
  expect(ago(new Date(now - 20_000).toISOString(), now)).toBe("刚刚");
  expect(ago(at(13, 14, 15), now)).toBe("45 分钟前");
  expect(ago(at(13, 13), now)).toBe("2 小时前");
  expect(ago(at(10, 9), now)).toBe("3 天前");
  expect(ago(at(1, 9), now)).toBe("12 天前");
  expect(upcoming(at(13, 19, 30), now)).toBe("今天 19:30");
  expect(upcoming(at(14, 8), now)).toBe("明天 08:00");
  expect(upcoming(at(20, 8), now)).toBe("12 月 20 日 08:00");
  expect(everyInWords(60)).toBe("每小时");
  expect(everyInWords(360)).toBe("每 6 小时");
  expect(everyInWords(1440)).toBe("每天");
  expect(everyInWords(4320)).toBe("每 3 天");
  expect(everyInWords(90)).toBe("每 90 分钟");
  expect(followupWhen(item(), now)).toBe("2 小时前看过，明天 08:00 再看");
  expect(followupWhen(item({ lastCheckedAt: undefined, nextDueAt: at(13, 19, 30) }), now)).toBe("还没看过，今天 19:30 第一次看");
  expect(followupWhen(item({ nextDueAt: at(13, 14) }), now)).toBe("2 小时前看过，马上再看");
  expect(followupWhen(item({ status: "cancelled", endedAt: at(13, 14) }), now)).toBe("今天结束，2 小时前看过");
  expect(followupWhen(item({ status: "done", endedAt: at(10, 9), lastCheckedAt: at(10, 9) }), now)).toBe("12 月 10 日结束，3 天前看过");
  expect(backoffInWords(2880)).toBe("查不到，改为每 2 天看一次");
  expect(followupWhen(item({ backoffMinutes: 2880, nextDueAt: at(15, 13) }), now)).toBe("查不到，改为每 2 天看一次，12 月 15 日 13:00 再看");
  expect(followupWhen(item({ backoffMinutes: 2880 }), now, { backoff: false })).toBe("2 小时前看过，明天 08:00 再看");
  setLocale("en");
  expect(ago(new Date(now - 20_000).toISOString(), now)).toBe("just now");
  expect(ago(at(13, 14, 59), now)).toBe("1 minute ago");
  expect(ago(at(13, 13), now)).toBe("2 hours ago");
  expect(ago(at(12, 14), now)).toBe("1 day ago");
  expect(upcoming(at(14, 8), now)).toBe("tomorrow at 08:00");
  expect(upcoming(at(20, 8), now)).toBe("Dec 20 at 08:00");
  expect(everyInWords(360)).toBe("Every 6 hours");
  expect(followupWhen(item(), now)).toBe("Checked 2 hours ago, again tomorrow at 08:00");
  expect(followupWhen(item({ lastCheckedAt: undefined, nextDueAt: at(13, 19, 30) }), now)).toBe("Not checked yet, first look today at 19:30");
  expect(followupWhen(item({ status: "cancelled", endedAt: at(12, 9) }), now)).toBe("Ended yesterday, last checked 2 hours ago");
  expect(backoffInWords(5760)).toBe("Cannot be checked, now looked at only every 4 days");
  setLocale(null);
});
