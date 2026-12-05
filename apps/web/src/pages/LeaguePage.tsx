import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type League } from "../api.ts";
import { describeWeek, formatPoints } from "../lineups.ts";
import { ScoringTable } from "../scoring.tsx";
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

/** The league's latest adds and drops. Nothing at all before the first one. */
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
            <strong>{move.teamName}</strong> {move.kind === "add" ? "added" : "dropped"}{" "}
            {move.player.name}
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

/** Every team's score for the week so far, each leading to its lineup. */
function ThisWeek({ leagueId }: { leagueId: number }) {
  const scores = useQuery({
    queryKey: ["league", leagueId, "scores"],
    queryFn: () => api.scores(leagueId),
  });
  if (!scores.data) return null;
  const { week, teams } = scores.data;
  return (
    <section>
      <h2>
        This week <span className="muted">({describeWeek(week)})</span>
      </h2>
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

  const { name, teams, maxTeams, commissionerId, scoringRules } = league.data;
  const isCommissioner = commissionerId === me.id;

  return (
    <>
      <h1>{name}</h1>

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
                    {mine ? (
                      <button className="button" type="button" onClick={() => setRenaming(true)}>
                        Rename
                      </button>
                    ) : isCommissioner ? (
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
      </p>

      <ThisWeek leagueId={leagueId} />

      <RecentMoves leagueId={leagueId} />

      <InviteLink league={league.data} canReset={isCommissioner} />

      <section>
        <h2>Scoring</h2>
        <ScoringTable rules={scoringRules} />
      </section>

      <p className="actions">
        {isCommissioner ? (
          <Link className="button" to={`/leagues/${leagueId}/settings`}>
            League settings
          </Link>
        ) : (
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
