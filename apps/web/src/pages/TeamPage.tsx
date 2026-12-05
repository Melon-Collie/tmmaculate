import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { api, type LeaguePlayer } from "../api.ts";
import { PlayerRow } from "../players.tsx";
import { useMe } from "../session.ts";
import { ErrorNote, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

/** One team in a league: who is on it, and for its owner, dropping and adding. */
export function TeamPage() {
  const leagueId = Number(useParams().leagueId);
  const teamId = Number(useParams().teamId);
  const queryClient = useQueryClient();
  const me = useMe().data;
  const league = useLeague(leagueId);
  const team = useQuery({
    queryKey: ["league", leagueId, "team", teamId],
    queryFn: () => api.team(leagueId, teamId),
    retry: false,
  });

  const drop = useMutation({
    mutationFn: (player: LeaguePlayer) => api.dropPlayer(leagueId, teamId, player.id),
    onSuccess: (roster) => queryClient.setQueryData(["league", leagueId, "team", teamId], roster),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });

  const error = league.error ?? team.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !team.data || !me) return <Loading />;

  const { name, owner, players, rosterSize } = team.data;
  const mine = owner.id === me.id;
  const { draftStatus } = league.data;
  // Until a draft is over, it is the only way onto or off a roster.
  const drafting = draftStatus !== null && draftStatus !== "done";
  const canChange = !drafting && (mine || league.data.commissionerId === me.id);

  return (
    <>
      <p>
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>{name}</h1>
      <p className="muted">
        {mine ? "Your team" : owner.name} · {players.length} of {rosterSize} players
      </p>

      <p className="actions">
        <Link className="button" to={`/leagues/${leagueId}/teams/${teamId}/lineup`}>
          This week's lineup
        </Link>
      </p>

      <ErrorNote error={drop.error} />
      {players.length === 0 ? (
        <p>
          {mine ? "You have no players yet." : "This team has no players yet."}
          {drafting ? (
            <>
              {" "}
              <Link to={`/leagues/${leagueId}/draft`}>Go to the draft</Link>
            </>
          ) : null}
        </p>
      ) : (
        <ul className="cards">
          {players.map((player) => (
            <PlayerRow key={player.id} player={player}>
              {canChange ? (
                <button
                  className="button danger"
                  type="button"
                  aria-label={`Drop ${player.name}`}
                  disabled={drop.isPending}
                  onClick={() => {
                    if (window.confirm(`Drop ${player.name}? Anyone can then add him.`)) {
                      drop.mutate(player);
                    }
                  }}
                >
                  Drop
                </button>
              ) : null}
            </PlayerRow>
          ))}
        </ul>
      )}

      {canChange ? (
        <p className="actions">
          <Link className="button primary" to={`/leagues/${leagueId}/players?team=${teamId}`}>
            Add players
          </Link>
        </p>
      ) : null}
    </>
  );
}
