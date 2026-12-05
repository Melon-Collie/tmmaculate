// Fantasy weeks. A week is the seven game days from a Monday to the Sunday
// after it, counted in US Eastern time like game days are, and is named by
// its Monday ("2026-11-30").
//
// A week stays open until noon Eastern on the Monday after it, so that Sunday
// night's games can still be dealt with the next morning. Until then it is
// also the "current" week.

const DAY = 24 * 60 * 60 * 1000;

const EASTERN_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const EASTERN_HOUR = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  hourCycle: "h23",
});

const asUtc = (day: string) => new Date(`${day}T00:00:00Z`);
const asDay = (at: Date) => at.toISOString().slice(0, 10);

/** `day` moved by a number of days. Both are `YYYY-MM-DD`. */
export function addDays(day: string, days: number): string {
  return asDay(new Date(asUtc(day).getTime() + days * DAY));
}

/** Whether the text is a real calendar day written `YYYY-MM-DD`. */
export function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const at = asUtc(text);
  return !Number.isNaN(at.getTime()) && asDay(at) === text;
}

/** The week a game day belongs to: the Monday on or before it. */
export function weekOf(day: string): string {
  const weekday = asUtc(day).getUTCDay(); // 0 is Sunday
  return addDays(day, -((weekday + 6) % 7));
}

export const isWeek = (text: string) => isDay(text) && weekOf(text) === text;

/** The week's last game day, its Sunday. */
export const lastDayOf = (week: string) => addDays(week, 6);

/** The moment a week closes: noon Eastern on the Monday after it. */
export function closesAt(week: string): Date {
  const monday = addDays(week, 7);
  // Noon Eastern is 16:00 UTC in summer and 17:00 UTC in winter.
  for (const hour of [16, 17]) {
    const at = new Date(`${monday}T${hour}:00:00Z`);
    if (EASTERN_HOUR.format(at) === "12") return at;
  }
  throw new Error(`No noon Eastern found on ${monday}`);
}

/** The week that is open at a moment: the latest one that has begun and not closed. */
export function currentWeek(now: Date): string {
  const week = weekOf(EASTERN_DAY.format(now));
  const previous = addDays(week, -7);
  return now < closesAt(previous) ? previous : week;
}

/** The most recent week that has closed. */
export const lastClosedWeek = (now: Date) => addDays(currentWeek(now), -7);
