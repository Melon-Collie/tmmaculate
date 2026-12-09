// The players of a team whose games are being played: the game, the score,
// and each one's line as it stands.
import type { StatLine } from "@tmmaculate/scoring";
import type { GameInPlay, LineupCandidate, TeamLineup } from "./api.ts";
import { describeGame, describeTime, formatPoints } from "./lineups.ts";
import { useIsLive } from "./live.tsx";
import { INJURY_LABELS, PlayerName, positionLabel } from "./players.tsx";

/** How often a lineup with a game on is asked for again while nothing is pushed to the page. */
const FOLLOW_MS = 30_000;

/**
 * A lineup query's `refetchInterval`. Scores reach an open page by being
 * pushed to it (`live.tsx`); a page that cannot be reached that way asks by
 * itself for as long as one of the team's games is on, so that the numbers
 * under "Playing now" move either way.
 */
export function useFollowing(): (query: {
  state: { data: TeamLineup | undefined };
}) => number | false {
  const pushed = useIsLive();
  return (query) =>
    !pushed && query.state.data?.candidates.some((candidate) => candidate.state === "live")
      ? FOLLOW_MS
      : false;
}

/** What a box score leads with, in its order. */
const LINE: { key: keyof StatLine; short: string; long: string }[] = [
  { key: "points", short: "PTS", long: "points" },
  { key: "rebounds", short: "REB", long: "rebounds" },
  { key: "assists", short: "AST", long: "assists" },
  { key: "steals", short: "STL", long: "steals" },
  { key: "blocks", short: "BLK", long: "blocks" },
  { key: "turnovers", short: "TO", long: "turnovers" },
];

/** "Q3", "OT", "2OT": a period by its number, where 5 is the first overtime. */
const periodName = (period: number) =>
  period <= 4 ? `Q${period}` : period === 5 ? "OT" : `${period - 4}OT`;

/**
 * Where a game stands: "Q2 9:07", "Half". Data sources word the clock their
 * own way. One that is a bare time ("9:07") needs its period said; anything
 * else ("Q2 9:07", "End of 3rd") says it already. Empty when nothing is known.
 */
export function describeClock(period: number | null, clock: string | null): string {
  const text = clock?.trim() ?? "";
  if (text === "") return period ? periodName(period) : "";
  return /^[\d:.]+$/.test(text) && period ? `${periodName(period)} ${text}` : text;
}

/** "SAS 38, MEM 25 · Q2 9:07", or when the game was to start if no word of it has come. */
function standing(inPlay: GameInPlay, nbaTeam: string | null): string {
  const clock = describeClock(inPlay.period, inPlay.clock);
  const score = inPlay.score
    ? `${nbaTeam ?? "His team"} ${inPlay.score.own}, ${inPlay.game.opponent} ${inPlay.score.opponent}`
    : "";
  return (
    [score, clock].filter(Boolean).join(" · ") || `tip-off ${describeTime(inPlay.game.startsAt)}`
  );
}

/** Why a player whose game is on has no line of his own. */
function without(inPlay: GameInPlay): string {
  if (!inPlay.counts) return "Joined the team after the tip-off, so this game does not count";
  if (inPlay.period === null && inPlay.score === null) return "No numbers from the game yet";
  return "Has not been in the game";
}

/**
 * The players whose games are on, each with the game's score and clock, his
 * line so far, what it is worth and what it is heading for. Nothing when no
 * game is on.
 */
export function PlayingNow({ candidates }: { candidates: readonly LineupCandidate[] }) {
  const playing = candidates.filter((candidate) => candidate.inPlay !== null);
  if (playing.length === 0) return null;
  return (
    <ul className="cards playing" aria-label="Playing now">
      {playing.map(({ player, inPlay, live }) =>
        inPlay === null ? null : (
          <li key={player.id}>
            <div className="row">
              <div>
                <strong>
                  <PlayerName player={player} />
                </strong>
                <span className="muted">
                  {[player.nbaTeam ?? "No NBA team", positionLabel(player)]
                    .filter(Boolean)
                    .join(" · ")}
                  {player.injury ? (
                    <>
                      {" · "}
                      <span className="injury">{INJURY_LABELS[player.injury]}</span>
                    </>
                  ) : null}
                </span>
                <span className="muted">
                  {describeGame(inPlay.game)} · {standing(inPlay, player.nbaTeam)}
                </span>
                {live ? null : <span className="muted">{without(inPlay)}</span>}
              </div>
              {live ? (
                <span className="so-far">
                  <strong>{formatPoints(live.fantasyPoints)}</strong>
                  <span className="muted">so far</span>
                </span>
              ) : null}
            </div>
            {/* Under the row, where it has the whole width of a phone. */}
            {live ? (
              <div className="statline">
                {live.minutes === null ? null : (
                  <span>
                    {live.minutes} <abbr title="minutes">MIN</abbr>
                  </span>
                )}
                {LINE.map(({ key, short, long }) => (
                  <span key={key}>
                    {live.stats[key] ?? 0} <abbr title={long}>{short}</abbr>
                  </span>
                ))}
                <span className="muted">Heading for {formatPoints(live.projected)}</span>
              </div>
            ) : null}
          </li>
        ),
      )}
    </ul>
  );
}
