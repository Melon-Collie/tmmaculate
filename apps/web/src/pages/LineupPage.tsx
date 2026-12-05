import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type LineupCandidate, type LineupSlot, type TeamLineup } from "../api.ts";
import {
  describeGame,
  describeMoment,
  describeWeek,
  formatPoints,
  SLOT_LABELS,
} from "../lineups.ts";
import { INJURY_LABELS } from "../players.tsx";
import { useMe } from "../session.ts";
import { ErrorNote, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

function facts(player: LineupCandidate["player"]) {
  return [player.nbaTeam ?? "No NBA team", player.position].filter(Boolean).join(" · ");
}

/** What a player who cannot be locked right now is waiting for. */
function waitingFor(candidate: LineupCandidate): string {
  const next = candidate.nextGame
    ? `Next: ${describeGame(candidate.nextGame)}, ${describeMoment(candidate.nextGame.startsAt)}`
    : "No game coming up";
  if (candidate.state === "live") return "Playing now";
  if (candidate.state === "sat") return `Did not play in his last game · ${next}`;
  return next;
}

function Slots({ lineup }: { lineup: TeamLineup }) {
  return (
    <ol className="cards slots" aria-label="Lineup">
      {lineup.slots.map(({ slot, lock }, index) => (
        // Slots have no identity but their place in the list.
        // biome-ignore lint/suspicious/noArrayIndexKey: the order never changes
        <li key={index}>
          <div className="row">
            <span className="slot-name">{SLOT_LABELS[slot]}</span>
            {lock ? (
              <>
                <div>
                  <strong>{lock.player.name}</strong>
                  <span className="muted">
                    {describeGame(lock.game)}
                    {lock.auto ? " · filled at the close" : ""}
                  </span>
                </div>
                <span className="slot-points">{formatPoints(lock.fantasyPoints)}</span>
              </>
            ) : (
              <div>
                <span className="muted">Empty</span>
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** One team's week: the games locked into its lineup and the ones that could be. */
export function LineupPage() {
  const leagueId = Number(useParams().leagueId);
  const teamId = Number(useParams().teamId);
  const week = useSearchParams()[0].get("week") ?? undefined;
  const queryClient = useQueryClient();
  const me = useMe().data;
  const league = useLeague(leagueId);
  const key = ["league", leagueId, "lineup", teamId, week ?? "current"];
  const lineup = useQuery({
    queryKey: key,
    queryFn: () => api.lineup(leagueId, teamId, week),
    retry: false,
  });

  const lock = useMutation({
    mutationFn: ({ candidate, slot }: { candidate: LineupCandidate; slot: LineupSlot }) =>
      api.lockGame(leagueId, teamId, {
        playerId: candidate.player.id,
        // Lockable candidates always come with their game.
        gameId: candidate.game?.id ?? 0,
        slot,
      }),
    onSuccess: (updated) => queryClient.setQueryData(key, updated),
    // What can be locked changes as games end; after any attempt, look again.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });

  const error = league.error ?? lineup.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !lineup.data || !me) return <Loading />;

  const { team, canEdit, slots, total, candidates } = lineup.data;
  const shown = lineup.data.week;
  const mine = team.owner.id === me.id;
  const lockable = candidates.filter((candidate) => candidate.state === "lockable");
  const rest = candidates.filter((candidate) => candidate.state !== "lockable");
  const filled = slots.filter((slot) => slot.lock).length;
  const here = `/leagues/${leagueId}/teams/${teamId}/lineup`;

  function confirmLock(candidate: LineupCandidate, slot: LineupSlot) {
    if (!candidate.game) return;
    const worth = formatPoints(candidate.game.fantasyPoints);
    const question = `Lock ${candidate.player.name}'s ${worth} points at ${SLOT_LABELS[slot]}? This can't be undone, and he can't be used again this week.`;
    if (window.confirm(question)) lock.mutate({ candidate, slot });
  }

  return (
    <>
      <p>
        <Link to={`/leagues/${leagueId}/teams/${teamId}`}>← {team.name}</Link>
      </p>
      <h1>{team.name} lineup</h1>
      <p className="muted">
        {mine ? "Your team" : team.owner.name} · Week of {describeWeek(shown)}
      </p>
      <p className="week-total">
        <strong>{formatPoints(total)} points</strong>{" "}
        <span className="muted">
          {shown.closed
            ? "· final"
            : `· ${filled} of ${slots.length} slots filled · closes ${describeMoment(shown.closesAt)}`}
        </span>
      </p>
      <nav className="actions" aria-label="Weeks">
        {shown.previous ? (
          <Link className="button" to={`${here}?week=${shown.previous}`}>
            ← Week before
          </Link>
        ) : null}
        {shown.next ? (
          <Link className="button" to={`${here}?week=${shown.next}`}>
            Week after →
          </Link>
        ) : null}
      </nav>

      <Slots lineup={lineup.data} />

      {shown.closed ? null : (
        <>
          <section>
            <h2>Games to lock</h2>
            <p className="muted">
              One game per slot counts each week. After a player's game, lock it into a slot before
              his next game tips off. Slots still empty when the week closes are filled with the
              best of your players' last games.
            </p>
            <ErrorNote error={lock.error} />
            {lockable.length === 0 ? (
              <p>No game can be locked right now.</p>
            ) : (
              <ul className="cards">
                {lockable.map((candidate) => (
                  <li key={candidate.player.id}>
                    <div className="lockable">
                      <div>
                        <strong>{candidate.player.name}</strong>
                        <span className="muted">{facts(candidate.player)}</span>
                        {candidate.game ? (
                          <span>
                            <strong>{formatPoints(candidate.game.fantasyPoints)} points</strong>{" "}
                            {describeGame(candidate.game)}
                          </span>
                        ) : null}
                        {candidate.lockUntil ? (
                          <span className="muted">
                            Lock by {describeMoment(candidate.lockUntil)}
                          </span>
                        ) : null}
                      </div>
                      {canEdit ? (
                        candidate.openSlots.length > 0 ? (
                          <div className="actions">
                            {candidate.openSlots.map((slot) => (
                              <button
                                key={slot}
                                className="button"
                                type="button"
                                aria-label={`Lock ${candidate.player.name} at ${SLOT_LABELS[slot]}`}
                                disabled={lock.isPending}
                                onClick={() => confirmLock(candidate, slot)}
                              >
                                Lock at {SLOT_LABELS[slot]}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="muted">No empty slot fits him.</span>
                        )
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {rest.length > 0 ? (
            <section>
              <h2>Rest of the roster</h2>
              <ul className="cards">
                {rest.map((candidate) => (
                  <li key={candidate.player.id}>
                    <div className="row">
                      <div>
                        <strong>{candidate.player.name}</strong>
                        <span className="muted">
                          {facts(candidate.player)}
                          {candidate.player.injury ? (
                            <>
                              {" · "}
                              <span className="injury">
                                {INJURY_LABELS[candidate.player.injury]}
                              </span>
                            </>
                          ) : null}
                        </span>
                        <span className="muted">{waitingFor(candidate)}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
