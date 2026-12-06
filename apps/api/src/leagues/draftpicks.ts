// The draft's arithmetic: which team makes which pick, and what an automatic
// pick takes. No database here.
import type { DraftOrder, LineupSlots, PlayerProjection, Position } from "../contract.ts";
import { SLOT_ORDER } from "./positions.ts";

export const MIN_PICK_SECONDS = 30;
export const MAX_PICK_SECONDS = 24 * 60 * 60;

/** The round, from 1, that a pick counted through the whole draft belongs to. */
export const roundOfPick = (pick: number, teams: number) => Math.ceil(pick / teams);

/**
 * Whose turn a pick is, as a place in the first round's order, from 0. A
 * snake draft turns around after every round, so whoever picks last in one
 * round picks first in the next.
 */
export function turnOfPick(pick: number, teams: number, order: DraftOrder): number {
  const place = (pick - 1) % teams;
  const backwards = order === "snake" && roundOfPick(pick, teams) % 2 === 0;
  return backwards ? teams - 1 - place : place;
}

/** The pick a place in the order has in a round: `turnOfPick` the other way round. */
export function pickOfTurn(round: number, turn: number, teams: number, order: DraftOrder): number {
  const backwards = order === "snake" && round % 2 === 0;
  return (round - 1) * teams + (backwards ? teams - 1 - turn : turn) + 1;
}

/**
 * The picks still to be made, in order: every pick after `after` whose team
 * has room for another player when it comes up. `room` is how many more
 * players each team can take, in the order of the first round.
 *
 * A team whose roster is full is passed over from then on. That is what a
 * kept player costs: the team fills up sooner and loses its last pick.
 *
 * `owners` has the picks that were traded: the pick's number, and the place
 * in the order of the team that makes it now. It is that team's room a
 * traded pick uses.
 */
export function picksToCome(
  after: number,
  rounds: number,
  order: DraftOrder,
  room: readonly number[],
  owners: ReadonlyMap<number, number> = new Map(),
): number[] {
  const left = [...room];
  const picks: number[] = [];
  for (let pick = after + 1; pick <= rounds * left.length; pick++) {
    const turn = owners.get(pick) ?? turnOfPick(pick, left.length, order);
    const has = left[turn] ?? 0;
    if (has <= 0) continue;
    left[turn] = has - 1;
    picks.push(pick);
  }
  return picks;
}

/**
 * How much one game counts in a projection: three times in the current
 * season, twice in the one before, once in the one before that.
 */
export const SEASON_WEIGHTS = [3, 2, 1] as const;

export interface SeasonLine {
  /** How many seasons back: 0 is the current one. */
  back: number;
  gamesPlayed: number;
  /** Fantasy points in those games, under the league's rules. */
  fantasyPoints: number;
}

/**
 * A player's fantasy points per game over the last three seasons, each game
 * weighted by its season. Weighting games and not seasons means a season
 * counts for as much as was played of it: three games in October do not
 * outweigh seventy the year before, and by the middle of a season it is about
 * half of the number. Null when he played in none of them.
 */
export function project(seasons: readonly SeasonLine[]): PlayerProjection | null {
  let games = 0;
  let weightedGames = 0;
  let weightedPoints = 0;
  for (const season of seasons) {
    const weight = SEASON_WEIGHTS[season.back] ?? 0;
    if (weight === 0) continue;
    games += season.gamesPlayed;
    weightedGames += weight * season.gamesPlayed;
    weightedPoints += weight * season.fantasyPoints;
  }
  if (games === 0) return null;
  return { pointsPerGame: Math.round((weightedPoints / weightedGames) * 100) / 100, games };
}

export interface Prospect {
  id: number;
  name: string;
  position: Position | null;
  projection: PlayerProjection | null;
}

/** A player needs this many games behind him to be ranked on his average. */
const ENOUGH_GAMES = 10;

/**
 * Players in the order an automatic pick goes through them: best projected
 * fantasy points per game first. Someone with only a handful of games comes
 * after everyone with more, so that one big night does not top the list;
 * those are ordered by what they have scored in all. Early in a first season
 * of data nobody has ten games, and a quarter of what the busiest player has
 * played is enough.
 */
export function rankProspects<T extends Prospect>(players: readonly T[]): T[] {
  const games = (player: Prospect) => player.projection?.games ?? 0;
  const perGame = (player: Prospect) => player.projection?.pointsPerGame ?? 0;
  const most = players.reduce((highest, player) => Math.max(highest, games(player)), 0);
  const enough = Math.max(1, Math.min(ENOUGH_GAMES, Math.ceil(most / 4)));
  const proven = (player: Prospect) => games(player) >= enough;
  return [...players].sort((a, b) => {
    if (proven(a) !== proven(b)) return proven(a) ? -1 : 1;
    return (
      (proven(a) ? perGame(b) - perGame(a) : 0) ||
      perGame(b) * games(b) - perGame(a) * games(a) ||
      a.name.localeCompare(b.name) ||
      a.id - b.id
    );
  });
}

/** The lineup slots a team's players so far leave empty. */
function openSlots(slots: LineupSlots, mine: readonly (Position | null)[]): LineupSlots {
  const open = { ...slots };
  for (const position of mine) {
    if (position !== null && open[position] > 0) open[position] -= 1;
    else if (open.UTIL > 0) open.UTIL -= 1;
  }
  return open;
}

/**
 * What an automatic pick takes: the first player on the team's wish list who
 * is still free, and otherwise the best one left. While the team cannot yet
 * fill its lineup, the best one who fits an empty slot goes first, so a team
 * drafted this way can field one.
 *
 * `free` must already be in ranked order. Null when nobody is left.
 */
export function automaticPick<T extends { id: number; position: Position | null }>(
  free: readonly T[],
  queue: readonly number[],
  slots: LineupSlots,
  mine: readonly (Position | null)[],
): T | null {
  for (const id of queue) {
    const wanted = free.find((player) => player.id === id);
    if (wanted) return wanted;
  }
  const open = openSlots(slots, mine);
  if (open.UTIL === 0 && SLOT_ORDER.some((slot) => open[slot] > 0)) {
    const needed = free.find((player) => player.position !== null && open[player.position] > 0);
    if (needed) return needed;
  }
  return free[0] ?? null;
}
