import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { api, type LeaguePlayer } from "../api.ts";
import { ActAsCommissioner, useActing } from "../commissioner.tsx";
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

  const keep = useMutation({
    mutationFn: (playerIds: number[]) => api.setKeepers(leagueId, teamId, playerIds),
    onSuccess: (roster) => queryClient.setQueryData(["league", leagueId, "team", teamId], roster),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });

  const drop = useMutation({
    mutationFn: (player: LeaguePlayer) => api.dropPlayer(leagueId, teamId, player.id),
    onSuccess: (roster) => queryClient.setQueryData(["league", leagueId, "team", teamId], roster),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });

  const acting = useActing(leagueId);
  const error = league.error ?? team.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !team.data || !me) return <Loading />;

  const { name, owner, players, rosterSize, keepers, keepersOpen } = team.data;
  const mine = owner.id === me.id;
  const { draftStatus, waivers, waiverDays, freeAgents } = league.data;
  /** What becomes of a player the team lets go. */
  const afterDrop =
    waivers !== "none" && waiverDays > 0
      ? `He goes on waivers for ${waiverDays} ${waiverDays === 1 ? "day" : "days"}, and any team can claim him.`
      : waivers !== "none" && freeAgents === "claims"
        ? "Any team can then claim him."
        : "Anyone can then add him.";
  const ended = league.data.endedAt !== null;
  // Another team's players are the commissioner's to change only in commissioner mode.
  const allowed = !ended && (mine || (league.data.commissionerId === me.id && acting));
  // Until a draft is over, it is the only way onto or off a roster.
  const drafting = draftStatus !== null && draftStatus !== "done";
  const canChange = !drafting && allowed;
  const canKeep = keepersOpen && allowed;
  const kept = players.filter((player) => player.keeper).map((player) => player.id);

  return (
    <>
      <p className="back">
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
        {mine || ended || draftStatus === "active" || draftStatus === "paused" ? null : (
          <Link className="button" to={`/leagues/${leagueId}/trades/new?with=${teamId}`}>
            Propose a trade
          </Link>
        )}
      </p>

      {mine ? null : <ActAsCommissioner leagueId={leagueId} label="Manage this team" />}

      {keepersOpen && players.length > 0 ? (
        <section>
          <h2>
            Keepers{" "}
            <span className="muted">
              ({kept.length} of {keepers} chosen)
            </span>
          </h2>
          <p className="muted">
            When the league's draft starts, {mine ? "you keep" : "this team keeps"} the players
            marked here and everyone else can be drafted. With none marked, the best{" "}
            {keepers === 1 ? "one is" : `${keepers} are`} kept. Each keeper costs the team's last
            pick.
          </p>
        </section>
      ) : null}

      <ErrorNote error={keep.error ?? drop.error} />
      {players.length === 0 ? (
        <p>
          {ended
            ? "This team had no players."
            : mine
              ? "You have no players yet."
              : "This team has no players yet."}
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
              {canKeep ? (
                <button
                  className="button"
                  type="button"
                  aria-pressed={player.keeper}
                  aria-label={`Keep ${player.name}`}
                  disabled={keep.isPending || (!player.keeper && kept.length >= keepers)}
                  onClick={() =>
                    keep.mutate(
                      player.keeper ? kept.filter((id) => id !== player.id) : [...kept, player.id],
                    )
                  }
                >
                  {player.keeper ? "Keeping" : "Keep"}
                </button>
              ) : null}
              {canChange ? (
                <button
                  className="button danger"
                  type="button"
                  aria-label={`Drop ${player.name}`}
                  disabled={drop.isPending}
                  onClick={() => {
                    if (window.confirm(`Drop ${player.name}? ${afterDrop}`)) {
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
