import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { Link, useParams } from "react-router";
import { api, type League, type LeagueSchedule } from "../api.ts";
import { describeWeek, formatPoints, weekAfter } from "../lineups.ts";
import { formatChance, MatchupList, useForecast, useSchedule, weekName } from "../matchups.tsx";
import { Choice, ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

const WEEKS_OFFERED = 8;
const MAX_WEEKS = 30;
const MAX_PLAYOFF_TEAMS = 16;

/** How many rounds it takes to get from this many teams to one. */
const roundsFor = (teams: number) => Math.ceil(Math.log2(teams));

/** A usual playoff field for a league of this size: about half of it. */
const usualPlayoffTeams = (teams: number) =>
  teams >= 10 ? 6 : teams >= 6 ? 4 : teams >= 4 ? 2 : 0;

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
  const [playoffTeams, setPlayoffTeams] = useState(String(usualPlayoffTeams(teams)));
  const [bracket, setBracket] = useState<"fixed" | "reseed">("fixed");
  const inPlayoffs = Number(playoffTeams);
  const rounds = inPlayoffs >= 2 ? roundsFor(inPlayoffs) : 0;
  // With four teams or fewer there is only one way to draw the rounds.
  const canReseed = inPlayoffs > 4;

  const playoffChoices: Record<string, string> = { 0: "No playoffs" };
  for (let count = 2; count <= Math.min(teams, MAX_PLAYOFF_TEAMS); count++) {
    playoffChoices[count] = count === teams ? `All ${count} teams` : `Top ${count} teams`;
  }

  const create = useMutation({
    mutationFn: () =>
      api.createSchedule(league.id, {
        firstWeek,
        weeks: Number(weeks),
        playoffTeams: inPlayoffs,
        reseed: canReseed && bracket === "reseed",
      }),
    onSuccess: async (made) => {
      queryClient.setQueryData(["league", league.id, "schedule"], made);
      await queryClient.invalidateQueries({ queryKey: ["league", league.id] });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const after = rounds > 0 ? `, then playoffs for ${inPlayoffs} over ${rounds} more` : "";
    const question = `Make a ${weeks}-week schedule for these ${teams} teams${after}? Nobody can join or leave the league while it has one.`;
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
      <Choice
        label="Playoffs"
        value={playoffTeams}
        options={playoffChoices}
        onChange={setPlayoffTeams}
      />
      {rounds > 0 ? (
        <p className="muted">
          The playoffs take {rounds} more {rounds === 1 ? "week" : "weeks"}, a round each. Teams are
          seeded by the final standings and the loser of each game is out
          {inPlayoffs & (inPlayoffs - 1) ? "; the top seeds sit out the first round" : ""}
          {inPlayoffs >= 4 ? ". The semifinal losers play for third" : ""}. A level game goes to the
          team with the best single game, then to the better seed.
        </p>
      ) : null}
      {canReseed ? (
        <Choice
          label="After each playoff round"
          value={bracket}
          options={{
            fixed: ["Keep the bracket", "Everyone stays on their path."],
            reseed: ["Reseed", "The best seed left plays the worst."],
          }}
          onChange={setBracket}
        />
      ) : null}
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

/**
 * How the forecast has done so far: what it said of each matchup when the
 * week began, against how the week ended. Not there until a week it
 * forecast has closed.
 */
function ForecastRecord({ leagueId }: { leagueId: number }) {
  const record = useQuery({
    queryKey: ["league", leagueId, "forecast", "record"],
    queryFn: () => api.forecastRecord(leagueId),
    retry: false,
  }).data;
  if (!record || record.matchups === 0) return null;
  const { favorites, bands, scoreError } = record;
  return (
    <section>
      <h2>How the forecast has done</h2>
      <p>
        When a week begins, the forecast says who is likelier to win each matchup.{" "}
        {favorites.matchups > 0
          ? `So far its favorite has won ${favorites.won} of ${favorites.matchups}.`
          : "None of those has had a favorite and a winner yet."}
        {scoreError === null
          ? ""
          : ` A team's score has ended ${formatPoints(scoreError)} from the one forecast, on average.`}
      </p>
      {bands.length > 0 ? (
        <table className="standings" aria-label="The forecast's favorites">
          <thead>
            <tr>
              <th scope="col">Chance it gave</th>
              <th scope="col">Matchups</th>
              <th scope="col">Favorite won</th>
            </tr>
          </thead>
          <tbody>
            {bands.map((band) => (
              <tr key={band.from}>
                <th scope="row">
                  {formatChance(band.from)} to {formatChance(band.to)}
                </th>
                <td>{band.matchups}</td>
                <td>{band.won}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

/** The season week by week: who plays whom, and how it went. */
export function SchedulePage() {
  const leagueId = Number(useParams().leagueId);
  const league = useLeague(leagueId);
  const schedule = useSchedule(leagueId);
  const forecast = useForecast(
    leagueId,
    schedule.data?.weeks.some((week) => week.state === "open") ?? false,
  ).data;

  const error = league.error ?? schedule.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !schedule.data) return <Loading />;
  const { weeks, playoffs, canEdit, currentWeek } = schedule.data;

  return (
    <>
      <p className="back">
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
          {playoffs?.champion ? (
            <p className="week-total">
              <strong>Champion: {playoffs.champion.name}</strong>
            </p>
          ) : null}
          {playoffs ? (
            <p className="muted">
              {playoffs.teams === league.data.teams.length
                ? `All ${playoffs.teams} teams`
                : `The top ${playoffs.teams} teams`}{" "}
              make the playoffs.
              {playoffs.rounds > 2
                ? playoffs.reseed
                  ? " After each round the best seed left plays the worst."
                  : " The bracket stays as drawn."
                : ""}
            </p>
          ) : null}
          {weeks.map((week) => (
            <section key={week.start}>
              <h2>
                {weekName(week)}{" "}
                <span className="muted">
                  ({describeWeek(week)}){STATE_WORDS[week.state]}
                </span>
              </h2>
              <MatchupList
                leagueId={leagueId}
                week={week}
                label={weekName(week)}
                forecast={forecast}
              />
            </section>
          ))}
          {weeks.some((week) => week.state === "final") ? (
            <ForecastRecord leagueId={leagueId} />
          ) : null}
          <Discard leagueId={leagueId} schedule={schedule.data} />
        </>
      )}
    </>
  );
}
