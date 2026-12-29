/**
 * Where the Activity page's period starts: 7 and 30 days start at midnight of the 6th and the 29th
 * day before today (local time), the way the pages draw "since Thu 12:00 AM".
 *
 * @param {number} now The time
 * @param {7 | 30} days The period
 * @returns {number} Its first millisecond
 */
export function windowStart(now, days) {
  const day = new Date(now);
  day.setDate(day.getDate() - (days - 1));
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}
