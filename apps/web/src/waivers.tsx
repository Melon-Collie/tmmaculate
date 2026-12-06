// How waivers are worded and the pieces of a claim, wherever they appear.
import { useId } from "react";
import type { FreeAgentRule, League, LeaguePlayer, WaiverType } from "./api.ts";
import { plural } from "./trades.tsx";

export const WAIVER_OPTIONS: Record<WaiverType, string> = {
  none: "None: the first team to add a player gets him",
  rolling: "A waiver order: whoever wins goes to the back",
  faab: "Blind bids out of a budget for the season",
};

export const FREE_AGENT_OPTIONS: Record<FreeAgentRule, string> = {
  open: "At once: the first team to add him gets him",
  claims: "By claim, settled with the rest each morning",
};

const runFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "Wed, Dec 2, 8:00 AM": the moment of a run, in the reader's own time. */
export const runTime = (iso: string) => runFormat.format(new Date(iso));

type WaiverRules = Pick<League, "waivers" | "freeAgents" | "waiverDays" | "faabBudget">;

/** How the league shares out the players nobody has, in a few sentences. */
export function waiverRules(league: WaiverRules): string[] {
  if (league.waivers === "none") {
    return ["This league has no waivers: the first team to add a free agent gets him."];
  }
  const waiting =
    league.waiverDays === 0
      ? "A player a team drops is not held on waivers."
      : `A player a team drops is on waivers for ${plural(league.waiverDays, "day")}, and so is everyone a draft leaves over.`;
  const others =
    league.freeAgents === "claims"
      ? "Every other free agent has to be claimed too."
      : "Any other free agent goes to the first team that adds him.";
  const settled =
    league.waivers === "faab"
      ? `Claims are settled every morning at 8 Eastern. The highest bid gets the player and pays it; equal bids go by the waiver order, and whoever wins goes to the back of it. Every team has $${league.faabBudget} for the season, and nobody sees a bid until it is settled.`
      : "Claims are settled every morning at 8 Eastern. The team highest in the waiver order gets the player, and then goes to the back of it.";
  return [`${waiting} ${others}`, settled];
}

/** Choosing the player a claim lets go, or nobody. */
export function DropChoice({
  label,
  roster,
  value,
  onChange,
  required = false,
}: {
  label: string;
  roster: readonly Pick<LeaguePlayer, "id" | "name">[];
  value: number | null;
  onChange: (playerId: number | null) => void;
  /** The roster is full: somebody has to go. */
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value ?? ""}
        required={required}
        onChange={(event) =>
          onChange(event.target.value === "" ? null : Number(event.target.value))
        }
      >
        <option value="">{required ? "Choose a player" : "Nobody"}</option>
        {roster.map((player) => (
          <option key={player.id} value={player.id}>
            {player.name}
          </option>
        ))}
      </select>
    </div>
  );
}
