import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { api, type MatchupDetail, type MatchupLineup } from "../api.ts";
import { describeMoment, describeWeek, formatPoints } from "../lineups.ts";
import { SlotList } from "../slots.tsx";
import { LoadFailed, Loading } from "../ui.tsx";

/** How the matchup stands, in a sentence. */
function standing({ state, home, away }: MatchupDetail): string {
  if (state === "upcoming") return "Not started yet.";
  const [ahead, behind] = home.total >= away.total ? [home, away] : [away, home];
  const margin = formatPoints(ahead.total - behind.total);
  if (ahead.total === behind.total) return state === "final" ? "Final: a tie." : "Level so far.";
  return state === "final"
    ? `Final: ${ahead.team.name} won by ${margin}.`
    : `${ahead.team.name} leads by ${margin}.`;
}

function Side({ leagueId, week, side }: { leagueId: number; week: string; side: MatchupLineup }) {
  return (
    <section>
      <h2 className="row">
        <span>
          {side.team.name} <span className="muted">{side.team.owner.name}</span>
        </span>
        <span className="slot-points">{formatPoints(side.total)}</span>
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

/** Two teams' lineups for a week, side by side. */
export function MatchupPage() {
  const leagueId = Number(useParams().leagueId);
  const matchupId = Number(useParams().matchupId);
  const matchup = useQuery({
    queryKey: ["league", leagueId, "matchup", matchupId],
    queryFn: () => api.matchup(leagueId, matchupId),
    retry: false,
  });

  if (matchup.error) return <LoadFailed error={matchup.error} />;
  if (!matchup.data) return <Loading />;
  const { number, week, state, home, away } = matchup.data;

  return (
    <>
      <p>
        <Link to={`/leagues/${leagueId}/schedule`}>← Schedule</Link>
      </p>
      <h1>
        {home.team.name} vs {away.team.name}
      </h1>
      <p className="muted">
        Week {number} · {describeWeek(week)}
        {state === "open" ? ` · closes ${describeMoment(week.closesAt)}` : ""}
      </p>
      <p className="week-total">
        <strong>{standing(matchup.data)}</strong>
      </p>
      <div className="sides">
        <Side leagueId={leagueId} week={week.start} side={home} />
        <Side leagueId={leagueId} week={week.start} side={away} />
      </div>
    </>
  );
}
