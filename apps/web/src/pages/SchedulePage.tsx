import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { Link, useParams } from "react-router";
import { api, type League, type LeagueSchedule } from "../api.ts";
import { describeWeek, weekAfter } from "../lineups.ts";
import { MatchupList, useSchedule } from "../matchups.tsx";
import { ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

const WEEKS_OFFERED = 8;
const MAX_WEEKS = 30;

const STATE_WORDS = { upcoming: "", open: " · this week", final: " · final" };

/** The commissioner's form for making the schedule. */
function NewSchedule({ league, currentWeek }: { league: League; currentWeek: string }) {
  const queryClient = useQueryClient();
  const firstWeekId = useId();
  const teams = league.teams.length;
  // How long it takes for everyone to have played everyone else once.
  const round = teams % 2 === 0 ? teams - 1 : teams;
  const [firstWeek, setFirstWeek] = useState(currentWeek);
  const [weeks, setWeeks] = useState(String(Math.min(Math.max(round * 2, 1), 20)));

  const create = useMutation({
    mutationFn: () => api.createSchedule(league.id, { firstWeek, weeks: Number(weeks) }),
    onSuccess: async (made) => {
      queryClient.setQueryData(["league", league.id, "schedule"], made);
      await queryClient.invalidateQueries({ queryKey: ["league", league.id] });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const question = `Make a ${weeks}-week schedule for these ${teams} teams? Nobody can join or leave the league while it has one.`;
    if (window.confirm(question)) create.mutate();
  }

  if (teams < 2) {
    return <p>A schedule needs at least two teams. Invite someone first.</p>;
  }
  return (
    <form onSubmit={onSubmit}>
      <p>
        Every week each team plays one other team, and the better lineup wins. The pairs are drawn
        at random
        {teams % 2 === 1 ? ", and with an odd number of teams one sits out each week" : ""}.
      </p>
      <div className="field">
        <label htmlFor={firstWeekId}>First week</label>
        <select
          id={firstWeekId}
          value={firstWeek}
          onChange={(event) => setFirstWeek(event.target.value)}
        >
          {Array.from({ length: WEEKS_OFFERED }, (_, index) => {
            const week = weekAfter(currentWeek, index);
            const text = describeWeek(week);
            return (
              <option key={week.start} value={week.start}>
                {index === 0 ? `This week (${text})` : text}
              </option>
            );
          })}
        </select>
      </div>
      <Field
        label="Number of weeks"
        type="number"
        min={1}
        max={MAX_WEEKS}
        step={1}
        required
        value={weeks}
        onChange={(event) => setWeeks(event.target.value)}
        hint={`With ${teams} teams, everyone plays everyone else once every ${round} ${round === 1 ? "week" : "weeks"}.`}
      />
      <p className="muted">
        Once the schedule is made, nobody can join or leave the league. You can discard it until its
        first week closes.
      </p>
      <ErrorNote error={create.error} />
      <p className="actions">
        <button className="button primary" type="submit" disabled={create.isPending}>
          Make the schedule
        </button>
      </p>
    </form>
  );
}

function Discard({ leagueId, schedule }: { leagueId: number; schedule: LeagueSchedule }) {
  const queryClient = useQueryClient();
  const discard = useMutation({
    mutationFn: () => api.discardSchedule(leagueId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });
  if (!schedule.canEdit || !schedule.canDiscard) return null;
  return (
    <section>
      <ErrorNote error={discard.error} />
      <p className="actions">
        <button
          className="button danger"
          type="button"
          disabled={discard.isPending}
          onClick={() => {
            if (window.confirm("Discard the schedule? Lineups stay as they are.")) {
              discard.mutate();
            }
          }}
        >
          Discard the schedule
        </button>
      </p>
      <p className="muted">
        Discard it to let teams join or leave, then make a new one. This works until the first week
        closes.
      </p>
    </section>
  );
}

/** The season week by week: who plays whom, and how it went. */
export function SchedulePage() {
  const leagueId = Number(useParams().leagueId);
  const league = useLeague(leagueId);
  const schedule = useSchedule(leagueId);

  const error = league.error ?? schedule.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !schedule.data) return <Loading />;
  const { weeks, canEdit, currentWeek } = schedule.data;

  return (
    <>
      <p>
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>Schedule</h1>
      {weeks.length === 0 ? (
        canEdit ? (
          <NewSchedule league={league.data} currentWeek={currentWeek} />
        ) : (
          <p>The commissioner has not made the schedule yet.</p>
        )
      ) : (
        <>
          {weeks.map((week) => (
            <section key={week.start}>
              <h2>
                Week {week.number}{" "}
                <span className="muted">
                  ({describeWeek(week)}){STATE_WORDS[week.state]}
                </span>
              </h2>
              <MatchupList leagueId={leagueId} week={week} label={`Week ${week.number}`} />
            </section>
          ))}
          <Discard leagueId={leagueId} schedule={schedule.data} />
        </>
      )}
    </>
  );
}
