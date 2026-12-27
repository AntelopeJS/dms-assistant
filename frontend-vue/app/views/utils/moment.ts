type DateTimeFormatter = (
	options: Intl.DateTimeFormatOptions,
) => Intl.DateTimeFormat;

type Translate = (
	key: string,
	params?: Record<string, string | number>,
) => string;

export interface MomentOptions {
	format: DateTimeFormatter;
	t: Translate;
	nowMs: number;
	withSeconds?: boolean;
}

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const DAY_KEY_OPTIONS: Intl.DateTimeFormatOptions = {
	year: "numeric",
	month: "numeric",
	day: "numeric",
	calendar: "gregory",
	numberingSystem: "latn",
};
const TIME_OPTIONS: Intl.DateTimeFormatOptions = {
	hour: "numeric",
	minute: "2-digit",
};
const TIME_WITH_SECONDS_OPTIONS: Intl.DateTimeFormatOptions = {
	...TIME_OPTIONS,
	second: "2-digit",
};
const WEEKDAY_OPTIONS: Intl.DateTimeFormatOptions = { weekday: "short" };
const SAME_YEAR_OPTIONS: Intl.DateTimeFormatOptions = {
	month: "short",
	day: "numeric",
};
const OTHER_YEAR_OPTIONS: Intl.DateTimeFormatOptions = {
	...SAME_YEAR_OPTIONS,
	year: "numeric",
};
const YEAR_OPTIONS: Intl.DateTimeFormatOptions = { year: "numeric" };

/** The calendar day `ms` falls on where the user is, counted in days since 1970. */
function dayNumber(ms: number, format: DateTimeFormatter): number {
	const parts = format(DAY_KEY_OPTIONS).formatToParts(ms);
	const part = (type: Intl.DateTimeFormatPartTypes): number =>
		Number(parts.find((entry) => entry.type === type)?.value);
	return Date.UTC(part("year"), part("month") - 1, part("day")) / DAY_MS;
}

function daysAgo(ms: number, options: MomentOptions): number {
	const days =
		dayNumber(options.nowMs, options.format) - dayNumber(ms, options.format);
	return days >= 0 && days < WEEK_DAYS ? days : WEEK_DAYS;
}

/** Only the clock part ("09:58"), for a moment already placed in its day. */
export function formatClock(ms: number, options: MomentOptions): string {
	const timeOptions = options.withSeconds
		? TIME_WITH_SECONDS_OPTIONS
		: TIME_OPTIONS;
	return options.format(timeOptions).format(ms);
}

function formatDay(ms: number, options: MomentOptions): string {
	const yearFormat = options.format(YEAR_OPTIONS);
	const isSameYear = yearFormat.format(ms) === yearFormat.format(options.nowMs);
	return options
		.format(isSameYear ? SAME_YEAR_OPTIONS : OTHER_YEAR_OPTIONS)
		.format(ms);
}

const RECENT_DAY_KEYS: ReadonlyMap<number, string> = new Map([
	[0, "dms_assistant.views.moment.today"],
	[1, "dms_assistant.views.moment.yesterday"],
]);

/**
 * A moment the way the mockup writes it: "Today 14:02", "Yesterday 09:51",
 * "Mon 17:20" within the week, then the day ("Sep 24"), in the user's
 * language, time zone and clock.
 */
export function formatMoment(ms: number, options: MomentOptions): string {
	const days = daysAgo(ms, options);
	const time = formatClock(ms, options);
	const recentKey = RECENT_DAY_KEYS.get(days);
	if (recentKey !== undefined) return options.t(recentKey, { time });
	if (days < WEEK_DAYS) {
		const weekday = options.format(WEEKDAY_OPTIONS).format(ms);
		return `${weekday} ${time}`;
	}
	return formatDay(ms, options);
}
