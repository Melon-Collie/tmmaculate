// How trades and draft picks are worded, wherever they appear.
import type { TradePick, TradeReview, TradeSide } from "./api.ts";
import { PlayerName, positionLabel } from "./players.tsx";
import { seasonName } from "./seasons.ts";
import type { Option } from "./ui.tsx";

/** "2027-28 round 1 pick", with whose it was when that is not who has it. */
export function pickLabel(pick: TradePick, holderId: number): string {
  const whose = pick.originalTeam.id === holderId ? "" : ` (${pick.originalTeam.name}'s)`;
  return `${seasonName(pick.season)} round ${pick.round} pick${whose}`;
}

export const REVIEW_OPTIONS: Record<TradeReview, Option> = {
  none: ["Nobody", "A trade happens when both teams agree."],
  commissioner: ["The commissioner", "A trade both teams agree on waits to be approved."],
  league: ["The league", "A trade both teams agree on can be voted down."],
};

/** What happens to a trade two teams have agreed on, as one sentence. */
export function reviewRule(review: TradeReview, hours: number): string {
  if (review === "commissioner") {
    return "Once both teams agree, a trade waits for the commissioner to approve it.";
  }
  if (review === "league") {
    const time = hours % 24 === 0 ? plural(hours / 24, "day") : plural(hours, "hour");
    return `Once both teams agree, a trade waits ${time} and goes through unless enough of the other teams vote against it.`;
  }
  return "A trade goes through as soon as both teams agree.";
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function Side({ side }: { side: TradeSide }) {
  const given = [
    ...side.players.map((player) => ({
      key: `p${player.id}`,
      name: <PlayerName player={player} />,
      facts: [positionLabel(player), player.nbaTeam].filter(Boolean).join(" · "),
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

/** What each team gives in a trade, side by side when there is room. */
export function TradeSides({ from, to }: { from: TradeSide; to: TradeSide }) {
  return (
    <div className="trade-sides">
      <Side side={from} />
      <Side side={to} />
    </div>
  );
}
