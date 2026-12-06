// Positions and lineup slots: which player fits where. No database here.
import type { LineupSlot, LineupSlots, Position } from "../contract.ts";

const POSITION_OF: Record<string, Position> = {
  G: "G",
  PG: "G",
  SG: "G",
  F: "F",
  SF: "F",
  PF: "F",
  C: "C",
};

/**
 * The positions a player can be played at, from whatever label a data source
 * uses, the one it names first first. Finer labels fold into G, F and C, and
 * a player listed at two ("G-F", "F/C") has both. Empty when the label says
 * nothing we know.
 */
export function toPositions(label: string | null): Position[] {
  const found: Position[] = [];
  for (const part of label?.split(/[-/]/) ?? []) {
    const position = POSITION_OF[part.trim().toUpperCase()];
    if (position && !found.includes(position)) found.push(position);
  }
  return found;
}

/** The order slots are shown and filled in. */
export const SLOT_ORDER: readonly LineupSlot[] = ["G", "F", "C", "UTIL"];

export const DEFAULT_LINEUP_SLOTS: LineupSlots = { G: 2, F: 2, C: 1, UTIL: 2 };

export const SLOT_NAMES: Record<LineupSlot, string> = {
  G: "guard",
  F: "forward",
  C: "center",
  UTIL: "utility",
};

/** A utility slot takes anyone; the others take a player who has their position. */
export const slotFits = (slot: LineupSlot, positions: readonly Position[]) =>
  slot === "UTIL" || positions.includes(slot);

export const lineupSize = (slots: LineupSlots) =>
  SLOT_ORDER.reduce((sum, slot) => sum + slots[slot], 0);

/**
 * Gives each of `items` a slot of his own, in order, for as many as there is
 * room for: the first is seated if anyone can be, then the second if he can
 * be next to the first, and so on. Someone already seated moves to another
 * slot he fits when that lets a later one in, but never gives his place up.
 * A player takes a position's slot before a utility one, and the position
 * he is listed at first before his other.
 */
export function seat<T>(
  open: LineupSlots,
  items: readonly T[],
  positionsOf: (item: T) => readonly Position[],
): Map<T, LineupSlot> {
  const seats = SLOT_ORDER.flatMap((slot) => Array.from({ length: open[slot] }, () => slot));
  const holder: (T | undefined)[] = seats.map(() => undefined);
  const fits = (item: T) => {
    const positions = positionsOf(item);
    const rank = (slot: LineupSlot) =>
      slot === "UTIL" ? positions.length : positions.indexOf(slot);
    return seats
      .map((slot, index) => ({ slot, index }))
      .filter(({ slot }) => slotFits(slot, positions))
      .sort((a, b) => rank(a.slot) - rank(b.slot) || a.index - b.index)
      .map(({ index }) => index);
  };
  // An empty seat if he fits one; otherwise the seat of someone who can move.
  function place(item: T, tried: Set<number>): boolean {
    const mine = fits(item).filter((index) => !tried.has(index));
    const empty = mine.find((index) => holder[index] === undefined);
    if (empty !== undefined) {
      holder[empty] = item;
      return true;
    }
    for (const index of mine) {
      tried.add(index);
      const sitting = holder[index];
      if (sitting !== undefined && place(sitting, tried)) {
        holder[index] = item;
        return true;
      }
    }
    return false;
  }
  for (const item of items) place(item, new Set());

  const seated = new Map<T, LineupSlot>();
  holder.forEach((item, index) => {
    const slot = seats[index];
    if (item !== undefined && slot !== undefined) seated.set(item, slot);
  });
  return seated;
}

/**
 * Fills empty slots with the games worth the most, for a week nobody finished
 * by hand: best game first, each where `seat` puts him, which gives the
 * highest total there is. Games worth nothing or less are left out.
 */
export function fillOpenSlots<
  T extends { id: number; positions: readonly Position[]; points: number },
>(open: LineupSlots, candidates: readonly T[]): { slot: LineupSlot; candidate: T }[] {
  const best = candidates
    .filter((candidate) => candidate.points > 0)
    .sort((a, b) => b.points - a.points || a.id - b.id);
  const seated = seat(open, best, (candidate) => candidate.positions);
  return best.flatMap((candidate) => {
    const slot = seated.get(candidate);
    return slot === undefined ? [] : [{ slot, candidate }];
  });
}
