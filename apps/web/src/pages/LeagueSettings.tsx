import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import {
  api,
  type FreeAgentRule,
  type League,
  type LineupSlot,
  type Tiebreaker,
  type TradeReview,
  type WaiverType,
} from "../api.ts";
import { SLOT_ORDER } from "../lineups.ts";
import { draftOf, problemIn, rulesOf, ScoringEditor } from "../scoring.tsx";
import { seasonName } from "../seasons.ts";
import { useMe } from "../session.ts";
import { REVIEW_OPTIONS } from "../trades.tsx";
import { Choice, ErrorNote, Field, LoadFailed, Loading, type Option } from "../ui.tsx";
import { FREE_AGENT_OPTIONS, hourName, WAIVER_OPTIONS } from "../waivers.tsx";
import { useLeague } from "./LeaguePage.tsx";

const SLOT_FIELDS: Record<LineupSlot, string> = {
  G: "Guards",
  F: "Forwards",
  C: "Centers",
  UTIL: "Utility (any position)",
};

/**
 * Passing things on: the league to another commissioner, and a team to a
 * new owner. Neither is undone from here, so both ask first.
 */
function Handovers({ league }: { league: League }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const others = league.teams.filter((team) => team.owner.id !== league.commissionerId);
  const [next, setNext] = useState("");
  const updated = (data: League) => queryClient.setQueryData(["league", league.id], data);
  const hand = useMutation({
    mutationFn: (userId: string) => api.setCommissioner(league.id, userId),
    onSuccess: (data) => {
      updated(data);
      // The settings are the new commissioner's now.
      navigate(`/leagues/${league.id}`);
    },
  });
  const offer = useMutation({
    mutationFn: ({ teamId, on }: { teamId: number; on: boolean }) =>
      api.offerTeam(league.id, teamId, on),
    onSuccess: updated,
  });
  if (others.length === 0) return null;
  const chosen = others.find((team) => team.owner.id === next);

  return (
    <>
      <section>
        <h2>Hand the league over</h2>
        <p>
          Makes someone else the commissioner. You keep your team and become a member like any
          other; only they can hand it back.
        </p>
        <Choice
          label="New commissioner"
          value={next}
          options={{
            "": "Choose a member",
            ...Object.fromEntries(
              others.map((team) => [team.owner.id, `${team.owner.name} (${team.name})`]),
            ),
          }}
          onChange={setNext}
        />
        <ErrorNote error={hand.error} />
        <button
          className="button"
          type="button"
          disabled={!chosen || hand.isPending}
          onClick={() => {
            if (
              chosen &&
              window.confirm(
                `Make ${chosen.owner.name} the commissioner of ${league.name}? You will no longer be able to change its settings.`,
              )
            ) {
              hand.mutate(chosen.owner.id);
            }
          }}
        >
          Hand the league over
        </button>
      </section>

      <section>
        <h2>Give a team a new owner</h2>
        <p>
          For someone who has left, or wants out. Make a link for their team and send it to whoever
          takes over: when they open it the team is theirs as it stands, and its old owner is out of
          the league. A link works once.
        </p>
        <ErrorNote error={offer.error} />
        <ul className="cards" aria-label="Teams to hand over">
          {others.map((team) => {
            const link = team.handoverCode
              ? `${window.location.origin}/take-over/${team.handoverCode}`
              : null;
            return (
              <li key={team.id}>
                <div className="row">
                  <div>
                    <strong>{team.name}</strong>
                    <span className="muted">{team.owner.name}</span>
                  </div>
                  <button
                    className="button"
                    type="button"
                    aria-label={
                      link ? `Take back the link for ${team.name}` : `Make a link for ${team.name}`
                    }
                    disabled={offer.isPending}
                    onClick={() => offer.mutate({ teamId: team.id, on: link === null })}
                  >
                    {link ? "Take the link back" : "Make a link"}
                  </button>
                </div>
                {link ? (
                  <Field
                    label={`Link for ${team.name}`}
                    readOnly
                    value={link}
                    onFocus={(event) => event.target.select()}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

const TIEBREAKER_OPTIONS: Record<Tiebreaker, Option> = {
  points: ["Points scored", "Of teams with the same record, the one that scored more is ahead."],
  head_to_head: [
    "Head to head",
    "Of teams with the same record, the one that did better in their own games is ahead; then points scored.",
  ],
};

function SettingsForm({ league }: { league: League }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState(league.name);
  const [maxTeams, setMaxTeams] = useState(String(league.maxTeams));
  const [rosterSize, setRosterSize] = useState(String(league.rosterSize));
  const [keepers, setKeepers] = useState(String(league.keepers));
  const [tiebreaker, setTiebreaker] = useState<Tiebreaker>(league.tiebreaker);
  const [tradeReview, setTradeReview] = useState<TradeReview>(league.tradeReview);
  const [reviewHours, setReviewHours] = useState(String(league.tradeReviewHours));
  const [waivers, setWaivers] = useState<WaiverType>(league.waivers);
  const [freeAgents, setFreeAgents] = useState<FreeAgentRule>(league.freeAgents);
  const [waiverDays, setWaiverDays] = useState(String(league.waiverDays));
  const [waiverHour, setWaiverHour] = useState(String(league.waiverHour));
  const [tradeDeadline, setTradeDeadline] = useState(league.tradeDeadline ?? "");
  const [faabBudget, setFaabBudget] = useState(String(league.faabBudget));
  const [slots, setSlots] = useState(
    () =>
      Object.fromEntries(
        SLOT_ORDER.map((slot) => [slot, String(league.lineupSlots[slot])]),
      ) as Record<LineupSlot, string>,
  );
  const [scoring, setScoring] = useState(() => draftOf(league.scoringRules));
  const lineupSize = SLOT_ORDER.reduce((sum, slot) => sum + (Number(slots[slot]) || 0), 0);

  const save = useMutation({
    mutationFn: () =>
      api.updateLeague(league.id, {
        name,
        maxTeams: Number(maxTeams),
        rosterSize: Number(rosterSize),
        keepers: Number(keepers),
        tiebreaker,
        tradeReview,
        ...(tradeReview === "league" ? { tradeReviewHours: Number(reviewHours) } : {}),
        tradeDeadline: tradeDeadline === "" ? null : tradeDeadline,
        waivers,
        ...(waivers === "none"
          ? {}
          : { freeAgents, waiverDays: Number(waiverDays), waiverHour: Number(waiverHour) }),
        ...(waivers === "faab" ? { faabBudget: Number(faabBudget) } : {}),
        lineupSlots: {
          G: Number(slots.G),
          F: Number(slots.F),
          C: Number(slots.C),
          UTIL: Number(slots.UTIL),
        },
        scoringRules: rulesOf(scoring),
      }),
    onSuccess: async (updated) => {
      queryClient.setQueryData(["league", league.id], updated);
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      navigate(`/leagues/${league.id}`);
    },
  });

  const nextSeason = useMutation({
    mutationFn: () => api.startNextSeason(league.id),
    onSuccess: async (next) => {
      queryClient.setQueryData(["league", next.id], next);
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      await queryClient.invalidateQueries({ queryKey: ["league", league.id] });
      navigate(`/leagues/${next.id}`);
    },
  });

  const remove = useMutation({
    mutationFn: () => api.deleteLeague(league.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: ["league", league.id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      navigate("/");
    },
  });

  const [problem, setProblem] = useState<string | null>(null);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found = problemIn(scoring);
    setProblem(found);
    if (!found) save.mutate();
  }

  return (
    <>
      <form onSubmit={onSubmit}>
        <Field
          label="League name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          required
        />
        <Field
          label="Number of teams"
          type="number"
          min={Math.max(2, league.teams.length)}
          max={30}
          value={maxTeams}
          onChange={(event) => setMaxTeams(event.target.value)}
          required
        />
        <Field
          label="Players per team"
          hint="The most players one team can hold."
          type="number"
          min={1}
          max={30}
          value={rosterSize}
          onChange={(event) => setRosterSize(event.target.value)}
          required
        />
        <Field
          label="Keepers per team"
          hint="How many players a team keeps when a draft starts. 0 for a fresh draft; the whole roster for a dynasty league. Each one costs the team its last pick."
          type="number"
          min={0}
          max={Number(rosterSize) || 30}
          value={keepers}
          onChange={(event) => setKeepers(event.target.value)}
          required
        />
        <Choice
          label="Standings tiebreaker"
          value={tiebreaker}
          options={TIEBREAKER_OPTIONS}
          onChange={setTiebreaker}
        />
        <Choice
          label="Who reviews trades"
          value={tradeReview}
          options={REVIEW_OPTIONS}
          onChange={setTradeReview}
        />
        {tradeReview === "league" ? (
          <Field
            label="Hours to vote on a trade"
            hint="How long an agreed trade waits. It is stopped when half of the teams that are not in it vote against it, and goes through otherwise."
            type="number"
            min={1}
            max={168}
            value={reviewHours}
            onChange={(event) => setReviewHours(event.target.value)}
            required
          />
        ) : null}
        <Field
          label="Trade deadline"
          hint="The last day a trade can be offered or accepted, US Eastern time. A trade agreed on by then still goes through. Leave it empty for no deadline."
          type="date"
          value={tradeDeadline}
          onChange={(event) => setTradeDeadline(event.target.value)}
        />
        <Choice label="Waivers" value={waivers} options={WAIVER_OPTIONS} onChange={setWaivers} />
        {waivers === "none" ? null : (
          <>
            <Field
              label="Days on waivers"
              hint="How long a player a team drops, and everyone a draft leaves over, can only be claimed. 0 to hold nobody."
              type="number"
              min={0}
              max={7}
              value={waiverDays}
              onChange={(event) => setWaiverDays(event.target.value)}
              required
            />
            <Field
              label="Hour claims are settled"
              hint={`Once a day, US Eastern time, on a 24-hour clock: 8 is 8 in the morning and 20 is 8 at night. Now ${hourName(Number(waiverHour) || 0)}. Claims already waiting are settled at the new hour.`}
              type="number"
              min={0}
              max={23}
              value={waiverHour}
              onChange={(event) => setWaiverHour(event.target.value)}
              required
            />
            <Choice
              label="Other free agents are picked up"
              value={freeAgents}
              options={FREE_AGENT_OPTIONS}
              onChange={setFreeAgents}
            />
          </>
        )}
        {waivers === "faab" ? (
          <Field
            label="Bidding budget per team, in dollars"
            hint="What each team has to bid with over the whole season. What a team has already spent still counts."
            type="number"
            min={0}
            max={10000}
            value={faabBudget}
            onChange={(event) => setFaabBudget(event.target.value)}
            required
          />
        ) : null}
        <fieldset className="scoring weights">
          <legend>Lineup</legend>
          <p className="muted">
            One game per slot counts toward a team's score each week, so this lineup counts{" "}
            {lineupSize} {lineupSize === 1 ? "game" : "games"}. It cannot be larger than the roster.
          </p>
          {SLOT_ORDER.map((slot) => (
            <label key={slot}>
              <span>{SLOT_FIELDS[slot]}</span>
              <input
                type="number"
                min={0}
                max={10}
                step={1}
                inputMode="numeric"
                value={slots[slot]}
                onChange={(event) => setSlots({ ...slots, [slot]: event.target.value })}
                required
              />
            </label>
          ))}
        </fieldset>
        <ScoringEditor draft={scoring} onChange={setScoring} />
        {problem ? (
          <p role="alert" className="error">
            {problem}
          </p>
        ) : (
          <ErrorNote error={save.error} />
        )}
        <p className="actions">
          <button className="button primary" type="submit" disabled={save.isPending}>
            Save settings
          </button>
          <Link className="button" to={`/leagues/${league.id}`}>
            Cancel
          </Link>
        </p>
      </form>

      <Handovers league={league} />

      <section>
        <h2>Next season</h2>
        <p>
          Starts the {seasonName(league.season + 1)} season as a new league with the same settings,
          teams and owners. {seasonName(league.season)} stays as it ended, for everyone to look back
          at, and can no longer change.{" "}
          {league.keepers > 0
            ? `Every team takes its roster along and keeps up to ${league.keepers} of its players when the new season's draft starts.`
            : "Rosters start empty. To have teams keep players, set keepers above and save first."}
        </p>
        <p className="muted">
          It can start once the schedule's last week has closed. Deleting the new season opens this
          one again.
        </p>
        <ErrorNote error={nextSeason.error} />
        <button
          className="button"
          type="button"
          disabled={nextSeason.isPending}
          onClick={() => {
            if (
              window.confirm(
                `Start the ${seasonName(league.season + 1)} season? ${seasonName(league.season)} will no longer change.`,
              )
            ) {
              nextSeason.mutate();
            }
          }}
        >
          Start the {seasonName(league.season + 1)} season
        </button>
      </section>

      <section>
        <h2>Delete this league</h2>
        <p>
          This removes the {seasonName(league.season)} season of the league and every team in it for
          good. Its other seasons stay.
        </p>
        <ErrorNote error={remove.error} />
        <button
          className="button danger"
          type="button"
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(`Delete ${league.name} for everyone? This can't be undone.`)) {
              remove.mutate();
            }
          }}
        >
          Delete league
        </button>
      </section>
    </>
  );
}

/** A season that is over has nothing to set; it can only be deleted. */
function PastSeason({ league }: { league: League }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.deleteLeague(league.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: ["league", league.id] });
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      navigate("/");
    },
  });
  const season = seasonName(league.season);
  return (
    <>
      <p className="back">
        <Link to={`/leagues/${league.id}`}>← {league.name}</Link>
      </p>
      <h1>
        {league.name} {season}
      </h1>
      <p>This season is over, so its settings can no longer change.</p>
      <section>
        <h2>Delete this season</h2>
        <p>
          This removes the {season} season and its results for good. The league's other seasons
          stay.
        </p>
        <ErrorNote error={remove.error} />
        <button
          className="button danger"
          type="button"
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(`Delete the ${season} season for everyone? This can't be undone.`)) {
              remove.mutate();
            }
          }}
        >
          Delete season
        </button>
      </section>
    </>
  );
}

export function LeagueSettings() {
  const leagueId = Number(useParams().leagueId);
  const me = useMe().data;
  const league = useLeague(leagueId);

  if (league.error) return <LoadFailed error={league.error} />;
  if (!league.data || !me) return <Loading />;
  // Only the commissioner has settings to change; the API refuses anyone else.
  if (league.data.commissionerId !== me.id) return <Navigate to={`/leagues/${leagueId}`} replace />;

  if (league.data.endedAt) return <PastSeason league={league.data} />;
  return (
    <>
      <h1>{league.data.name} settings</h1>
      <SettingsForm league={league.data} />
    </>
  );
}
