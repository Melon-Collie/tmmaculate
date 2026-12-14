import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type LeaguePlayer, PLAYER_PAGE_SIZE, type PlayerFilters } from "../api.ts";
import { ActAsCommissioner, useActing } from "../commissioner.tsx";
import { PlayerRow } from "../players.tsx";
import { useMe } from "../session.ts";
import { Choice, ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";
import { ClaimForm, runTime } from "../waivers.tsx";
import { useLeague } from "./LeaguePage.tsx";

/** Every NBA player as the league sees them, and where free agents are added from. */
export function Players() {
  const leagueId = Number(useParams().leagueId);
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const me = useMe().data;
  const league = useLeague(leagueId);
  const [filters, setFilters] = useState<PlayerFilters>({
    // A player's own page links here with his name filled in.
    search: params.get("search") ?? "",
    position: "",
    availability: "available",
    sort: "points",
  });

  const list = useInfiniteQuery({
    queryKey: ["league", leagueId, "players", filters],
    queryFn: ({ pageParam }) => api.players(leagueId, filters, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.length * PLAYER_PAGE_SIZE;
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
  });

  const hasWaivers = league.data !== undefined && league.data.waivers !== "none";
  const waivers = useQuery({
    queryKey: ["league", leagueId, "waivers"],
    queryFn: () => api.waivers(leagueId),
    enabled: hasWaivers,
  });
  const [claiming, setClaiming] = useState<number | null>(null);

  const add = useMutation({
    mutationFn: ({ teamId, player }: { teamId: number; player: LeaguePlayer }) =>
      api.addPlayer(leagueId, teamId, player.id),
    // Whether it worked or someone else got there first, the list has changed.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });

  const acting = useActing(leagueId);
  if (league.error) return <LoadFailed error={league.error} />;
  if (!league.data || !me) return <Loading />;

  const { teams, rosterSize, commissionerId, draftStatus } = league.data;
  // Until a draft is over, it is the only way onto a roster.
  const drafting = draftStatus !== null && draftStatus !== "done";
  // Filling other teams is the commissioner's only in commissioner mode.
  const isCommissioner = commissionerId === me.id && acting;
  const mine = teams.find((team) => team.owner.id === me.id);
  // The commissioner can fill any team, picked here or by the link that led here.
  const asked = teams.find((team) => team.id === Number(params.get("team")));
  const closed = drafting || league.data.endedAt !== null;
  const team = closed ? undefined : ((isCommissioner ? asked : undefined) ?? mine);
  const full = team ? team.playerCount >= rosterSize : true;
  // A claim is a team's own to make. The commissioner filling someone else's
  // team does not wait for one.
  const claimsFor = team && mine && team.id === mine.id ? mine : undefined;
  const claimed = new Set(waivers.data?.claims.map((claim) => claim.player.id));
  const faabLeft = waivers.data?.teams.find((row) => row.team.id === mine?.id)?.faabLeft ?? null;

  const set = (change: Partial<PlayerFilters>) => setFilters({ ...filters, ...change });
  const players = list.data?.pages.flatMap((page) => page.players) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;

  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>Players</h1>

      {drafting ? (
        <p>
          The league is drafting, so players can only be drafted.{" "}
          <Link to={`/leagues/${leagueId}/draft`}>Go to the draft</Link>
        </p>
      ) : null}

      {team ? (
        <p>
          Adding to{" "}
          {isCommissioner && teams.length > 1 ? (
            <select
              aria-label="Team to add players to"
              value={team.id}
              onChange={(event) => setParams({ team: event.target.value }, { replace: true })}
            >
              {teams.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          ) : (
            <Link to={`/leagues/${leagueId}/teams/${team.id}`}>{team.name}</Link>
          )}
          , which has {team.playerCount} of {rosterSize} players.
          {full ? " Drop one to make room." : ""}
        </p>
      ) : null}
      {closed || teams.length < 2 ? null : (
        <ActAsCommissioner leagueId={leagueId} label="Add players to any team" />
      )}
      {hasWaivers && !closed ? (
        <p className="muted">
          A player marked "on waivers" or "by claim" has to be claimed.{" "}
          <Link to={`/leagues/${leagueId}/waivers`}>
            How waivers work here
            {claimed.size > 0
              ? `, and your ${claimed.size === 1 ? "claim" : `${claimed.size} claims`}`
              : ""}
          </Link>
        </p>
      ) : null}

      <div className="filters">
        <Field
          label="Search by name"
          type="search"
          value={filters.search}
          onChange={(event) => set({ search: event.target.value })}
        />
        <Choice
          label="Position"
          value={filters.position}
          options={{ "": "All", G: "Guards", F: "Forwards", C: "Centers" }}
          onChange={(position) => set({ position })}
        />
        <Choice
          label="Show"
          value={filters.availability}
          options={{ available: "Free agents", all: "Everyone" }}
          onChange={(availability) => set({ availability })}
        />
        <Choice
          label="Sort by"
          value={filters.sort}
          options={{
            points: "Season points",
            average: "Points a game",
            draft: "Draft rank",
            name: "Name",
          }}
          onChange={(sort) => set({ sort })}
        />
      </div>

      <ErrorNote error={list.error ?? add.error} />
      {list.isPending ? (
        <Loading />
      ) : players.length === 0 ? (
        <p>No players match.</p>
      ) : (
        <>
          <p className="muted" role="status">
            {total} {total === 1 ? "player" : "players"}
          </p>
          <ul className="cards">
            {players.map((player) => {
              const runsAt = player.fantasyTeam ? null : player.claimRunsAt;
              const mustClaim = runsAt !== null && claimsFor !== undefined;
              return (
                <PlayerRow
                  key={player.id}
                  player={player}
                  below={
                    mustClaim && claiming === player.id ? (
                      <ClaimForm
                        league={league.data}
                        teamId={claimsFor.id}
                        player={player}
                        runsAt={runsAt}
                        faabLeft={faabLeft}
                        onDone={() => setClaiming(null)}
                      />
                    ) : null
                  }
                >
                  {player.fantasyTeam ? (
                    <span className="muted owner">{player.fantasyTeam.name}</span>
                  ) : mustClaim ? (
                    <span className="claimable">
                      <span className="muted">
                        {league.data.freeAgents === "claims" ? "By claim" : "On waivers"}
                      </span>
                      <span className="muted">{runTime(runsAt)}</span>
                      {claimed.has(player.id) ? (
                        <Link to={`/leagues/${leagueId}/waivers`}>Claim in</Link>
                      ) : claiming === player.id ? null : (
                        <button
                          className="button"
                          type="button"
                          aria-label={`Claim ${player.name}`}
                          onClick={() => setClaiming(player.id)}
                        >
                          Claim
                        </button>
                      )}
                    </span>
                  ) : team ? (
                    <button
                      className="button"
                      type="button"
                      aria-label={`Add ${player.name}`}
                      disabled={full || add.isPending}
                      onClick={() => add.mutate({ teamId: team.id, player })}
                    >
                      Add
                    </button>
                  ) : null}
                </PlayerRow>
              );
            })}
          </ul>
          {list.hasNextPage ? (
            <p className="actions">
              <button
                className="button"
                type="button"
                disabled={list.isFetchingNextPage}
                onClick={() => list.fetchNextPage()}
              >
                Show more
              </button>
            </p>
          ) : null}
        </>
      )}
    </>
  );
}
