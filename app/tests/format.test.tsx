import { setLocale } from "nsh/i18n";
import { expect, test } from "nsh/test";
import { dayLabel, duration, scheduleInWords, shortBrief } from "../data/format";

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
