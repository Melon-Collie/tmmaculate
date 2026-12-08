// Words for lineups: slots, games, days and times.
import type { LineupGame, LineupSlot, LineupWeek } from "./api.ts";

export const SLOT_ORDER: LineupSlot[] = ["G", "F", "C", "UTIL"];

export const SLOT_LABELS: Record<LineupSlot, string> = { G: "G", F: "F", C: "C", UTIL: "Util" };

/** Game days are calendar days, so they are read as UTC and never shift with the reader's zone. */
const dayOf = (day: string) => new Date(`${day}T12:00:00Z`);
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
/** Moments are shown in the reader's own time zone. */
const MOMENT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

const points = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
export const formatPoints = (value: number) => points.format(value);

/** "Mon vs DET" or "Sat @ BOS" */
export const describeGame = (game: LineupGame) =>
  `${WEEKDAY.format(dayOf(game.day))} ${game.home ? "vs" : "@"} ${game.opponent}`;

/** "Nov 30 – Dec 6" */
export const describeWeek = (week: Pick<LineupWeek, "start" | "end">) =>
  `${MONTH_DAY.format(dayOf(week.start))} – ${MONTH_DAY.format(dayOf(week.end))}`;

/** "Mon, Dec 7": a game day. */
export const describeDay = (day: string) =>
  `${WEEKDAY.format(dayOf(day))}, ${MONTH_DAY.format(dayOf(day))}`;

/** "Dec 7": a game day, shortly. */
export const monthDay = (day: string) => MONTH_DAY.format(dayOf(day));

const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

/** "7:00 PM", in the reader's time zone. */
export const describeTime = (iso: string) => TIME.format(new Date(iso));

/** "Sat 7:00 PM", in the reader's time zone. */
export const describeMoment = (iso: string) => MOMENT.format(new Date(iso));

/**
 * When a game starts, to go after its day: "7:00 PM". Where the reader is it
 * can be another day by then, and only then is that day said: "Sun 1:00 AM".
 */
export function describeTipoff(game: { day: string; startsAt: string }): string {
  const moment = describeMoment(game.startsAt);
  return moment.startsWith(`${weekday(game.day)} `) ? describeTime(game.startsAt) : moment;
}

const addDays = (day: string, days: number) =>
  new Date(dayOf(day).getTime() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** "Mon": a game day's weekday. */
export const weekday = (day: string) => WEEKDAY.format(dayOf(day));

/** Every day of a week, from its Monday. */
export const daysOf = (week: { start: string }): string[] =>
  Array.from({ length: 7 }, (_, index) => addDays(week.start, index));

/** The week a number of weeks after another, with its Monday and its Sunday. */
export function weekAfter(week: string, weeks: number): { start: string; end: string } {
  const start = addDays(week, weeks * 7);
  return { start, end: addDays(start, 6) };
}
