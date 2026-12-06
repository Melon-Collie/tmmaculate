// How an NBA player is shown in a list, wherever one appears.
import type { ReactNode } from "react";
import type { LeaguePlayer } from "./api.ts";

export const INJURY_LABELS: Record<NonNullable<LeaguePlayer["injury"]>, string> = {
  out: "Out",
  doubtful: "Doubtful",
  questionable: "Questionable",
  probable: "Probable",
  day_to_day: "Day-to-day",
  suspended: "Suspended",
  other: "Injured",
};

const oneDecimal = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** "25.0 a game · 50 pts", or what to say before a first game. */
function production(player: LeaguePlayer): string {
  if (player.fantasyPointsPerGame === null) return "No games yet";
  return `${oneDecimal.format(player.fantasyPointsPerGame)} a game · ${oneDecimal.format(player.fantasyPoints)} pts`;
}

/**
 * One player as a list row. `children` is what can be done with him, if
 * anything, and `below` what opens under the row when that needs more room.
 */
export function PlayerRow({
  player,
  children,
  below,
}: {
  player: LeaguePlayer;
  children?: ReactNode;
  below?: ReactNode;
}) {
  const facts = [player.nbaTeam ?? "No NBA team", player.position, player.keeper ? "Keeper" : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <li>
      <div className="row">
        <div>
          <strong>{player.name}</strong>
          <span className="muted">
            {facts}
            {player.injury ? (
              <>
                {" · "}
                <span className="injury">{INJURY_LABELS[player.injury]}</span>
              </>
            ) : null}
          </span>
          {player.projection ? (
            <span className="muted">
              Projected {oneDecimal.format(player.projection.pointsPerGame)} a game · from{" "}
              {player.projection.games} {player.projection.games === 1 ? "game" : "games"}
            </span>
          ) : null}
          <span className="muted">{production(player)}</span>
        </div>
        {children}
      </div>
      {below}
    </li>
  );
}
