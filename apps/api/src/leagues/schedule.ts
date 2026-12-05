// Who plays whom. No database here.

export interface Pairing {
  home: number;
  away: number;
}

/**
 * A round-robin schedule: `weeks` rounds in which every team plays at most
 * once. Over one full cycle each team meets every other exactly once; longer
 * seasons repeat the cycle with home and away swapped. With an odd number of
 * teams one team sits out each round, a different one each time.
 *
 * Returns the pairings of each week in order. "Home" only decides which side
 * a team is listed on.
 */
export function roundRobin(teamIds: readonly number[], weeks: number): Pairing[][] {
  if (teamIds.length < 2) return Array.from({ length: weeks }, () => []);
  // The circle method: one team stays put and the rest rotate around it.
  // `null` is the empty seat a team with a bye is paired with.
  const seats: (number | null)[] = [...teamIds];
  if (seats.length % 2 === 1) seats.push(null);
  const half = seats.length / 2;
  const rounds = seats.length - 1;

  return Array.from({ length: weeks }, (_, week) => {
    const turn = week % rounds;
    const cycle = Math.floor(week / rounds);
    const [fixed, ...rest] = seats;
    const rotated = [
      fixed,
      ...rest.slice(rest.length - turn),
      ...rest.slice(0, rest.length - turn),
    ];
    const pairings: Pairing[] = [];
    for (let i = 0; i < half; i++) {
      const a = rotated[i];
      const b = rotated[rotated.length - 1 - i];
      if (a == null || b == null) continue;
      // Alternate sides so nobody is always "home", and swap on every repeat.
      const flip = (i + turn + cycle) % 2 === 1;
      pairings.push(flip ? { home: b, away: a } : { home: a, away: b });
    }
    return pairings;
  });
}
