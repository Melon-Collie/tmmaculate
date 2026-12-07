import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { api, type MatchupDetail, type MatchupLineup } from "../api.ts";
import { daysOf, describeMoment, describeWeek, formatPoints, weekday } from "../lineups.ts";
import { outlookOf, ScoreBand, useForecast, weekName } from "../matchups.tsx";
import { SlotList } from "../slots.tsx";
import { LoadFailed, Loading } from "../ui.tsx";

/** How the matchup stands, in a sentence. */
function standing({ state, home, away, winner, tiebreak }: MatchupDetail): string {
  if (state === "upcoming") return "Not started yet.";
  const [ahead, behind] = home.total >= away.total ? [home, away] : [away, home];
  const margin = formatPoints(ahead.total - behind.total);
  if (state !== "final") {
    return ahead.total === behind.total
      ? "Level so far."
      : `${ahead.team.name} leads by ${margin}.`;
  }
  if (winner === "tie") return "Final: a tie.";
  const [won, lost] = winner === "home" ? [home, away] : [away, home];
  if (tiebreak === "best_game") {
    return `Final: level at ${formatPoints(won.total)}. ${won.team.name} wins on the best single game, ${formatPoints(won.bestGame)} to ${formatPoints(lost.bestGame)}.`;
  }
  if (tiebreak === "seed") {
    return `Final: level at ${formatPoints(won.total)}, and on the best single game. ${won.team.name} wins as the better seed.`;
  }
  return `Final: ${won.team.name} won by ${margin}.`;
}

function Side({ leagueId, week, side }: { leagueId: number; week: string; side: MatchupLineup }) {
  return (
    <section>
      <h2>
        {side.seed === null ? null : <span className="seed">{side.seed}</span>}
        {side.team.name}
      </h2>
      <SlotList slots={side.slots} label={`${side.team.name} lineup`} />
      <p>
        <Link to={`/leagues/${leagueId}/teams/${side.team.id}/lineup?week=${week}`}>
          {side.team.name}: the whole week
        </Link>
      </p>
    </section>
  );
}

/** What a team's locked games were worth on one day, or nothing for a day without one. */
function onDay(side: MatchupLineup, day: string): number | null {
  const games = side.slots.flatMap(({ lock }) => (lock && lock.game.day === day ? [lock] : []));
  return games.length === 0 ? null : games.reduce((sum, lock) => sum + lock.fantasyPoints, 0);
}

/** The week day by day, the way a line score gives a game by quarters. */
function ByDay({ matchup: { week, home, away } }: { matchup: MatchupDetail }) {
  const days = daysOf(week);
  return (
    <div className="wide">
      <table className="numbers linescore" aria-label="Points by day">
        <thead>
          <tr>
            <th scope="col">Team</th>
            {days.map((day) => (
              <th scope="col" key={day}>
                {weekday(day)}
              </th>
            ))}
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {[home, away].map((side) => (
            <tr key={side.team.id}>
              <th scope="row">{side.team.name}</th>
              {days.map((day) => {
                const points = onDay(side, day);
                return <td key={day}>{points === null ? "" : formatPoints(points)}</td>;
              })}
              <td>
                <strong>{formatPoints(side.total)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Two teams' lineups for a week, side by side. */
export function MatchupPage() {
  const leagueId = Number(useParams().leagueId);
  const matchupId = Number(useParams().matchupId);
  const matchup = useQuery({
    queryKey: ["league", leagueId, "matchup", matchupId],
    queryFn: () => api.matchup(leagueId, matchupId),
    retry: false,
  });

  const forecast = useForecast(leagueId, matchup.data?.state === "open").data;

  if (matchup.error) return <LoadFailed error={matchup.error} />;
  if (!matchup.data) return <Loading />;
  const { kind, week, state, home, away, winner } = matchup.data;
  const outlook =
    state === "open" ? outlookOf(forecast, week.start, { id: matchupId, home, away }) : null;
  const title = kind === "third_place" ? "Third place" : weekName(matchup.data);
  const filled = (side: MatchupLineup) => side.slots.filter((slot) => slot.lock).length;
  const band = (side: MatchupLineup) => ({
    name: side.team.name,
    seed: side.seed,
    outlook: side === home ? outlook?.home : outlook?.away,
    score: state === "upcoming" ? null : side.total,
    note:
      state === "final"
        ? side.team.owner.name
        : `${side.team.owner.name} · ${filled(side)} of ${side.slots.length} locked`,
  });

  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}/schedule`}>← Schedule</Link>
      </p>
      <p className="kicker">
        {title} · {describeWeek(week)}
        {state === "open" ? ` · closes ${describeMoment(week.closesAt)}` : ""}
      </p>
      <h1>
        {home.team.name} vs {away.team.name}
      </h1>
      <ScoreBand
        sides={[band(home), band(away)]}
        {...(winner === null
          ? {}
          : { winner: winner === "home" ? 0 : winner === "away" ? 1 : null })}
      />
      <p className="week-total">
        <strong>{standing(matchup.data)}</strong>
      </p>
      {outlook ? (
        <p className="fine">
          The chances come from playing the rest of the week out 2,000 times. Every game to come is
          drawn from the player's last 30, a game in progress goes on from what he has in it so far,
          and each team locks the way a careful manager would, bench included.
        </p>
      ) : null}
      {state === "upcoming" ? null : <ByDay matchup={matchup.data} />}
      <div className="sides">
        <Side leagueId={leagueId} week={week.start} side={home} />
        <Side leagueId={leagueId} week={week.start} side={away} />
      </div>
    </>
  );
}
