// The draft's arithmetic: which team makes which pick, and what an automatic
// pick takes. No database here.
import type { DraftOrder, LineupSlots, PlayerProjection, Position } from "../contract.ts";
import { lineupSize, seat } from "./positions.ts";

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

/** A rookie, as far as his projection goes. */
export interface RookieOutlook {
  /** His place in the NBA draft, counted from the first pick. */
  pick: number;
  /** What a rookie picked there is expected to score a game (`rookieCurve`). */
  perGame: number;
}

/**
 * What a rookie's draft place counts for next to the games he has played:
 * as many games of this season at what it says. It is all there is before
 * his first game, half of the number after ten, and little after forty.
 */
export const ROOKIE_GAMES = 10;

/**
 * A player's fantasy points per game over the last three seasons, each game
 * weighted by its season. Weighting games and not seasons means a season
 * counts for as much as was played of it: three games in October do not
 * outweigh seventy the year before, and by the middle of a season it is about
 * half of the number. Null when he played in none of them.
 *
 * A rookie has no earlier season, so what players picked where he was have
 * scored as rookies stands in for one, as `ROOKIE_GAMES` games.
 */
export function project(
  seasons: readonly SeasonLine[],
  rookie?: RookieOutlook,
): PlayerProjection | null {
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
  if (rookie) {
    const stoodIn = SEASON_WEIGHTS[0] * ROOKIE_GAMES;
    weightedGames += stoodIn;
    weightedPoints += stoodIn * rookie.perGame;
  } else if (games === 0) return null;
  return {
    pointsPerGame: Math.round((weightedPoints / weightedGames) * 100) / 100,
    games,
    draftPick: rookie?.pick ?? null,
  };
}

/** A rookie season that has been played: where he was picked, and what he did. */
export interface RookieSeason {
  pick: number;
  gamesPlayed: number;
  fantasyPoints: number;
}

/** A rookie who played fewer games than this says too little about his place in the draft. */
const ROOKIE_SEASON_GAMES = 5;

/** With fewer rookie seasons than this to go by, there is no saying what a pick is worth. */
const ENOUGH_ROOKIES = 12;

/**
 * What a rookie can be expected to score a game by his place in the NBA
 * draft, going by the rookie seasons given: a straight line through their
 * points per game against the logarithm of the pick, since the gap between
 * the first pick and the tenth is far wider than between the thirtieth and
 * the fortieth. Every rookie counts once, however much he played, because
 * the ones who played most are the ones who turned out best. A line that
 * would have later picks score more is laid flat. Null when there are too
 * few seasons to draw one.
 */
export function rookieCurve(seasons: readonly RookieSeason[]): ((pick: number) => number) | null {
  const points = seasons
    .filter((season) => season.pick > 0 && season.gamesPlayed >= ROOKIE_SEASON_GAMES)
    .map((season) => ({
      x: Math.log(season.pick),
      y: season.fantasyPoints / season.gamesPlayed,
    }));
  if (points.length < ENOUGH_ROOKIES) return null;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const spread = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  const together = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0);
  const slope = spread === 0 ? 0 : Math.min(0, together / spread);
  return (pick) => Math.max(0, meanY + slope * (Math.log(Math.max(1, pick)) - meanX));
}

export interface Prospect {
  id: number;
  name: string;
  positions: Position[];
  projection: PlayerProjection | null;
}

/** A player needs this many games behind him to be ranked on his average. */
const ENOUGH_GAMES = 10;

/**
 * Players in the order an automatic pick goes through them: best projected
 * fantasy points per game first. Someone with only a handful of games comes
 * after everyone with more, so that one big night does not top the list;
 * those are ordered by what they have scored in all. A rookie ranked by his
 * place in the NBA draft is not one of them. Early in a first season
 * of data nobody has ten games, and a quarter of what the busiest player has
 * played is enough.
 */
export function rankProspects<T extends Prospect>(players: readonly T[]): T[] {
  const games = (player: Prospect) => player.projection?.games ?? 0;
  const perGame = (player: Prospect) => player.projection?.pointsPerGame ?? 0;
  const most = players.reduce((highest, player) => Math.max(highest, games(player)), 0);
  const enough = Math.max(1, Math.min(ENOUGH_GAMES, Math.ceil(most / 4)));
  // A rookie's number leans on his place in the NBA draft, not on a big night.
  const proven = (player: Prospect) =>
    games(player) >= enough || (player.projection?.draftPick ?? null) !== null;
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

/** How many of a lineup's slots players with these positions can fill between them. */
const filled = (slots: LineupSlots, players: readonly (readonly Position[])[]) =>
  seat(slots, players, (positions) => positions).size;

/**
 * What an automatic pick takes: the first player on the team's wish list who
 * is still free, and otherwise the best one left. While the team cannot yet
 * fill its lineup, the best one who fills one more of its slots goes first,
 * so a team drafted this way can field one.
 *
 * `free` must already be in ranked order. Null when nobody is left.
 */
export function automaticPick<T extends { id: number; positions: readonly Position[] }>(
  free: readonly T[],
  queue: readonly number[],
  slots: LineupSlots,
  mine: readonly (readonly Position[])[],
): T | null {
  for (const id of queue) {
    const wanted = free.find((player) => player.id === id);
    if (wanted) return wanted;
  }
  const now = filled(slots, mine);
  if (now < lineupSize(slots)) {
    const needed = free.find((player) => filled(slots, [...mine, player.positions]) > now);
    if (needed) return needed;
  }
  return free[0] ?? null;
}
