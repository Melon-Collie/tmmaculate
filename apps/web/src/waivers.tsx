// How waivers are worded and the pieces of a claim, wherever they appear.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { api, type FreeAgentRule, type League, type LeaguePlayer, type WaiverType } from "./api.ts";
import { plural } from "./trades.tsx";
import { ErrorNote, Field, Loading, type Option } from "./ui.tsx";

export const WAIVER_OPTIONS: Record<WaiverType, Option> = {
  none: ["None", "The first team to add a player gets him."],
  rolling: [
    "A waiver order",
    "Of the teams that claim a player, the highest in the order gets him and goes to the back.",
  ],
  faab: ["Blind bids", "The highest bid gets him, out of a budget for the season."],
};

export const FREE_AGENT_OPTIONS: Record<FreeAgentRule, Option> = {
  open: ["At once", "The first team to add him gets him."],
  claims: ["By claim", "Settled with the rest at the daily run."],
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

type WaiverRules = Pick<
  League,
  "waivers" | "freeAgents" | "waiverDays" | "waiverHour" | "faabBudget"
>;

/** "8 in the morning", "noon", "11 at night": an hour of the day in words. */
export function hourName(hour: number): string {
  if (hour === 0) return "midnight";
  if (hour === 12) return "noon";
  if (hour < 12) return `${hour} in the morning`;
  if (hour < 18) return `${hour - 12} in the afternoon`;
  return `${hour - 12} at night`;
}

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
  const daily = `Claims are settled every day at ${hourName(league.waiverHour)} Eastern.`;
  const settled =
    league.waivers === "faab"
      ? `${daily} The highest bid gets the player and pays it; equal bids go by the waiver order, and whoever wins goes to the back of it. Every team has $${league.faabBudget} for the season, and nobody sees a bid until it is settled.`
      : `${daily} The team highest in the waiver order gets the player, and then goes to the back of it.`;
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

/**
 * Putting in a claim for a player who cannot simply be added: what to bid,
 * in a league that goes by bids, and whom to drop for him.
 */
export function ClaimForm({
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
