import { describe, expect, it } from "vitest";
import { fillOpenSlots, lineupSize, seat, slotFits, toPositions } from "./positions.ts";

describe("positions", () => {
  it("fold a data source's labels into G, F and C", () => {
    expect(["G", "PG", "sg"].map(toPositions)).toEqual([["G"], ["G"], ["G"]]);
    expect(["F", "SF", "PF"].map(toPositions)).toEqual([["F"], ["F"], ["F"]]);
    expect(toPositions("C")).toEqual(["C"]);
    expect(toPositions("coach")).toEqual([]);
    expect(toPositions("")).toEqual([]);
    expect(toPositions(null)).toEqual([]);
  });

  it("are both of them for a player listed at two, the first one first", () => {
    expect(["G-F", "F-G", "F-C", "c-f", "F/C"].map(toPositions)).toEqual([
      ["G", "F"],
      ["F", "G"],
      ["F", "C"],
      ["C", "F"],
      ["F", "C"],
    ]);
    // Two kinds of guard are one position, and a part we do not know is left out.
    expect(toPositions("PG-SG")).toEqual(["G"]);
    expect(toPositions("G-X")).toEqual(["G"]);
  });

  it("fit their own slots and utility", () => {
    expect(slotFits("G", ["G"])).toBe(true);
    expect(slotFits("F", ["G"])).toBe(false);
    expect(slotFits("F", ["G", "F"])).toBe(true);
    expect(slotFits("C", ["G", "F"])).toBe(false);
    expect(slotFits("UTIL", ["C"])).toBe(true);
    expect(slotFits("UTIL", [])).toBe(true);
    expect(slotFits("C", [])).toBe(false);
    expect(lineupSize({ G: 2, F: 2, C: 1, UTIL: 2 })).toBe(7);
  });
});

describe("seating players", () => {
  const seated = (open: Parameters<typeof seat>[0], labels: string[]) => {
    const players = labels.map((label, index) => ({ index, positions: toPositions(label) }));
    const slots = seat(open, players, (player) => player.positions);
    return players.map((player) => slots.get(player) ?? null);
  };

  it("puts a player at the position he is listed at first", () => {
    expect(seated({ G: 1, F: 1, C: 1, UTIL: 1 }, ["F-C", "C-F"])).toEqual(["F", "C"]);
  });

  it("moves someone to his other position to let another in", () => {
    // The wing starts at guard and makes way for the one who can only be a guard.
    expect(seated({ G: 1, F: 1, C: 0, UTIL: 0 }, ["G-F", "G"])).toEqual(["F", "G"]);
    // A chain: the big goes to center, the wing to forward, and the guard gets in.
    expect(seated({ G: 1, F: 1, C: 1, UTIL: 0 }, ["G-F", "F-C", "G"])).toEqual(["F", "C", "G"]);
  });

  it("never unseats an earlier player for a later one", () => {
    expect(seated({ G: 1, F: 0, C: 0, UTIL: 0 }, ["G", "G-F"])).toEqual(["G", null]);
    expect(seated({ G: 1, F: 1, C: 0, UTIL: 0 }, ["G", "F", "G-F"])).toEqual(["G", "F", null]);
  });
});

describe("filling empty slots", () => {
  const game = (id: number, label: string | null, points: number) => ({
    id,
    positions: toPositions(label),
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

  it("uses a player's second position when that gets more games in", () => {
    // The best game is a wing's. At guard he would shut out the guard below
    // him, so he counts at forward and all three games count.
    const games = [game(1, "G-F", 50), game(2, "G", 40), game(3, "F-C", 30), game(4, "F", 20)];
    expect(placed({ G: 1, F: 1, C: 1, UTIL: 0 }, games)).toEqual(["F:1", "G:2", "C:3"]);
  });

  it("gives the highest total there is, whoever has to move", () => {
    const open = { G: 1, F: 1, C: 1, UTIL: 1 };
    const labels = ["G", "F", "C", "G-F", "F-C", "F-G", "C-F", null];
    // Every way of picking games for the slots, the slow way.
    const bestTotal = (games: ReturnType<typeof game>[]) => {
      let best = 0;
      const slots = ["G", "F", "C", "UTIL"] as const;
      const go = (index: number, used: Set<number>, total: number) => {
        best = Math.max(best, total);
        const slot = slots[index];
        if (slot === undefined) return;
        go(index + 1, used, total);
        for (const one of games) {
          if (used.has(one.id) || one.points <= 0 || !slotFits(slot, one.positions)) continue;
          go(index + 1, new Set([...used, one.id]), total + one.points);
        }
      };
      go(0, new Set(), 0);
      return best;
    };
    // Made-up rosters from a fixed sequence, so the test is the same every run.
    let state = 7;
    const next = (below: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % below;
    };
    for (let round = 0; round < 300; round++) {
      const games = Array.from({ length: 3 + next(5) }, (_, id) =>
        game(id + 1, labels[next(labels.length)] ?? null, next(60) - 5),
      );
      const filled = fillOpenSlots(open, games);
      const total = filled.reduce((sum, { candidate }) => sum + candidate.points, 0);
      expect(total, JSON.stringify(games)).toBe(bestTotal(games));
      // Nobody twice, nobody where he does not fit, and no slot twice over.
      expect(new Set(filled.map(({ candidate }) => candidate.id)).size).toBe(filled.length);
      expect(filled.every(({ slot, candidate }) => slotFits(slot, candidate.positions))).toBe(true);
      for (const slot of ["G", "F", "C", "UTIL"] as const) {
        expect(filled.filter((one) => one.slot === slot).length).toBeLessThanOrEqual(open[slot]);
      }
    }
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
