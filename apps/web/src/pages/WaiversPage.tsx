import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, type League, type LeagueWaivers, type WaiverClaim } from "../api.ts";
import { ActAsCommissioner, useActing } from "../commissioner.tsx";
import { PlayerName, positionLabel } from "../players.tsx";
import { ErrorNote, LoadFailed, Loading } from "../ui.tsx";
import { DropChoice, runTime, waiverRules } from "../waivers.tsx";
import { useLeague } from "./LeaguePage.tsx";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

const facts = (player: WaiverClaim["player"]) =>
  [positionLabel(player), player.nbaTeam].filter(Boolean).join(" · ");

/** One of the viewer's pending claims, with what can still be changed about it. */
function PendingClaim({
  league,
  waivers,
  claim,
  place,
}: {
  league: League;
  waivers: LeagueWaivers;
  claim: WaiverClaim;
  /** Where it stands among the team's claims, from 0. */
  place: number;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [bid, setBid] = useState(String(claim.bid ?? 0));
  const [dropId, setDropId] = useState(claim.drop?.id ?? null);
  const team = useQuery({
    queryKey: ["league", league.id, "team", waivers.myTeamId],
    queryFn: () => api.team(league.id, waivers.myTeamId),
    enabled: editing,
  });
  const act = useMutation({
    mutationFn: (work: () => Promise<LeagueWaivers>) => work(),
    onSuccess: (after) => {
      queryClient.setQueryData(["league", league.id, "waivers"], after);
      setEditing(false);
    },
    // The claim may have been settled in the meantime, which moves players.
    onError: () => queryClient.invalidateQueries({ queryKey: ["league", league.id] }),
  });
  const ids = waivers.claims.map((one) => one.id);
  const moved = (by: -1 | 1) => {
    const order = [...ids];
    const other = order[place + by];
    if (other === undefined) return order;
    order[place + by] = claim.id;
    order[place] = other;
    return order;
  };
  const faabLeft = waivers.teams.find((row) => row.team.id === waivers.myTeamId)?.faabLeft ?? null;

  return (
    <li>
      <div className="row">
        <div>
          <strong>
            {place + 1}. <PlayerName player={claim.player} />
          </strong>
          <span className="muted">{facts(claim.player)}</span>
          <span className="muted">
            {claim.bid === null ? "" : `Bid $${claim.bid} · `}
            {claim.drop ? `Drops ${claim.drop.name} · ` : ""}
            {claim.runsAt ? `Settled ${runTime(claim.runsAt)}` : ""}
          </span>
        </div>
      </div>
      <ErrorNote error={act.error} />
      {editing ? (
        <form
          className="claim"
          aria-label={`Change the claim for ${claim.player.name}`}
          onSubmit={(event) => {
            event.preventDefault();
            act.mutate(() =>
              api.changeClaim(league.id, claim.id, {
                dropPlayerId: dropId,
                ...(claim.bid === null ? {} : { bid: Number(bid) }),
              }),
            );
          }}
        >
          {claim.bid === null ? null : (
            <div className="field">
              <label htmlFor={`bid-${claim.id}`}>Your bid, in dollars</label>
              <input
                id={`bid-${claim.id}`}
                type="number"
                min={0}
                max={faabLeft ?? undefined}
                value={bid}
                onChange={(event) => setBid(event.target.value)}
                required
              />
              {faabLeft === null ? null : <small>You have ${faabLeft} left.</small>}
            </div>
          )}
          {team.data ? (
            <DropChoice
              label="Drop if you get him"
              roster={team.data.players}
              value={dropId}
              onChange={setDropId}
              required={dropId === null && team.data.players.length >= league.rosterSize}
            />
          ) : (
            <Loading />
          )}
          <p className="actions">
            <button className="button primary" type="submit" disabled={act.isPending}>
              Save
            </button>
            <button className="button" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </p>
        </form>
      ) : (
        <p className="actions">
          <button
            className="button"
            type="button"
            aria-label={`Move the claim for ${claim.player.name} up`}
            disabled={act.isPending || place === 0}
            onClick={() => act.mutate(() => api.orderClaims(league.id, moved(-1)))}
          >
            Up
          </button>
          <button
            className="button"
            type="button"
            aria-label={`Move the claim for ${claim.player.name} down`}
            disabled={act.isPending || place === ids.length - 1}
            onClick={() => act.mutate(() => api.orderClaims(league.id, moved(1)))}
          >
            Down
          </button>
          <button
            className="button"
            type="button"
            aria-label={`Change the claim for ${claim.player.name}`}
            onClick={() => setEditing(true)}
          >
            Change
          </button>
          <button
            className="button danger"
            type="button"
            aria-label={`Cancel the claim for ${claim.player.name}`}
            disabled={act.isPending}
            onClick={() => act.mutate(() => api.cancelClaim(league.id, claim.id))}
          >
            Cancel claim
          </button>
        </p>
      )}
    </li>
  );
}

/**
 * The commissioner's hand on one team's row: moving it in the order, and
 * saying what it has left to bid with.
 */
function OrderControls({
  leagueId,
  waivers,
  place,
}: {
  leagueId: number;
  waivers: LeagueWaivers;
  /** Where the team stands in the order, from 0. */
  place: number;
}) {
  const queryClient = useQueryClient();
  const row = waivers.teams[place];
  const [left, setLeft] = useState(String(row?.faabLeft ?? 0));
  const act = useMutation({
    mutationFn: (work: () => Promise<LeagueWaivers>) => work(),
    onSuccess: (after) => queryClient.setQueryData(["league", leagueId, "waivers"], after),
    onError: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId, "waivers"] }),
  });
  if (!row) return null;
  const moved = (by: -1 | 1) => {
    const order = waivers.teams.map((one) => one.team.id);
    const other = order[place + by];
    if (other === undefined) return order;
    order[place + by] = row.team.id;
    order[place] = other;
    return order;
  };
  return (
    <div className="order-controls">
      <button
        className="button"
        type="button"
        aria-label={`Move ${row.team.name} up`}
        disabled={act.isPending || place === 0}
        onClick={() => act.mutate(() => api.setWaiverOrder(leagueId, moved(-1)))}
      >
        Up
      </button>
      <button
        className="button"
        type="button"
        aria-label={`Move ${row.team.name} down`}
        disabled={act.isPending || place === waivers.teams.length - 1}
        onClick={() => act.mutate(() => api.setWaiverOrder(leagueId, moved(1)))}
      >
        Down
      </button>
      {row.faabLeft === null ? null : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            act.mutate(() => api.setWaiverBudget(leagueId, row.team.id, Number(left)));
          }}
        >
          <label>
            <span>Dollars {row.team.name} has left</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={waivers.faabBudget}
              value={left}
              onChange={(event) => setLeft(event.target.value)}
              required
            />
          </label>
          <button className="button" type="submit" disabled={act.isPending}>
            Set
          </button>
        </form>
      )}
      <ErrorNote error={act.error} />
    </div>
  );
}

/** The league's waiver order and budgets, and the viewer's own claims. */
export function WaiversPage() {
  const leagueId = Number(useParams().leagueId);
  const acting = useActing(leagueId);
  const league = useLeague(leagueId);
  const waivers = useQuery({
    queryKey: ["league", leagueId, "waivers"],
    queryFn: () => api.waivers(leagueId),
  });

  const error = league.error ?? waivers.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !waivers.data) return <Loading />;
  const { type, nextRunAt, closed, teams, claims, results, myTeamId } = waivers.data;

  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>Waivers</h1>
      {waiverRules({ ...waivers.data, waivers: type }).map((rule) => (
        <p key={rule}>{rule}</p>
      ))}
      {nextRunAt ? (
        <p>
          The next run is <strong>{runTime(nextRunAt)}</strong>.
        </p>
      ) : null}
      {closed && type !== "none" ? <p role="status">{closed}</p> : null}

      {type === "none" ? null : (
        <>
          <section aria-labelledby="claims-heading">
            <h2 id="claims-heading">Your claims</h2>
            {claims.length === 0 ? (
              <p className="muted">
                You have no claims waiting.{" "}
                <Link to={`/leagues/${leagueId}/players`}>Find a player to claim</Link>
              </p>
            ) : (
              <>
                <p className="muted">
                  {type === "faab"
                    ? "Higher bids are settled first. Between equal bids of your own, the one higher up this list goes first."
                    : "When your turn comes it goes to the claim highest up this list that can still win."}
                </p>
                <ul className="cards">
                  {claims.map((claim, place) => (
                    <PendingClaim
                      key={claim.id}
                      league={league.data}
                      waivers={waivers.data}
                      claim={claim}
                      place={place}
                    />
                  ))}
                </ul>
              </>
            )}
          </section>

          <section aria-labelledby="order-heading">
            <h2 id="order-heading">Waiver order</h2>
            <ol className="waiver-order">
              {teams.map((row, place) => (
                <li key={row.team.id}>
                  <Link to={`/leagues/${leagueId}/teams/${row.team.id}`}>{row.team.name}</Link>
                  {row.team.id === myTeamId ? " (you)" : ""}
                  {row.faabLeft === null ? null : (
                    <span className="muted"> · ${row.faabLeft} left</span>
                  )}
                  {acting ? (
                    <OrderControls leagueId={leagueId} waivers={waivers.data} place={place} />
                  ) : null}
                </li>
              ))}
            </ol>
            <ActAsCommissioner leagueId={leagueId} label="Change the order or a budget" />
          </section>
        </>
      )}

      {results.length > 0 ? (
        <section aria-labelledby="results-heading">
          <h2 id="results-heading">Your settled claims</h2>
          <ul className="moves">
            {results.map((claim) => (
              <li key={claim.id}>
                <strong>
                  <PlayerName player={claim.player} />
                </strong>{" "}
                {claim.status === "won" ? "won" : "lost"}
                {claim.status === "won" && claim.bid !== null ? ` for $${claim.bid}` : ""}
                {claim.status === "won" && claim.drop ? `, dropping ${claim.drop.name}` : ""}
                {claim.reason ? `: ${claim.reason}` : ""}
                <span className="muted">
                  {claim.processedAt ? day.format(new Date(claim.processedAt)) : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
