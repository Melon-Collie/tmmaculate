import { describe, expect, it } from "vitest";
import type { Position } from "../contract.ts";
import { fillOpenSlots, lineupSize, slotFits, toPosition } from "./positions.ts";

describe("positions", () => {
  it("fold a data source's labels into G, F and C", () => {
    expect(["G", "PG", "sg"].map(toPosition)).toEqual(["G", "G", "G"]);
    expect(["F", "SF", "PF"].map(toPosition)).toEqual(["F", "F", "F"]);
    expect(toPosition("C")).toBe("C");
    expect(["G-F", "F-C", "c-f", "F/C"].map(toPosition)).toEqual(["G", "F", "C", "F"]);
    expect(toPosition("coach")).toBeNull();
    expect(toPosition("")).toBeNull();
    expect(toPosition(null)).toBeNull();
  });

  it("fit their own slot and utility", () => {
    expect(slotFits("G", "G")).toBe(true);
    expect(slotFits("F", "G")).toBe(false);
    expect(slotFits("UTIL", "C")).toBe(true);
    expect(slotFits("UTIL", null)).toBe(true);
    expect(slotFits("C", null)).toBe(false);
    expect(lineupSize({ G: 2, F: 2, C: 1, UTIL: 2 })).toBe(7);
  });
});

describe("filling empty slots", () => {
  const game = (id: number, position: Position | null, points: number) => ({
    id,
    position,
    points,
  });
  const placed = (open: Parameters<typeof fillOpenSlots>[0], games: ReturnType<typeof game>[]) =>
    fillOpenSlots(open, games).map(({ slot, candidate }) => `${slot}:${candidate.id}`);

  it("takes the best games, each in his own position before utility", () => {
    const games = [game(1, "G", 30), game(2, "G", 50), game(3, "G", 40), game(4, "F", 10)];
    expect(placed({ G: 1, F: 0, C: 0, UTIL: 1 }, games)).toEqual(["G:2", "UTIL:3"]);
  });

  it("keeps utility for whoever has nowhere else to go", () => {
    // The forward has no slot of his own, so the guards must share the one guard slot.
    const games = [game(1, "F", 50), game(2, "G", 40), game(3, "G", 30)];
    expect(placed({ G: 1, F: 0, C: 0, UTIL: 1 }, games)).toEqual(["UTIL:1", "G:2"]);
  });

  it("puts a player without a position in utility only", () => {
    expect(placed({ G: 1, F: 1, C: 1, UTIL: 0 }, [game(1, null, 99)])).toEqual([]);
    expect(placed({ G: 0, F: 0, C: 0, UTIL: 1 }, [game(1, null, 99)])).toEqual(["UTIL:1"]);
  });

  it("leaves a slot empty before filling it with a game worth nothing or less", () => {
    const games = [game(1, "C", 0), game(2, "C", -3), game(3, "C", 4)];
    expect(placed({ G: 0, F: 0, C: 2, UTIL: 1 }, games)).toEqual(["C:3"]);
  });

  it("settles a tie the same way every time", () => {
    const games = [game(9, "G", 20), game(4, "G", 20)];
    expect(placed({ G: 1, F: 0, C: 0, UTIL: 0 }, games)).toEqual(["G:4"]);
  });
});
