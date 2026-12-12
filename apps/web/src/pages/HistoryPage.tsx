import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { api, type LeagueHistory } from "../api.ts";
import { describeWeek, formatPoints } from "../lineups.ts";
import { seasonName } from "../seasons.ts";
import { LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

const record = (row: { wins: number; losses: number; ties: number }) =>
  `${row.wins}-${row.losses}-${row.ties}`;

/** The Sunday that ends the week starting on this Monday. */
function endOf(week: string): string {
  const end = new Date(`${week}T12:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 6);
  return end.toISOString().slice(0, 10);
}

/** How one season ended, from first to last. */
function Season({
  season,
  linked,
}: {
  season: LeagueHistory["seasons"][number];
  /** Whether the reader had a team in it, and so may open it. */
  linked: boolean;
}) {
  const name = `${seasonName(season.season)} season`;
  const champion = season.teams.find((row) => row.champion);
  return (
    <section aria-label={name}>
      <h2>
        {linked ? <Link to={`/leagues/${season.leagueId}`}>{name}</Link> : name}{" "}
        {season.over ? null : <span className="muted">(being played)</span>}
      </h2>
      {champion ? (
        <p className="week-total">
          <strong>Champion: {champion.team.name}</strong>{" "}
          <span className="muted">({champion.team.owner.name})</span>
        </p>
      ) : null}
      {season.teams.length === 0 ? (
        <p className="muted">No week of it has been played.</p>
      ) : (
        <table className="standings" aria-label={`How the ${name} ended`}>
          <thead>
            <tr>
              <th scope="col">
                <abbr title="Place">#</abbr>
              </th>
              <th scope="col">Team</th>
              <th scope="col">Owner</th>
              <th scope="col">
                <abbr title="Wins, losses, ties">W-L-T</abbr>
              </th>
              <th scope="col">
                <abbr title="Points for">PF</abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            {season.teams.map((row) => (
              <tr key={row.team.id}>
                <td>{row.place}</td>
                <th scope="row">{row.team.name}</th>
                <td>{row.team.owner.name}</td>
                <td>{record(row)}</td>
                <td>{formatPoints(row.pointsFor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A league over all of its seasons: who won, and what everyone has done. */
export function HistoryPage() {
  const leagueId = Number(useParams().leagueId);
  const league = useLeague(leagueId);
  const history = useQuery({
    queryKey: ["league", leagueId, "history"],
    queryFn: () => api.history(leagueId),
  });
  const error = league.error ?? history.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !history.data) return <Loading />;
  const { seasons, owners, bestWeek } = history.data;
  const mine = new Set(league.data.seasons.map((one) => one.leagueId));

  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>History</h1>
      {owners.length === 0 ? (
        <p className="muted">Nothing has been played yet. This fills in as weeks close.</p>
      ) : (
        <section aria-labelledby="all-time-heading">
          <h2 id="all-time-heading">All time</h2>
          <table className="standings" aria-label="All time">
            <thead>
              <tr>
                <th scope="col">Owner</th>
                <th scope="col">Seasons</th>
                <th scope="col">Titles</th>
                <th scope="col">
                  <abbr title="Wins, losses, ties">W-L-T</abbr>
                </th>
                <th scope="col">
                  <abbr title="Points for">PF</abbr>
                </th>
              </tr>
            </thead>
            <tbody>
              {owners.map((row) => (
                <tr key={row.owner.id}>
                  <th scope="row">{row.owner.name}</th>
                  <td>{row.seasons}</td>
                  <td>{row.championships}</td>
                  <td>{record(row)}</td>
                  <td>{formatPoints(row.pointsFor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="fine">
            Regular season games only. A season counts once a week of it has closed, and the one
            being played counts as it stands.
          </p>
          {bestWeek ? (
            <p>
              The most anyone has scored in a week is{" "}
              <strong>{formatPoints(bestWeek.points)}</strong>, by {bestWeek.team.name} (
              {bestWeek.team.owner.name}) in the week of{" "}
              {describeWeek({ start: bestWeek.week, end: endOf(bestWeek.week) })},{" "}
              {seasonName(bestWeek.season)}.
            </p>
          ) : null}
        </section>
      )}
      {seasons.map((season) => (
        <Season key={season.leagueId} season={season} linked={mine.has(season.leagueId)} />
      ))}
    </>
  );
}
