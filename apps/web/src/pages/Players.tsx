import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  api,
  type League,
  type LeaguePlayer,
  PLAYER_PAGE_SIZE,
  type PlayerFilters,
} from "../api.ts";
import { PlayerRow } from "../players.tsx";
import { useMe } from "../session.ts";
import { Choice, ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";
import { DropChoice, runTime } from "../waivers.tsx";
import { useLeague } from "./LeaguePage.tsx";

/**
 * Putting in a claim for a player who cannot simply be added: what to bid,
 * in a league that goes by bids, and whom to drop for him.
 */
function ClaimForm({
  league,
  teamId,
  player,
  runsAt,
  faabLeft,
  onDone,
}: {
  league: League;
  teamId: number;
  player: LeaguePlayer;
  runsAt: string;
  /** What the team has left to bid with. Null in a league that does not use bids. */
  faabLeft: number | null;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const team = useQuery({
    queryKey: ["league", league.id, "team", teamId],
    queryFn: () => api.team(league.id, teamId),
  });
  const [bid, setBid] = useState("0");
  const [dropId, setDropId] = useState<number | null>(null);
  const claim = useMutation({
    mutationFn: () =>
      api.claimPlayer(league.id, {
        playerId: player.id,
        dropPlayerId: dropId,
        ...(faabLeft === null ? {} : { bid: Number(bid) }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["league", league.id, "waivers"] });
      onDone();
    },
  });
  if (team.error) return <ErrorNote error={team.error} />;
  if (!team.data) return <Loading />;
  const full = team.data.players.length >= league.rosterSize;

  return (
    <form
      className="claim"
      aria-label={`Claim ${player.name}`}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        claim.mutate();
      }}
    >
      <p className="muted">
        Claims for {player.name} are settled {runTime(runsAt)}. Nobody else sees yours until then.
      </p>
      {faabLeft === null ? null : (
        <Field
          label="Your bid, in dollars"
          hint={`You have $${faabLeft} left. You pay only if you get him.`}
          type="number"
          min={0}
          max={faabLeft}
          value={bid}
          onChange={(event) => setBid(event.target.value)}
          required
        />
      )}
      <DropChoice
        label={full ? "Drop if you get him (your roster is full)" : "Drop if you get him"}
        roster={team.data.players}
        value={dropId}
        onChange={setDropId}
        required={full}
      />
      <ErrorNote error={claim.error} />
      <p className="actions">
        <button className="button primary" type="submit" disabled={claim.isPending}>
          Put in the claim
        </button>
        <button className="button" type="button" onClick={onDone}>
          Cancel
        </button>
      </p>
    </form>
  );
}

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

  if (league.error) return <LoadFailed error={league.error} />;
  if (!league.data || !me) return <Loading />;

  const { teams, rosterSize, commissionerId, draftStatus } = league.data;
  // Until a draft is over, it is the only way onto a roster.
  const drafting = draftStatus !== null && draftStatus !== "done";
  const isCommissioner = commissionerId === me.id;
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
