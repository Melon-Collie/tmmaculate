// Positions and lineup slots: which player fits where. No database here.
import type { LineupSlot, LineupSlots, Position } from "../contract.ts";

/**
 * The position a roster cares about, from whatever label a data source uses.
 * ESPN only says G, F or C; finer labels from another source fold into those,
 * and a player listed at two ("G-F") counts as the first.
 */
export function toPosition(label: string | null): Position | null {
  switch (label?.split(/[-/]/)[0]?.trim().toUpperCase()) {
    case "G":
    case "PG":
    case "SG":
      return "G";
    case "F":
    case "SF":
    case "PF":
      return "F";
    case "C":
      return "C";
    default:
      return null;
  }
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

/** A utility slot takes anyone; the others take their own position. */
export const slotFits = (slot: LineupSlot, position: Position | null) =>
  slot === "UTIL" || slot === position;

export const lineupSize = (slots: LineupSlots) =>
  SLOT_ORDER.reduce((sum, slot) => sum + slots[slot], 0);

/**
 * Fills empty slots with the games worth the most, for a week nobody finished
 * by hand. A player goes to his own position while it has room and to utility
 * after that, best game first, which gives the highest total there is. Games
 * worth nothing or less are left out.
 */
export function fillOpenSlots<T extends { id: number; position: Position | null; points: number }>(
  open: LineupSlots,
  candidates: readonly T[],
): { slot: LineupSlot; candidate: T }[] {
  const left = { ...open };
  const placed: { slot: LineupSlot; candidate: T }[] = [];
  const best = candidates
    .filter((candidate) => candidate.points > 0)
    .sort((a, b) => b.points - a.points || a.id - b.id);
  for (const candidate of best) {
    const { position } = candidate;
    const slot = position !== null && left[position] > 0 ? position : left.UTIL > 0 ? "UTIL" : null;
    if (slot === null) continue;
    left[slot] -= 1;
    placed.push({ slot, candidate });
  }
  return placed;
}
