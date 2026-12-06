import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, type League, type Trade, type TradeSide } from "../api.ts";
import { pickLabel, plural, reviewRule } from "../trades.tsx";
import { ErrorNote, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const moment = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** Where a trade stands, in words for the person looking at it. */
function standing(trade: Trade, myTeamId: number): string {
  const closed = trade.closedAt ? day.format(new Date(trade.closedAt)) : "";
  switch (trade.status) {
    case "proposed":
      return trade.to.team.id === myTeamId
        ? "Offered to you"
        : `Waiting for ${trade.to.team.name} to answer`;
    case "accepted":
      if (trade.review === "commissioner") return "Agreed · waiting for the commissioner";
      return trade.reviewEndsAt
        ? `Agreed · goes through ${moment.format(new Date(trade.reviewEndsAt))} unless the league votes it down`
        : "Agreed";
    case "completed":
      return `Done ${closed}`;
    case "declined":
      return `Declined ${closed}`;
    case "withdrawn":
      return `Withdrawn ${closed}`;
    case "rejected":
      return `Rejected by the commissioner ${closed}`;
    case "vetoed":
      return `Voted down by the league ${closed}`;
    case "void":
      return `Called off ${closed}`;
  }
}

function Side({ side }: { side: TradeSide }) {
  const given = [
    ...side.players.map((player) => ({
      key: `p${player.id}`,
      name: player.name,
      facts: [player.position, player.nbaTeam].filter(Boolean).join(" · "),
    })),
    ...side.picks.map((pick) => ({
      key: `${pick.season}-${pick.round}-${pick.originalTeam.id}`,
      name: pickLabel(pick, side.team.id),
      facts: "",
    })),
  ];
  return (
    <div className="trade-side">
      <h3>{side.team.name} gives</h3>
      <ul>
        {given.map((item) => (
          <li key={item.key}>
            <strong>{item.name}</strong>
            {item.facts ? <span className="muted"> · {item.facts}</span> : null}
          </li>
        ))}
      </ul>
      {side.drops.length > 0 ? (
        <p className="muted">
          and drops {side.drops.map((player) => player.name).join(", ")} to make room
        </p>
      ) : null}
    </div>
  );
}

/**
 * Accepting a trade that would leave the team with too many players: its
 * owner says whom the team drops.
 */
function AcceptWithDrops({
  league,
  trade,
  over,
  onAccept,
  onCancel,
  pending,
}: {
  league: League;
  trade: Trade;
  over: number;
  onAccept: (dropPlayerIds: number[]) => void;
  onCancel: () => void;
  pending: boolean;
}) {
  const team = useQuery({
    queryKey: ["league", league.id, "team", trade.to.team.id],
    queryFn: () => api.team(league.id, trade.to.team.id),
  });
  const [drops, setDrops] = useState<number[]>([]);
  if (team.error) return <ErrorNote error={team.error} />;
  if (!team.data) return <Loading />;
  const leaving = new Set(trade.to.players.map((player) => player.id));
  const choices = team.data.players.filter((player) => !leaving.has(player.id));
  return (
    <fieldset className="drops">
      <legend>Make room</legend>
      <p>
        With this trade you would have {plural(league.rosterSize + over, "player")}, and the league
        allows {league.rosterSize}. Choose {plural(over, "player")} to drop.
      </p>
      {choices.map((player) => (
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
      <p className="actions">
        <button
          className="button primary"
          type="button"
          disabled={pending || drops.length < over}
          onClick={() => onAccept(drops)}
        >
          Accept and drop
        </button>
        <button className="button" type="button" onClick={onCancel}>
          Cancel
        </button>
      </p>
    </fieldset>
  );
}

function TradeCard({
  league,
  trade,
  myTeamId,
}: {
  league: League;
  trade: Trade;
  myTeamId: number;
}) {
  const queryClient = useQueryClient();
  const [choosingDrops, setChoosingDrops] = useState(false);
  const act = useMutation({
    mutationFn: (work: () => Promise<Trade>) => work(),
    // A trade moves players and picks, which nearly every page of the league shows.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", league.id] }),
  });
  const run = (work: () => Promise<Trade>) => act.mutate(work);

  // How far over the limit accepting would put the viewer's team.
  const held = league.teams.find((team) => team.id === trade.to.team.id)?.playerCount ?? 0;
  const over = held - trade.to.players.length + trade.from.players.length - league.rosterSize;
  const { can, vetoes } = trade;

  return (
    <li>
      <p className="trade-standing">
        <strong>
          {trade.from.team.name} and {trade.to.team.name}
        </strong>
        <span className="muted">{standing(trade, myTeamId)}</span>
        {trade.status === "void" && trade.reason ? (
          <span className="muted">{trade.reason}</span>
        ) : null}
        {vetoes && (trade.status === "accepted" || trade.status === "vetoed") ? (
          <span className="muted">
            {plural(vetoes.count, "vote")} against · {vetoes.needed} stop
            {vetoes.needed === 1 ? "s" : ""} it
            {vetoes.mine ? " · you voted against" : ""}
          </span>
        ) : null}
      </p>
      <div className="trade-sides">
        <Side side={trade.from} />
        <Side side={trade.to} />
      </div>
      <ErrorNote error={act.error} />
      {choosingDrops ? (
        <AcceptWithDrops
          league={league}
          trade={trade}
          over={over}
          pending={act.isPending}
          onAccept={(drops) => run(() => api.acceptTrade(league.id, trade.id, drops))}
          onCancel={() => setChoosingDrops(false)}
        />
      ) : null}
      {Object.values(can).some(Boolean) && !choosingDrops ? (
        <p className="actions">
          {can.accept ? (
            <button
              className="button primary"
              type="button"
              disabled={act.isPending}
              onClick={() => {
                if (over > 0) setChoosingDrops(true);
                else if (window.confirm(`Accept this trade with ${trade.from.team.name}?`)) {
                  run(() => api.acceptTrade(league.id, trade.id, []));
                }
              }}
            >
              Accept
            </button>
          ) : null}
          {can.decline ? (
            <button
              className="button"
              type="button"
              disabled={act.isPending}
              onClick={() => run(() => api.declineTrade(league.id, trade.id))}
            >
              Decline
            </button>
          ) : null}
          {can.withdraw ? (
            <button
              className="button"
              type="button"
              disabled={act.isPending}
              onClick={() => run(() => api.withdrawTrade(league.id, trade.id))}
            >
              Withdraw
            </button>
          ) : null}
          {can.decide ? (
            <>
              <button
                className="button primary"
                type="button"
                disabled={act.isPending}
                onClick={() => {
                  if (window.confirm("Approve this trade? It goes through at once.")) {
                    run(() => api.decideTrade(league.id, trade.id, "approve"));
                  }
                }}
              >
                Approve
              </button>
              <button
                className="button danger"
                type="button"
                disabled={act.isPending}
                onClick={() => {
                  if (window.confirm("Reject this trade?")) {
                    run(() => api.decideTrade(league.id, trade.id, "reject"));
                  }
                }}
              >
                Reject
              </button>
            </>
          ) : null}
          {can.veto ? (
            <button
              className={vetoes?.mine ? "button" : "button danger"}
              type="button"
              disabled={act.isPending}
              onClick={() => run(() => api.vetoTrade(league.id, trade.id, !vetoes?.mine))}
            >
              {vetoes?.mine ? "Take back your vote" : "Vote against"}
            </button>
          ) : null}
        </p>
      ) : null}
    </li>
  );
}

/** A league's trades: the viewer's own offers and everything two teams agreed on. */
export function TradesPage() {
  const leagueId = Number(useParams().leagueId);
  const league = useLeague(leagueId);
  const trades = useQuery({
    queryKey: ["league", leagueId, "trades"],
    queryFn: () => api.trades(leagueId),
    retry: false,
  });

  const error = league.error ?? trades.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !trades.data) return <Loading />;

  const { myTeamId, tradeReview, tradeReviewHours, closed } = trades.data;
  const open = trades.data.trades.filter(
    (trade) => trade.status === "proposed" || trade.status === "accepted",
  );
  const past = trades.data.trades.filter((trade) => !open.includes(trade));
  const alone = league.data.teams.length < 2;

  return (
    <>
      <p>
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>Trades</h1>
      <p className="muted">
        Teams trade players and draft picks. {reviewRule(tradeReview, tradeReviewHours)}
      </p>
      {closed ? (
        <p role="status">{closed}</p>
      ) : alone ? (
        <p>There is nobody to trade with until another team joins.</p>
      ) : (
        <p className="actions">
          <Link className="button primary" to={`/leagues/${leagueId}/trades/new`}>
            Propose a trade
          </Link>
        </p>
      )}

      <section>
        <h2>Open</h2>
        {open.length === 0 ? (
          <p className="muted">No trades are waiting for anyone.</p>
        ) : (
          <ul className="cards" aria-label="Open trades">
            {open.map((trade) => (
              <TradeCard key={trade.id} league={league.data} trade={trade} myTeamId={myTeamId} />
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 ? (
        <section>
          <h2>Earlier</h2>
          <ul className="cards" aria-label="Earlier trades">
            {past.map((trade) => (
              <TradeCard key={trade.id} league={league.data} trade={trade} myTeamId={myTeamId} />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
