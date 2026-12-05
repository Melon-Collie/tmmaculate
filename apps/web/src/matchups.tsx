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
function inWords({ kind, home, away }: Matchup) {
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
