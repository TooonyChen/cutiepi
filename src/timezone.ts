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
