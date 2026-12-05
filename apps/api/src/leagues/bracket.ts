// Playoff bracket math, with no database in it. Teams are known here only by
// their seed: 1 is the team that finished the regular season on top.
//
// The playoffs are single elimination. When the number of teams is not a
// power of two, the top seeds sit out the first round.

export const MAX_PLAYOFF_TEAMS = 16;

/** How many rounds it takes to get from this many teams to one. */
export function roundsFor(teams: number): number {
  let rounds = 0;
  for (let size = 1; size < teams; size *= 2) rounds += 1;
  return rounds;
}

/**
 * The seeds of a full bracket from top to bottom, so that neighbours play
 * each other and the best seeds can only meet late: 1, 8, 4, 5, 2, 7, 3, 6.
 */
export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const doubled = order.length * 2;
    order = order.flatMap((seed) => [seed, doubled + 1 - seed]);
  }
  return order;
}

export interface PlayoffRound {
  /** Who plays whom. `high` is the better seed, the smaller number. */
  pairs: { high: number; low: number }[];
  /** Seeds that are through to the next round without playing. */
  byes: number[];
}

/**
 * One round's pairs, given the seeds knocked out in the rounds before it.
 *
 * A fixed bracket keeps every team on the path it started on. A reseeded one
 * is drawn again each round: the best seed left plays the worst seed left.
 */
export function playoffRound(
  teams: number,
  round: number,
  reseed: boolean,
  out: ReadonlySet<number>,
): PlayoffRound {
  const size = 2 ** roundsFor(teams);

  if (reseed) {
    const alive = Array.from({ length: teams }, (_, index) => index + 1).filter(
      (seed) => !out.has(seed),
    );
    const places = size / 2 ** (round - 1);
    const byes = alive.slice(0, Math.max(0, places - alive.length));
    const playing = alive.slice(byes.length);
    const pairs = playing.slice(0, playing.length / 2).map((high, index) => ({
      high,
      low: playing[playing.length - 1 - index] as number,
    }));
    return { pairs, byes };
  }

  let line: (number | null)[] = bracketOrder(size).map((seed) => (seed <= teams ? seed : null));
  const neighbours = () =>
    Array.from({ length: line.length / 2 }, (_, index) => [
      line[2 * index] ?? null,
      line[2 * index + 1] ?? null,
    ]);
  for (let played = 1; played < round; played++) {
    line = neighbours().map(([a, b]) => {
      if (a === null || a === undefined) return b ?? null;
      if (b === null || b === undefined) return a;
      return out.has(a) ? b : a;
    });
  }
  const pairs: PlayoffRound["pairs"] = [];
  const byes: number[] = [];
  for (const [a, b] of neighbours()) {
    if (typeof a === "number" && typeof b === "number") {
      pairs.push({ high: Math.min(a, b), low: Math.max(a, b) });
    } else if (typeof a === "number") byes.push(a);
    else if (typeof b === "number") byes.push(b);
  }
  return { pairs, byes: byes.sort((x, y) => x - y) };
}

export interface PlayoffSide {
  /** The lineup's points for the week, in hundredths. */
  score: number;
  /** Its best single game, in hundredths. */
  best: number;
  seed: number;
}

export type Tiebreak = "best_game" | "seed";

/**
 * Who goes through. A playoff matchup cannot end level: equal scores go to
 * the team with the best single game, and if that is equal too, to the
 * better seed.
 */
export function playoffWinner(
  home: PlayoffSide,
  away: PlayoffSide,
): { winner: "home" | "away"; tiebreak: Tiebreak | null } {
  if (home.score !== away.score) {
    return { winner: home.score > away.score ? "home" : "away", tiebreak: null };
  }
  if (home.best !== away.best) {
    return { winner: home.best > away.best ? "home" : "away", tiebreak: "best_game" };
  }
  return { winner: home.seed < away.seed ? "home" : "away", tiebreak: "seed" };
}
