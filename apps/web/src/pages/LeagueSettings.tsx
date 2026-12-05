import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { api, type League, type LineupSlot } from "../api.ts";
import { SLOT_ORDER } from "../lineups.ts";
import { draftOf, problemIn, rulesOf, ScoringEditor } from "../scoring.tsx";
import { useMe } from "../session.ts";
import { ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

const SLOT_FIELDS: Record<LineupSlot, string> = {
  G: "Guards",
  F: "Forwards",
  C: "Centers",
  UTIL: "Utility (any position)",
};

function SettingsForm({ league }: { league: League }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState(league.name);
  const [maxTeams, setMaxTeams] = useState(String(league.maxTeams));
  const [rosterSize, setRosterSize] = useState(String(league.rosterSize));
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

      <section>
        <h2>Delete this league</h2>
        <p>This removes the league and every team in it for good.</p>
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

export function LeagueSettings() {
  const leagueId = Number(useParams().leagueId);
  const me = useMe().data;
  const league = useLeague(leagueId);

  if (league.error) return <LoadFailed error={league.error} />;
  if (!league.data || !me) return <Loading />;
  // Only the commissioner has settings to change; the API refuses anyone else.
  if (league.data.commissionerId !== me.id) return <Navigate to={`/leagues/${leagueId}`} replace />;

  return (
    <>
      <h1>{league.data.name} settings</h1>
      <SettingsForm league={league.data} />
    </>
  );
}
