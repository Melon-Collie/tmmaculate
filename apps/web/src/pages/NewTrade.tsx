import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  api,
  type League,
  type LeaguePicks,
  type PickRef,
  type TeamRoster,
  type Trade,
  type TradeSide,
} from "../api.ts";
import { positionLabel } from "../players.tsx";
import { pickLabel, plural, reviewRule } from "../trades.tsx";
import { Choice, ErrorNote, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

type Seasons = LeaguePicks["seasons"];

const keyOf = (pick: PickRef) => `${pick.season}:${pick.round}:${pick.originalTeamId}`;

/** The picks a team owns, soonest first. */
function picksOf(seasons: Seasons, teamId: number) {
  return seasons.flatMap((season) =>
    season.picks
      .filter((pick) => pick.owner.id === teamId)
      .map((pick) => ({
        ref: { season: season.season, round: pick.round, originalTeamId: pick.originalTeam.id },
        label: pickLabel({ ...pick, season: season.season }, teamId),
      })),
  );
}

/** One team's players and picks as boxes to tick. */
function Offer({
  legend,
  roster,
  seasons,
  players,
  picks,
  onPlayers,
  onPicks,
}: {
  legend: string;
  roster: TeamRoster;
  seasons: Seasons;
  players: number[];
  picks: PickRef[];
  onPlayers: (ids: number[]) => void;
  onPicks: (picks: PickRef[]) => void;
}) {
  const owned = picksOf(seasons, roster.id);
  const chosen = new Set(picks.map(keyOf));
  return (
    <fieldset className="offer">
      <legend>{legend}</legend>
      {roster.players.length === 0 ? <p className="muted">No players.</p> : null}
      {roster.players.map((player) => (
        <label className="check" key={player.id}>
          <input
            type="checkbox"
            checked={players.includes(player.id)}
            onChange={(event) =>
              onPlayers(
                event.target.checked
                  ? [...players, player.id]
                  : players.filter((id) => id !== player.id),
              )
            }
          />
          <span>
            {player.name}{" "}
            <span className="muted">
              {[positionLabel(player), player.nbaTeam].filter(Boolean).join(" · ")}
            </span>
          </span>
        </label>
      ))}
      {owned.length > 0 ? (
        <details>
          <summary>
            Draft picks{" "}
            <span className="muted">
              ({chosen.size} of {owned.length} chosen)
            </span>
          </summary>
          {owned.map((pick) => (
            <label className="check" key={keyOf(pick.ref)}>
              <input
                type="checkbox"
                checked={chosen.has(keyOf(pick.ref))}
                onChange={(event) =>
                  onPicks(
                    event.target.checked
                      ? [...picks, pick.ref]
                      : picks.filter((one) => keyOf(one) !== keyOf(pick.ref)),
                  )
                }
              />
              <span>{pick.label}</span>
            </label>
          ))}
        </details>
      ) : null}
    </fieldset>
  );
}

/** What a side of an offer gives, as the boxes that are ticked for it. */
const playersOf = (side: TradeSide | undefined) => side?.players.map((player) => player.id) ?? [];
const refsOf = (side: TradeSide | undefined): PickRef[] =>
  side?.picks.map((pick) => ({
    season: pick.season,
    round: pick.round,
    originalTeamId: pick.originalTeam.id,
  })) ?? [];

function Builder({
  league,
  mine,
  theirs,
  seasons,
  answering,
}: {
  league: League;
  mine: TeamRoster;
  theirs: TeamRoster;
  seasons: Seasons;
  /** The offer this one answers: it starts as that offer, to be changed. */
  answering?: Trade | undefined;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [givePlayers, setGivePlayers] = useState(() => playersOf(answering?.to));
  const [givePicks, setGivePicks] = useState(() => refsOf(answering?.to));
  const [getPlayers, setGetPlayers] = useState(() => playersOf(answering?.from));
  const [getPicks, setGetPicks] = useState(() => refsOf(answering?.from));
  const [drops, setDrops] = useState<number[]>([]);

  // A player being traded away is not one to drop.
  const dropping = drops.filter((id) => !givePlayers.includes(id));
  const sizeAfter = mine.players.length - givePlayers.length + getPlayers.length;
  const over = sizeAfter - league.rosterSize;
  const gives = givePlayers.length + givePicks.length;
  const gets = getPlayers.length + getPicks.length;

  const propose = useMutation({
    mutationFn: () =>
      api.proposeTrade(league.id, {
        toTeamId: theirs.id,
        give: { playerIds: givePlayers, picks: givePicks },
        get: { playerIds: getPlayers, picks: getPicks },
        dropPlayerIds: over > 0 ? dropping : [],
        ...(answering ? { counterTo: answering.id } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["league", league.id, "trades"] });
      navigate(`/leagues/${league.id}/trades`);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    propose.mutate();
  }

  return (
    <form className="trade-form" onSubmit={onSubmit}>
      <Offer
        legend="You give"
        roster={mine}
        seasons={seasons}
        players={givePlayers}
        picks={givePicks}
        onPlayers={setGivePlayers}
        onPicks={setGivePicks}
      />
      <Offer
        legend={`${theirs.name} gives`}
        roster={theirs}
        seasons={seasons}
        players={getPlayers}
        picks={getPicks}
        onPlayers={setGetPlayers}
        onPicks={setGetPicks}
      />
      {over > 0 ? (
        <fieldset className="drops">
          <legend>Make room</legend>
          <p>
            With this trade you would have {plural(sizeAfter, "player")}, and the league allows{" "}
            {league.rosterSize}. Choose {plural(over, "player")} to drop when it goes through.
          </p>
          {mine.players
            .filter((player) => !givePlayers.includes(player.id))
            .map((player) => (
              <label className="check" key={player.id}>
                <input
                  type="checkbox"
                  checked={drops.includes(player.id)}
                  onChange={(event) =>
                    setDrops(
                      event.target.checked
                        ? [...drops, player.id]
                        : drops.filter((id) => id !== player.id),
                    )
                  }
                />
                <span>Drop {player.name}</span>
              </label>
            ))}
        </fieldset>
      ) : null}
      <p className="muted">
        {gives === 0 || gets === 0
          ? "Both teams have to give something: a player or a draft pick."
          : `You give ${plural(gives, "thing")} and get ${gets}. ${theirs.name} can accept or decline; you can withdraw the offer until then.${answering ? " Sending it declines the offer they made you." : ""}`}
      </p>
      <ErrorNote error={propose.error} />
      <p className="actions">
        <button
          className="button primary"
          type="submit"
          disabled={propose.isPending || gives === 0 || gets === 0 || dropping.length < over}
        >
          {answering ? "Send the counter-offer" : "Send the offer"}
        </button>
        <Link className="button" to={`/leagues/${league.id}/trades`}>
          Cancel
        </Link>
      </p>
    </form>
  );
}

/** Putting together an offer to another team. */
export function NewTrade() {
  const leagueId = Number(useParams().leagueId);
  const [search, setSearch] = useSearchParams();
  const league = useLeague(leagueId);
  const trades = useQuery({
    queryKey: ["league", leagueId, "trades"],
    queryFn: () => api.trades(leagueId),
    retry: false,
  });
  const myTeamId = trades.data?.myTeamId;
  const others = league.data?.teams.filter((team) => team.id !== myTeamId) ?? [];
  // An offer made to this team that is still open can be answered with another.
  const countered = Number(search.get("counter"));
  const answering = trades.data?.trades.find(
    (trade) => trade.id === countered && trade.can.decline && trade.to.team.id === myTeamId,
  );
  const asked = answering ? answering.from.team.id : Number(search.get("with"));
  const withId = others.find((team) => team.id === asked)?.id ?? others[0]?.id;

  const seasons = useQuery({
    queryKey: ["league", leagueId, "picks"],
    queryFn: () => api.picks(leagueId),
  });
  const mine = useQuery({
    queryKey: ["league", leagueId, "team", myTeamId],
    queryFn: () => api.team(leagueId, myTeamId ?? 0),
    enabled: myTeamId !== undefined,
  });
  const theirs = useQuery({
    queryKey: ["league", leagueId, "team", withId],
    queryFn: () => api.team(leagueId, withId ?? 0),
    enabled: myTeamId !== undefined && withId !== undefined,
  });

  const error = league.error ?? trades.error ?? seasons.error ?? mine.error ?? theirs.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !trades.data) return <Loading />;

  const back = (
    <p className="back">
      <Link to={`/leagues/${leagueId}/trades`}>← Trades</Link>
    </p>
  );
  if (trades.data.closed || withId === undefined) {
    return (
      <>
        {back}
        <h1>Propose a trade</h1>
        <p>{trades.data.closed ?? "There is nobody to trade with until another team joins."}</p>
      </>
    );
  }

  return (
    <>
      {back}
      <h1>{answering ? "Make a counter-offer" : "Propose a trade"}</h1>
      <p className="muted">{reviewRule(trades.data.tradeReview, trades.data.tradeReviewHours)}</p>
      {answering ? (
        <p>
          This starts as the offer {answering.from.team.name} made you. Change it to what you would
          agree to.
        </p>
      ) : (
        <Choice
          label="Trade with"
          value={String(withId)}
          options={Object.fromEntries(others.map((team) => [String(team.id), team.name]))}
          onChange={(id) => setSearch({ with: id }, { replace: true })}
        />
      )}
      {mine.data && theirs.data && seasons.data ? (
        // A different team is a different offer: start it from nothing.
        <Builder
          key={withId}
          answering={answering}
          league={league.data}
          mine={mine.data}
          theirs={theirs.data}
          seasons={seasons.data}
        />
      ) : (
        <Loading />
      )}
    </>
  );
}
