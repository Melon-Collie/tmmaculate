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

/** "Bricklayers 30.0 – 20.5 Airballs" as words, for a link's name. */
function inWords({ home, away }: Matchup) {
  if (home.score === null || away.score === null) return `${home.team.name} vs ${away.team.name}`;
  return `${home.team.name} ${formatPoints(home.score)}, ${away.team.name} ${formatPoints(away.score)}`;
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
  const final = week.state === "final";
  return (
    <>
      <ul className="cards" aria-label={label}>
        {week.matchups.map((matchup) => {
          const { home, away } = matchup;
          const lead = (home.score ?? 0) - (away.score ?? 0);
          return (
            <li key={matchup.id}>
              <Link
                to={`/leagues/${leagueId}/matchups/${matchup.id}`}
                aria-label={inWords(matchup)}
              >
                <span className="versus">
                  <span className={final && lead > 0 ? "winner" : undefined}>{home.team.name}</span>
                  <span className="slot-points">
                    {home.score === null ? "" : formatPoints(home.score)}
                  </span>
                  <span className={final && lead < 0 ? "winner" : undefined}>{away.team.name}</span>
                  <span className="slot-points">
                    {away.score === null ? "" : formatPoints(away.score)}
                  </span>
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
