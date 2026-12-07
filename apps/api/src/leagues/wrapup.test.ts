import { describe, expect, it } from "vitest";
import { calledOut } from "./wrapup.ts";

const team = (id: number, score: number, possible: number) => ({ id, score, possible });

describe("calledOut", () => {
  it("names the highest and lowest scores, and the fewest and most points left unused", () => {
    expect(
      calledOut([team(1, 300, 310), team(2, 250, 330), team(3, 200, 205), team(4, 320, 350)]),
    ).toEqual({ best: 4, worst: 3, bestManaged: 3, worstManaged: 2 });
  });

  it("lets one team be more than one of them", () => {
    expect(calledOut([team(1, 300, 300), team(2, 100, 180)])).toEqual({
      best: 1,
      worst: 2,
      bestManaged: 1,
      worstManaged: 2,
    });
  });

  it("gives level scores to the team that joined first, and the bottom to the last", () => {
    const named = calledOut([team(3, 200, 250), team(1, 200, 260), team(2, 100, 100)]);
    expect(named.best).toBe(1);
    expect(calledOut([team(1, 300, 300), team(3, 100, 150), team(2, 100, 160)]).worst).toBe(3);
  });

  it("gives level points unused to the team that scored more, both ways", () => {
    expect(
      calledOut([team(1, 200, 210), team(2, 300, 310), team(3, 150, 190), team(4, 250, 290)]),
    ).toMatchObject({ bestManaged: 2, worstManaged: 3 });
  });

  it("does not count a team that could have scored nothing as managed", () => {
    expect(calledOut([team(1, 0, 0), team(2, 200, 230), team(3, 150, 160)])).toEqual({
      best: 2,
      worst: 1,
      bestManaged: 3,
      worstManaged: 2,
    });
  });

  it("names nobody when there is nobody to tell apart", () => {
    const nobody = { best: null, worst: null, bestManaged: null, worstManaged: null };
    expect(calledOut([])).toEqual(nobody);
    expect(calledOut([team(1, 200, 250)])).toEqual(nobody);
    expect(calledOut([team(1, 200, 250), team(2, 200, 250)])).toEqual(nobody);
    // Level scores can still be managed differently, and the other way round.
    expect(calledOut([team(1, 200, 250), team(2, 200, 210)])).toEqual({
      ...nobody,
      bestManaged: 2,
      worstManaged: 1,
    });
    expect(calledOut([team(1, 200, 200), team(2, 100, 100)])).toEqual({
      ...nobody,
      best: 1,
      worst: 2,
    });
  });
});
