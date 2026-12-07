// Pieces the schedule, a matchup and the league page share.
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, type Matchup, type ScheduleWeek } from "./api.ts";
import { formatPoints } from "./lineups.ts";

export function useSchedule(leagueId: number) {
  return useQuery({
    queryKey: ["league", leagueId, "schedule"],
    queryFn: () => api.schedule(leagueId),
    retry: false,
  });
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

function Side({ side, won }: { side: Matchup["home"]; won: boolean }) {
  return (
    <>
      <span className={won ? "winner" : undefined}>
        {side.seed === null ? null : <span className="seed">{side.seed}</span>}
        {side.team.name}
      </span>
      <span className="slot-points">{side.score === null ? "" : formatPoints(side.score)}</span>
    </>
  );
}

/** One week's matchups, each leading to its page, and the teams sitting it out. */
export function MatchupList({
  leagueId,
  week,
  label,
}: {
  leagueId: number;
  week: ScheduleWeek;
  label: string;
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
        {week.matchups.map((matchup) => (
          <li key={matchup.id}>
            <Link to={`/leagues/${leagueId}/matchups/${matchup.id}`} aria-label={inWords(matchup)}>
              {matchup.kind === "third_place" ? <span className="muted">Third place</span> : null}
              <span className="versus">
                <Side side={matchup.home} won={matchup.winner === "home"} />
                <Side side={matchup.away} won={matchup.winner === "away"} />
              </span>
            </Link>
          </li>
        ))}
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
      {side.note ? <span className="note">{side.note}</span> : null}
    </span>
  );
  const halves = (
    <>
      {half(first, aheadOf(first, second, winner === undefined ? undefined : winner === 0))}
      {half(second, aheadOf(second, first, winner === undefined ? undefined : winner === 1))}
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
