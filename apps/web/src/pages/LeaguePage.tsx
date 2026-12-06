import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type League } from "../api.ts";
import { describeWeek, formatPoints } from "../lineups.ts";
import { MatchupList, useSchedule, weekName } from "../matchups.tsx";
import { ScoringTable } from "../scoring.tsx";
import { seasonName } from "../seasons.ts";
import { useMe } from "../session.ts";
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

const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** The way to the league's trades, saying how many of them wait for the viewer. */
function TradesLink({ leagueId }: { leagueId: number }) {
  const trades = useQuery({
    queryKey: ["league", leagueId, "trades"],
    queryFn: () => api.trades(leagueId),
  });
  const waiting =
    trades.data?.trades.filter(
      (trade) => trade.can.accept || trade.can.decide || (trade.can.veto && !trade.vetoes?.mine),
    ).length ?? 0;
  return (
    <Link className="button" to={`/leagues/${leagueId}/trades`}>
      Trades{waiting > 0 ? ` (${waiting})` : ""}
    </Link>
  );
}

/** The way to the league's waivers, saying how many claims the viewer has waiting. */
function WaiversLink({ leagueId }: { leagueId: number }) {
  const waivers = useQuery({
    queryKey: ["league", leagueId, "waivers"],
    queryFn: () => api.waivers(leagueId),
  });
  const waiting = waivers.data?.claims.length ?? 0;
  return (
    <Link className="button" to={`/leagues/${leagueId}/waivers`}>
      Waivers{waiting > 0 ? ` (${waiting})` : ""}
    </Link>
  );
}

const MOVE_VERBS = { add: "added", drop: "dropped", trade: "got", claim: "claimed" } as const;

/** The league's latest adds, drops, claims and traded players. Nothing at all before the first one. */
function RecentMoves({ leagueId }: { leagueId: number }) {
  const moves = useQuery({
    queryKey: ["league", leagueId, "moves"],
    queryFn: () => api.moves(leagueId),
  });
  if (!moves.data || moves.data.length === 0) return null;
  return (
    <section>
      <h2>Recent moves</h2>
      <ul className="moves">
        {moves.data.slice(0, 10).map((move) => (
          <li key={move.id}>
            <strong>{move.teamName}</strong> {MOVE_VERBS[move.kind]} {move.player.name}
            {move.kind === "trade" ? ` from ${move.fromTeamName ?? "another team"} in a trade` : ""}
            {move.kind === "claim" && move.bid !== null ? ` for $${move.bid}` : ""}
            <span className="muted">
              {" · "}
              {when.format(new Date(move.at))}
              {move.byCommissioner ? " · by the commissioner" : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Which season this is, and the way to the league's other seasons. */
function Seasons({ league }: { league: League }) {
  const others = league.seasons.filter((one) => one.leagueId !== league.id);
  const next = others.find((one) => one.season > league.season);
  return (
    <>
      <p className="muted">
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
            </tr>
          ))}
        </tbody>
      </table>
      {playoffTeams > 0 && playoffTeams < teams.length ? (
        <p className="muted">The top {playoffTeams} make the playoffs.</p>
      ) : null}
    </section>
  );
}

/**
 * The week being played: its matchups when the schedule has one for it, and
 * otherwise every team's score so far, each leading to its lineup.
 */
function ThisWeek({ leagueId, isCommissioner }: { leagueId: number; isCommissioner: boolean }) {
  const scores = useQuery({
    queryKey: ["league", leagueId, "scores"],
    queryFn: () => api.scores(leagueId),
  });
  const schedule = useSchedule(leagueId);
  if (!scores.data || !schedule.data) return null;
  const { week, teams } = scores.data;
  const scheduled = schedule.data.weeks.length > 0;
  const playing = schedule.data.weeks.find((candidate) => candidate.state === "open");
  const over = scheduled && schedule.data.weeks.every((candidate) => candidate.state === "final");
  const schedulePath = `/leagues/${leagueId}/schedule`;

  if (playing) {
    return (
      <section>
        <h2>
          {weekName(playing)} <span className="muted">({describeWeek(playing)})</span>
        </h2>
        <MatchupList leagueId={leagueId} week={playing} label="This week's matchups" />
        <p className="actions">
          <Link className="button" to={schedulePath}>
            Schedule
          </Link>
        </p>
      </section>
    );
  }
  return (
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
  );
}

export function LeaguePage() {
  const leagueId = Number(useParams().leagueId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe().data;
  const league = useLeague(leagueId);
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

  return (
    <>
      <h1>{name}</h1>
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
            const mine = team.owner.id === me.id;
            const theirs = team.owner.id === commissionerId ? "Commissioner" : null;
            return (
              <li key={team.id}>
                {mine && renaming ? (
                  <RenameTeam league={league.data} team={team} onDone={() => setRenaming(false)} />
                ) : (
                  <div className="row">
                    <div>
                      <Link to={`/leagues/${leagueId}/teams/${team.id}`}>
                        <strong>{team.name}</strong>
                      </Link>
                      <span className="muted">
                        {mine ? "You" : team.owner.name}
                        {theirs ? ` · ${theirs}` : ""}
                        {` · ${team.playerCount} ${team.playerCount === 1 ? "player" : "players"}`}
                      </span>
                    </div>
                    {ended ? null : mine ? (
                      <button className="button" type="button" onClick={() => setRenaming(true)}>
                        Rename
                      </button>
                    ) : isCommissioner && !hasSchedule ? (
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

      <p className="actions">
        <Link className="button primary" to={`/leagues/${leagueId}/players`}>
          Players
        </Link>
        {draftStatus !== null || (isCommissioner && !ended) ? (
          <Link className="button" to={draftPath}>
            {draftStatus === "done" ? "Draft results" : "Draft"}
          </Link>
        ) : null}
        <TradesLink leagueId={leagueId} />
        {league.data.waivers !== "none" ? <WaiversLink leagueId={leagueId} /> : null}
        {ended && hasSchedule ? (
          <Link className="button" to={`/leagues/${leagueId}/schedule`}>
            Schedule
          </Link>
        ) : null}
      </p>

      {hasSchedule ? <Standings leagueId={leagueId} /> : null}

      {ended ? null : <ThisWeek leagueId={leagueId} isCommissioner={isCommissioner} />}

      <RecentMoves leagueId={leagueId} />

      {hasSchedule || ended ? null : <InviteLink league={league.data} canReset={isCommissioner} />}

      <section>
        <h2>Scoring</h2>
        <ScoringTable rules={scoringRules} />
      </section>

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
              const mine = teams.find((team) => team.owner.id === me.id);
              if (mine && window.confirm(`Leave ${name}? Your team will be removed.`)) {
                removeTeam.mutate(mine);
              }
            }}
          >
            Leave league
          </button>
        )}
      </p>
    </>
  );
}
