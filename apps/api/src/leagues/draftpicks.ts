// The draft's arithmetic: which team makes which pick, and what an automatic
// pick takes. No database here.
import type { DraftOrder, LineupSlots, Position } from "../contract.ts";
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

export interface Prospect {
  id: number;
  name: string;
  position: Position | null;
  gamesPlayed: number;
  fantasyPoints: number;
}

/**
 * Players in the order an automatic pick goes through them: best fantasy
 * points per game first. Someone who has played less than a quarter of the
 * games the busiest player has comes after everyone who has, so that one big
 * night in October does not top the list; those are ordered by their total.
 */
export function rankProspects<T extends Prospect>(players: readonly T[]): T[] {
  const most = players.reduce((games, player) => Math.max(games, player.gamesPlayed), 0);
  const enough = Math.max(1, Math.ceil(most / 4));
  const proven = (player: Prospect) => player.gamesPlayed >= enough;
  const perGame = (player: Prospect) => player.fantasyPoints / player.gamesPlayed;
  return [...players].sort((a, b) => {
    if (proven(a) !== proven(b)) return proven(a) ? -1 : 1;
    return (
      (proven(a) ? perGame(b) - perGame(a) : 0) ||
      b.fantasyPoints - a.fantasyPoints ||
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
