import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type League } from "../api.ts";
import { ActAsCommissioner, useActing } from "../commissioner.tsx";
import { Feed } from "../feed.tsx";
import { describeWeek, formatPoints } from "../lineups.ts";
import {
  formatChance,
  headline,
  inWords,
  MatchupList,
  outlookOf,
  ScoreBand,
  useForecast,
  useSchedule,
  weekName,
} from "../matchups.tsx";
import { PlayingNow, useFollowing } from "../playing.tsx";
import { ScoringTable } from "../scoring.tsx";
import { seasonName } from "../seasons.ts";
import { useMe } from "../session.ts";
import { SlotList } from "../slots.tsx";
import { ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";

export function useLeague(leagueId: number) {
  return useQuery({
    queryKey: ["league", leagueId],
    queryFn: () => api.league(leagueId),
    retry: false,
  });
}

function RenameTeam({
  league,
  team,
  onDone,
}: {
  league: League;
  team: League["teams"][number];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(team.name);
  const rename = useMutation({
    mutationFn: () => api.renameTeam(league.id, team.id, name),
    onSuccess: async (updated) => {
      queryClient.setQueryData(["league", league.id], updated);
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      onDone();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    rename.mutate();
  }

  return (
    <form onSubmit={onSubmit}>
      <Field
        label="Team name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={40}
        required
      />
      <ErrorNote error={rename.error} />
      <p className="actions">
        <button className="button primary" type="submit" disabled={rename.isPending}>
          Save name
        </button>
        <button className="button" type="button" onClick={onDone}>
          Cancel
        </button>
      </p>
    </form>
  );
}

function InviteLink({ league, canReset }: { league: League; canReset: boolean }) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/join/${league.inviteCode}`;

  const reset = useMutation({
    mutationFn: () => api.resetInviteCode(league.id),
    onSuccess: (updated) => {
      queryClient.setQueryData(["league", league.id], updated);
      setCopied(false);
    },
  });

  async function copy() {
    await navigator.clipboard.writeText(link);
    setCopied(true);
  }

  return (
    <section>
      <h2>Invite people</h2>
      <p>Anyone with this link can join while there is room.</p>
      <Field label="Invite link" readOnly value={link} onFocus={(event) => event.target.select()} />
      <ErrorNote error={reset.error} />
      <p className="actions">
        <button className="button" type="button" onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </button>
        {canReset ? (
          <button
            className="button"
            type="button"
            disabled={reset.isPending}
            onClick={() => {
              if (window.confirm("Make a new link? The current link will stop working.")) {
                reset.mutate();
              }
            }}
          >
            Make a new link
          </button>
        ) : null}
      </p>
    </section>
  );
}

/** How much of the feed the league page shows before sending the reader to the rest. */
const FEED_TOP = 5;

/** Which season this is, and the way to the league's other seasons. */
function Seasons({ league }: { league: League }) {
  const others = league.seasons.filter((one) => one.leagueId !== league.id);
  const next = others.find((one) => one.season > league.season);
  return (
    <>
      <p className="fine">
        {seasonName(league.season)} season
        {others.length > 0 ? (
          <>
            {" · "}
            <span>
              {others.map((one, index) => (
                <span key={one.leagueId}>
                  {index > 0 ? ", " : ""}
                  <Link to={`/leagues/${one.leagueId}`}>{seasonName(one.season)}</Link>
                </span>
              ))}
            </span>
          </>
        ) : null}
        {" · "}
        <Link to={`/leagues/${league.id}/history`}>History</Link>
      </p>
      {league.endedAt ? (
        <p className="week-total" role="status">
          <strong>This season is over.</strong> It is kept as it ended and can no longer change.{" "}
          {next ? (
            <Link to={`/leagues/${next.leagueId}`}>Go to the {seasonName(next.season)} season</Link>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

/** The table, once the league has a schedule. */
function Standings({ leagueId }: { leagueId: number }) {
  const standings = useQuery({
    queryKey: ["league", leagueId, "standings"],
    queryFn: () => api.standings(leagueId),
  });
  const champion = useSchedule(leagueId).data?.playoffs?.champion;
  if (!standings.data) return null;
  const { teams, weeksPlayed, weeks, playoffTeams } = standings.data;
  // The column is there once a week has closed with it written down.
  const wasted = teams.some((row) => row.pointsLeft !== null);
  return (
    <section>
      {champion ? (
        <p className="week-total">
          <strong>Champion: {champion.name}</strong>
        </p>
      ) : null}
      <h2>
        Standings{" "}
        <span className="muted">
          (after {weeksPlayed} of {weeks} {weeks === 1 ? "week" : "weeks"})
        </span>
      </h2>
      <table className="standings" aria-label="Standings">
        <thead>
          <tr>
            <th scope="col">
              <abbr title="Rank">#</abbr>
            </th>
            <th scope="col">Team</th>
            <th scope="col">
              <abbr title="Wins, losses, ties">W-L-T</abbr>
            </th>
            <th scope="col">
              <abbr title="Points for">PF</abbr>
            </th>
            <th scope="col">
              <abbr title="Points against">PA</abbr>
            </th>
            {wasted ? (
              <th scope="col">
                <abbr title="Points left on the table: what its best lineups would have added">
                  Left
                </abbr>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {teams.map((row, index) => (
            // The line under the last team that makes the playoffs.
            <tr key={row.team.id} className={index + 1 === playoffTeams ? "cut" : undefined}>
              <td>{row.rank}</td>
              <th scope="row">
                <Link to={`/leagues/${leagueId}/teams/${row.team.id}`}>{row.team.name}</Link>
              </th>
              <td>
                {row.wins}-{row.losses}-{row.ties}
              </td>
              <td>{formatPoints(row.pointsFor)}</td>
              <td>{formatPoints(row.pointsAgainst)}</td>
              {wasted ? (
                <td>{row.pointsLeft === null ? "" : formatPoints(row.pointsLeft)}</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {playoffTeams > 0 && playoffTeams < teams.length ? (
        <p className="muted">The top {playoffTeams} make the playoffs.</p>
      ) : null}
      {/* A phone has no pointer to hold over a heading, so what the columns are is written out. */}
      <p className="fine">
        PF and PA are points for and against.
        {wasted ? " Left is what a team's best lineups would have added." : ""}
      </p>
    </section>
  );
}

/** The viewer's own lineup this week, as it stands, with the way to change it. */
function MyLineup({ leagueId, teamId }: { leagueId: number; teamId: number }) {
  const following = useFollowing();
  const lineup = useQuery({
    queryKey: ["league", leagueId, "lineup", teamId, "current"],
    queryFn: () => api.lineup(leagueId, teamId),
    retry: false,
    refetchInterval: following,
  });
  if (!lineup.data) return null;
  const { slots, week, candidates } = lineup.data;
  const open = slots.filter((slot) => !slot.lock).length;
  const playing = candidates.filter((candidate) => candidate.state === "live");
  return (
    <section>
      <h2>
        Your lineup{" "}
        <span className="muted">
          ({slots.length - open} of {slots.length} locked)
        </span>
      </h2>
      <SlotList slots={slots} label="Your lineup" />
      {playing.length > 0 ? (
        <>
          <h3>Playing now</h3>
          <PlayingNow candidates={playing} />
        </>
      ) : null}
      {week.closed ? null : (
        <p className="actions">
          <Link className="button" to={`/leagues/${leagueId}/teams/${teamId}/lineup`}>
            {open > 0 ? "Lock a game" : "See your week"}
          </Link>
        </p>
      )}
    </section>
  );
}

/**
 * The week being played. With a schedule, the viewer's own matchup leads as
 * a headline and the others follow; without one, every team's score so far,
 * each leading to its lineup.
 */
function ThisWeek({ league, myTeamId }: { league: League; myTeamId: number | undefined }) {
  const leagueId = league.id;
  const me = useMe().data;
  const isCommissioner = league.commissionerId === me?.id;
  const scores = useQuery({
    queryKey: ["league", leagueId, "scores"],
    queryFn: () => api.scores(leagueId),
  });
  const schedule = useSchedule(leagueId);
  const forecast = useForecast(
    leagueId,
    schedule.data?.weeks.some((candidate) => candidate.state === "open") ?? false,
  ).data;
  if (!scores.data || !schedule.data) return null;
  const { week, teams } = scores.data;
  const scheduled = schedule.data.weeks.length > 0;
  const playing = schedule.data.weeks.find((candidate) => candidate.state === "open");
  const over = scheduled && schedule.data.weeks.every((candidate) => candidate.state === "final");
  const schedulePath = `/leagues/${leagueId}/schedule`;
  const lineup = myTeamId === undefined ? null : <MyLineup leagueId={leagueId} teamId={myTeamId} />;

  if (playing) {
    const mine = playing.matchups.find(
      (matchup) => matchup.home.team.id === myTeamId || matchup.away.team.id === myTeamId,
    );
    const others = playing.matchups.filter((matchup) => matchup !== mine);
    const dates = `${weekName(playing)} · ${describeWeek(playing)}`;
    if (!mine) {
      return (
        <>
          <section>
            <h2>
              {weekName(playing)} <span className="muted">({describeWeek(playing)})</span>
            </h2>
            <MatchupList
              leagueId={leagueId}
              week={playing}
              label="This week's matchups"
              forecast={forecast}
            />
          </section>
          {lineup}
        </>
      );
    }
    // The viewer's side first, whichever it is on the schedule.
    const [us, them] =
      mine.home.team.id === myTeamId ? [mine.home, mine.away] : [mine.away, mine.home];
    const locks = (teamId: number) => teams.find((team) => team.id === teamId);
    const outlook = outlookOf(forecast, playing.start, mine);
    const outlooks = outlook && {
      [mine.home.team.id]: outlook.home,
      [mine.away.team.id]: outlook.away,
    };
    const side = (one: typeof us) => {
      const locked = locks(one.team.id);
      return {
        name: one.team.name,
        score: one.score,
        seed: one.seed,
        outlook: outlooks?.[one.team.id],
        ...(locked ? { note: `${locked.locked} of ${locked.slots} locked` } : {}),
      };
    };
    const myChance = outlooks?.[us.team.id]?.chance;
    const mineLocks = locks(us.team.id);
    return (
      <>
        <section aria-label="Your matchup">
          <p className="kicker">{dates}</p>
          <h2 className="lede">
            {us.score === null || them.score === null
              ? `${us.team.name} vs ${them.team.name}`
              : headline(
                  {
                    name: us.team.name,
                    score: us.score,
                    open: mineLocks ? mineLocks.slots - mineLocks.locked : 0,
                  },
                  { name: them.team.name, score: them.score },
                )}
          </h2>
          <ScoreBand
            sides={[side(us), side(them)]}
            to={`/leagues/${leagueId}/matchups/${mine.id}`}
            label={
              myChance === undefined
                ? `Your matchup: ${inWords(mine)}`
                : `Your matchup: ${inWords(mine)}. Your chance of winning: ${formatChance(myChance)}`
            }
          />
        </section>
        {lineup}
        {others.length > 0 || playing.byes.length > 0 ? (
          <section>
            <h2>Around the league</h2>
            {others.length > 0 ? (
              <MatchupList
                leagueId={leagueId}
                week={{ ...playing, matchups: others }}
                label="This week's other matchups"
                forecast={forecast}
              />
            ) : (
              <p className="muted">Bye: {playing.byes.map((team) => team.name).join(", ")}</p>
            )}
          </section>
        ) : null}
      </>
    );
  }
  return (
    <>
      <section>
        <h2>
          This week <span className="muted">({describeWeek(week)})</span>
        </h2>
        {over ? (
          <p>
            The season's last week has been played. <Link to={schedulePath}>See the schedule</Link>
            {isCommissioner ? (
              <>
                {" or "}
                <Link to={`/leagues/${leagueId}/settings`}>start the next season</Link>
              </>
            ) : null}
          </p>
        ) : scheduled ? (
          <p>
            No matchups this week. <Link to={schedulePath}>See the schedule</Link>
          </p>
        ) : isCommissioner ? (
          <p>
            Teams are not playing each other yet. <Link to={schedulePath}>Make the schedule</Link>{" "}
            once everyone has joined.
          </p>
        ) : (
          <p className="muted">The commissioner has not made the schedule yet.</p>
        )}
        <ol className="cards" aria-label="This week's scores">
          {teams.map((team) => (
            <li key={team.id}>
              <Link to={`/leagues/${leagueId}/teams/${team.id}/lineup`}>
                <span className="row">
                  <span>
                    <strong>{team.name}</strong>{" "}
                    <span className="muted">
                      {team.locked} of {team.slots} locked
                    </span>
                  </span>
                  <span className="slot-points">{formatPoints(team.total)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>
      {over ? null : lineup}
    </>
  );
}

export function LeaguePage() {
  const leagueId = Number(useParams().leagueId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe().data;
  const league = useLeague(leagueId);
  const acting = useActing(leagueId);
  const schedule = useSchedule(leagueId);
  const [renaming, setRenaming] = useState(false);

  const removeTeam = useMutation({
    mutationFn: (team: League["teams"][number]) => api.removeTeam(leagueId, team.id),
    onSuccess: async (_, team) => {
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      if (team.owner.id === me?.id) {
        queryClient.removeQueries({ queryKey: ["league", leagueId] });
        navigate("/");
      } else {
        await queryClient.invalidateQueries({ queryKey: ["league", leagueId] });
      }
    },
  });

  if (league.error) return <LoadFailed error={league.error} />;
  if (!league.data || !me) return <Loading />;

  const { name, teams, maxTeams, commissionerId, scoringRules, hasSchedule, draftStatus } =
    league.data;
  const ended = league.data.endedAt !== null;
  const isCommissioner = commissionerId === me.id;
  const draftPath = `/leagues/${leagueId}/draft`;
  const mine = teams.find((team) => team.owner.id === me.id);
  // While there is room the link is what the league needs most, and it goes
  // under the teams. In the side column a phone has it below everything else.
  const invite =
    hasSchedule || ended ? null : <InviteLink league={league.data} canReset={isCommissioner} />;
  const room = teams.length < maxTeams;
  // Whether the page leads with the viewer's matchup: then the week is the
  // headline and the league's name the line above it. Known with the schedule,
  // which is waited for so that the title is not set twice.
  if (hasSchedule && !ended && schedule.isPending) return <Loading />;
  const leads =
    !ended &&
    mine !== undefined &&
    (schedule.data?.weeks
      .find((week) => week.state === "open")
      ?.matchups.some(
        (matchup) => matchup.home.team.id === mine.id || matchup.away.team.id === mine.id,
      ) ??
      false);

  // Once the league plays, the week is the story and the list of teams is a reference.
  const teamList = (
    <section>
      <h2>
        Teams{" "}
        <span className="muted">
          ({teams.length} of {maxTeams})
        </span>
      </h2>
      <ErrorNote error={removeTeam.error} />
      <ul className="cards">
        {teams.map((team) => {
          const theirs = team.owner.id === commissionerId ? "Commissioner" : null;
          return (
            <li key={team.id}>
              {team === mine && renaming ? (
                <RenameTeam league={league.data} team={team} onDone={() => setRenaming(false)} />
              ) : (
                <div className="row">
                  <div>
                    <Link to={`/leagues/${leagueId}/teams/${team.id}`}>
                      <strong>{team.name}</strong>
                    </Link>
                    <span className="muted">
                      {team === mine ? "You" : team.owner.name}
                      {theirs ? ` · ${theirs}` : ""}
                      {` · ${team.playerCount} ${team.playerCount === 1 ? "player" : "players"}`}
                    </span>
                  </div>
                  {ended ? null : team === mine ? (
                    <button className="button" type="button" onClick={() => setRenaming(true)}>
                      Rename
                    </button>
                  ) : isCommissioner && acting && !hasSchedule ? (
                    <button
                      className="button danger"
                      type="button"
                      disabled={removeTeam.isPending}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Remove ${team.name} (${team.owner.name}) from the league?`,
                          )
                        ) {
                          removeTeam.mutate(team);
                        }
                      }}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <div className="broadsheet">
      <div>
        {/* Under a headline about the week, the league's name is the line above it. */}
        <h1 className={leads ? "kicker" : undefined}>{name}</h1>
        <Seasons league={league.data} />

        {draftStatus === "active" || draftStatus === "paused" ? (
          <p className="week-total" role="status">
            <strong>
              {draftStatus === "active" ? "The draft is under way." : "The draft is paused."}
            </strong>{" "}
            <Link to={draftPath}>Go to the draft</Link>
          </p>
        ) : draftStatus === "setup" ? (
          <p role="status">
            A draft is set up and has not started. <Link to={draftPath}>Go to the draft</Link>
          </p>
        ) : null}

        {hasSchedule ? null : teamList}

        {room ? invite : null}

        {ended ? null : <ThisWeek league={league.data} myTeamId={mine?.id} />}

        <section>
          <h2>League feed</h2>
          <Feed leagueId={leagueId} top={FEED_TOP} />
        </section>
      </div>

      <div>
        {hasSchedule ? <Standings leagueId={leagueId} /> : null}

        {hasSchedule ? teamList : null}

        {room ? null : invite}

        <section>
          <h2>Scoring</h2>
          <ScoringTable rules={scoringRules} />
        </section>

        <ActAsCommissioner leagueId={leagueId} label="Turn on commissioner mode" />
        <p className="actions">
          {isCommissioner ? (
            <Link className="button" to={`/leagues/${leagueId}/settings`}>
              League settings
            </Link>
          ) : hasSchedule || ended ? null : (
            <button
              className="button danger"
              type="button"
              disabled={removeTeam.isPending}
              onClick={() => {
                if (mine && window.confirm(`Leave ${name}? Your team will be removed.`)) {
                  removeTeam.mutate(mine);
                }
              }}
            >
              Leave league
            </button>
          )}
        </p>
      </div>
    </div>
  );
}
