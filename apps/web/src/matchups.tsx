// Pieces the schedule, a matchup and the league page share.
import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { Link } from "react-router";
import { api, type Matchup, type ScheduleWeek, type WeekForecast } from "./api.ts";
import { formatPoints } from "./lineups.ts";

export function useSchedule(leagueId: number) {
  return useQuery({
    queryKey: ["league", leagueId, "schedule"],
    queryFn: () => api.schedule(leagueId),
    retry: false,
  });
}

/**
 * How the open week is likely to end. Asked for only while a week is being
 * played, and a page does without it when it cannot be had.
 */
export function useForecast(leagueId: number, enabled: boolean) {
  return useQuery({
    queryKey: ["league", leagueId, "forecast"],
    queryFn: () => api.forecast(leagueId),
    enabled,
    retry: false,
  });
}

/** A chance as a whole percentage. Only a certain thing is "100%". */
export function formatChance(chance: number): string {
  if (chance >= 1) return "100%";
  if (chance <= 0) return "0%";
  const percent = Math.round(chance * 100);
  return percent >= 100 ? ">99%" : percent <= 0 ? "<1%" : `${percent}%`;
}

/** What the forecast says of one side of a matchup. */
export interface Outlook {
  /** Its chance of winning, from 0 to 1. */
  chance: number;
  /** The score it can expect to finish on. */
  projected: number | undefined;
}

/**
 * What the forecast says of a matchup's two sides. Null when it says nothing:
 * it is about another week, or has not arrived.
 */
export function outlookOf(
  forecast: WeekForecast | undefined,
  week: string,
  matchup: { id: number; home: { team: { id: number } }; away: { team: { id: number } } },
): { home: Outlook; away: Outlook } | null {
  const chances = forecast?.week === week && forecast.matchups.find((m) => m.id === matchup.id);
  if (!forecast || !chances) return null;
  const projected = (teamId: number) =>
    forecast.teams.find((row) => row.team.id === teamId)?.projected;
  return {
    home: { chance: chances.home, projected: projected(matchup.home.team.id) },
    away: { chance: chances.away, projected: projected(matchup.away.team.id) },
  };
}

/** What a week is called: "Week 3", or the playoff round it is. */
export function weekName(week: Pick<ScheduleWeek, "number" | "playoff">): string {
  if (!week.playoff) return `Week ${week.number}`;
  const fromEnd = week.playoff.rounds - week.playoff.round;
  return (
    ["Final", "Semifinals", "Quarterfinals"][fromEnd] ?? `Playoffs, round ${week.playoff.round}`
  );
}

/** "Bricklayers 30.0 – 20.5 Airballs" as words, for a link's name. */
export function inWords({ kind, home, away }: Matchup) {
  const game =
    home.score === null || away.score === null
      ? `${home.team.name} vs ${away.team.name}`
      : `${home.team.name} ${formatPoints(home.score)}, ${away.team.name} ${formatPoints(away.score)}`;
  return kind === "third_place" ? `Third place: ${game}` : game;
}

function Side({
  side,
  won,
  chance,
}: {
  side: Matchup["home"];
  won: boolean;
  chance: number | undefined;
}) {
  return (
    <>
      <span className={won ? "winner" : undefined}>
        {side.seed === null ? null : <span className="seed">{side.seed}</span>}
        {side.team.name}
      </span>
      {chance === undefined ? null : <span className="chance">{formatChance(chance)}</span>}
      <span className="slot-points">{side.score === null ? "" : formatPoints(side.score)}</span>
    </>
  );
}

/**
 * One week's matchups, each leading to its page, and the teams sitting it
 * out. Given the forecast, the week being played shows each side's chance.
 */
export function MatchupList({
  leagueId,
  week,
  label,
  forecast,
}: {
  leagueId: number;
  week: ScheduleWeek;
  label: string;
  forecast?: WeekForecast | undefined;
}) {
  if (week.matchups.length === 0) {
    return (
      <p className="muted">
        {week.playoff?.round === 1
          ? "Drawn from the standings when the regular season ends."
          : "Drawn when the round before it ends."}
      </p>
    );
  }
  return (
    <>
      <ul className="cards" aria-label={label}>
        {week.matchups.map((matchup) => {
          const outlook = week.state === "open" ? outlookOf(forecast, week.start, matchup) : null;
          const name = outlook
            ? `${inWords(matchup)}. Chances: ${formatChance(outlook.home.chance)} and ${formatChance(outlook.away.chance)}`
            : inWords(matchup);
          return (
            <li key={matchup.id}>
              <Link to={`/leagues/${leagueId}/matchups/${matchup.id}`} aria-label={name}>
                {matchup.kind === "third_place" ? <span className="muted">Third place</span> : null}
                <span className={outlook ? "versus chances" : "versus"}>
                  <Side
                    side={matchup.home}
                    won={matchup.winner === "home"}
                    chance={outlook?.home.chance}
                  />
                  <Side
                    side={matchup.away}
                    won={matchup.winner === "away"}
                    chance={outlook?.away.chance}
                  />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {week.byes.length > 0 ? (
        <p className="muted">Bye: {week.byes.map((team) => team.name).join(", ")}</p>
      ) : null}
    </>
  );
}

const COUNTS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/**
 * A matchup still being played as a headline, from one team's side:
 * "Bricklayers up 21.2 with two to lock". `open` is how many of that team's
 * slots are still empty.
 */
export function headline(
  mine: { name: string; score: number; open: number },
  theirs: { name: string; score: number },
): string {
  // Before anyone has scored there is nothing to say but who plays whom.
  if (mine.score === 0 && theirs.score === 0) return `${mine.name} vs ${theirs.name}`;
  const margin = formatPoints(Math.abs(mine.score - theirs.score));
  const standing =
    mine.score > theirs.score
      ? `${mine.name} up ${margin}`
      : mine.score < theirs.score
        ? `${mine.name} down ${margin}`
        : `${mine.name} and ${theirs.name} level at ${formatPoints(mine.score)}`;
  return mine.open > 0
    ? `${standing} with ${COUNTS[mine.open] ?? mine.open} to lock`
    : `${standing} with every slot locked`;
}

export interface BandSide {
  name: string;
  /** Null before the week has begun. */
  score: number | null;
  seed?: number | null;
  /** The small print under the score. */
  note?: string;
  /** While the week is being played: what the forecast says of this side. */
  outlook?: Outlook | undefined;
}

/** Which of two scores the band prints in red: the higher one, or the winner's. */
const aheadOf = (a: BandSide, b: BandSide, won?: boolean) =>
  won ?? (a.score !== null && b.score !== null && a.score > b.score);

/**
 * Two teams and their scores side by side, the leader's in red. A link when
 * it leads somewhere, and then `label` is its name.
 */
export function ScoreBand({
  sides: [first, second],
  winner,
  to,
  label,
}: {
  sides: [BandSide, BandSide];
  /** Once it is decided: 0 or 1 for a side, null for a tie. */
  winner?: 0 | 1 | null;
  to?: string;
  label?: string;
}) {
  const half = (side: BandSide, ahead: boolean) => (
    <span className={ahead ? "ahead" : undefined}>
      <span className="team">
        {side.seed == null ? null : <span className="seed">{side.seed}</span>}
        {side.name}
      </span>
      <span className="score">{side.score === null ? "–" : formatPoints(side.score)}</span>
      {side.outlook ? (
        <span className="outlook">
          <strong>{formatChance(side.outlook.chance)}</strong> to win
        </span>
      ) : null}
      {side.outlook?.projected === undefined ? null : (
        <span className="note">Projected {formatPoints(side.outlook.projected)}</span>
      )}
      {side.note ? <span className="note">{side.note}</span> : null}
    </span>
  );
  // The two chances as one bar across the band, the likelier side's part in red.
  const share = first.outlook && second.outlook ? first.outlook.chance : null;
  const bar =
    share === null ? null : (
      <span
        className={share > 0.5 ? "bar first" : share < 0.5 ? "bar second" : "bar"}
        style={{ "--share": `${Math.round(share * 1000) / 10}%` } as CSSProperties}
        aria-hidden="true"
      />
    );
  const halves = (
    <>
      {half(first, aheadOf(first, second, winner === undefined ? undefined : winner === 0))}
      {half(second, aheadOf(second, first, winner === undefined ? undefined : winner === 1))}
      {bar}
    </>
  );
  return to ? (
    <Link className="scoreband" to={to} aria-label={label}>
      {halves}
    </Link>
  ) : (
    <div className="scoreband">{halves}</div>
  );
}
