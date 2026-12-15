// An optional named IANA clock, not a numeric offset. Shared by cron and quiet hours.
export const IANA_TIMEZONE_HINT = 'The timezone must be an IANA name such as "Pacific/Auckland", "America/New_York" or "UTC".';

/** Invalid or absent optional client metadata must not stop a chat message. */
export function clientTimezone(value: unknown): string | undefined {
	return typeof value === "string" && value.length <= 100 ? namedTimezone(value) : undefined;
}

export function namedTimezone(value: unknown): string | undefined {
	const zone = typeof value === "string" ? value.trim() : "";
	// Newer Intl accepts numeric UTC offsets as well; these settings deliberately do not.
	if (!/^[A-Za-z]/.test(zone)) return undefined;
	try {
		new Intl.DateTimeFormat("en", { timeZone: zone });
		return zone;
	} catch {
		return undefined;
	}
}

/** The wall clock of `zone` at an instant, read as if it were UTC. */
function wallClock(at: number, zone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
	}).formatToParts(at);
	const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
	return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
}

/** A date and time with no offset of its own, such as 2026-12-13T09:00. */
const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * The instant a date and time names. One written without an offset is the wall clock of `zone`
 * when a zone is given, across its summer time changes (a time that a change skips lands just
 * after it), and of the computer running the daemon otherwise. One with an offset or a Z is
 * that instant, whatever the zone. Undefined when it is not a date and time.
 */
export function zonedInstant(raw: string, zone: string | undefined): Date | undefined {
	const text = raw.trim();
	const match = zone ? WALL_TIME.exec(text) : null;
	if (!match || !zone) {
		const when = new Date(text);
		return Number.isNaN(when.getTime()) ? undefined : when;
	}
	const [year, month, day, hour, minute, second] = match.slice(1).map((value) => Number(value ?? 0)) as [number, number, number, number, number, number];
	const wall = Date.UTC(year, month - 1, day, hour, minute, second);
	if (Number.isNaN(wall) || month > 12 || day > 31 || hour > 23 || minute > 59 || second > 59) return undefined;
	const offset = (at: number) => wallClock(at, zone) - at;
	// The zone's offset at the guess, then at the result: the second step settles a time near a change.
	const before = offset(wall);
	const after = offset(wall - before);
	for (const candidate of [wall - before, wall - after]) {
		if (wallClock(candidate, zone) === wall) return new Date(candidate);
	}
	// No instant shows this wall time: the clocks skipped it. The offset from before the change puts it just after.
	return new Date(wall - Math.min(before, after));
}

/** The calendar day of an instant, as 2026-12-13: in `zone` when given, on the daemon's clock otherwise. */
export function calendarDay(date: Date, zone?: string): string {
	const pad = (value: number) => String(value).padStart(2, "0");
	if (!zone) return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	const wall = new Date(wallClock(date.getTime(), zone));
	return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
}
