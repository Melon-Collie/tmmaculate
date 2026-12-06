import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHub, type LiveEvent } from "./hub.ts";
import { parseSignal } from "./signal.ts";

/** A watcher that writes down what it is told. */
function watcher(userId: string, leagueId: number, teamId: number) {
  const told: LiveEvent[] = [];
  let ended = false;
  return {
    told,
    get ended() {
      return ended;
    },
    userId,
    leagueId,
    teamId,
    tell: (what: LiveEvent) => {
      told.push(what);
    },
    end: () => {
      ended = true;
    },
  };
}

const signal = (value: unknown) => JSON.stringify(value);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the hub", () => {
  it("tells the watchers of the league that changed, and nobody else", () => {
    const hub = createHub();
    const ana = watcher("ana", 1, 10);
    const ben = watcher("ben", 1, 11);
    const cat = watcher("cat", 2, 20);
    for (const one of [ana, ben, cat]) hub.add(one);

    hub.receive(signal({ league: 1 }));

    expect(ana.told).toEqual(["league"]);
    expect(ben.told).toEqual(["league"]);
    expect(cat.told).toEqual([]);
  });

  it("says when only the feed changed", () => {
    const hub = createHub();
    const ana = watcher("ana", 1, 10);
    hub.add(ana);

    hub.receive(signal({ league: 1, feed: true }));

    expect(ana.told).toEqual(["feed"]);
  });

  it("keeps a change for some teams from everyone else", () => {
    const hub = createHub();
    const ana = watcher("ana", 1, 10);
    const ben = watcher("ben", 1, 11);
    const cat = watcher("cat", 1, 12);
    for (const one of [ana, ben, cat]) hub.add(one);

    hub.receive(signal({ league: 1, teams: [10, 12] }));

    expect(ana.told).toEqual(["league"]);
    expect(ben.told).toEqual([]);
    expect(cat.told).toEqual(["league"]);
  });

  it("stops telling a watcher that has left", () => {
    const hub = createHub();
    const ana = watcher("ana", 1, 10);
    const leave = hub.add(ana);
    expect(hub.size).toBe(1);

    leave();
    hub.receive(signal({ league: 1 }));

    expect(ana.told).toEqual([]);
    expect(hub.size).toBe(0);
  });

  it("tells everyone about stats once, however many signals come close together", () => {
    const hub = createHub({ statsDelayMs: 1000 });
    const ana = watcher("ana", 1, 10);
    const cat = watcher("cat", 2, 20);
    hub.add(ana);
    hub.add(cat);

    for (let game = 0; game < 10; game++) hub.receive(signal({ stats: true }));
    expect(ana.told).toEqual([]);
    vi.advanceTimersByTime(1000);
    expect(ana.told).toEqual(["stats"]);
    expect(cat.told).toEqual(["stats"]);

    hub.receive(signal({ stats: true }));
    vi.advanceTimersByTime(1000);
    expect(ana.told).toEqual(["stats", "stats"]);
  });

  it("ends a person's oldest stream when they open one too many", () => {
    const hub = createHub({ maxPerUser: 2 });
    const first = watcher("ana", 1, 10);
    const second = watcher("ana", 2, 20);
    const third = watcher("ana", 1, 10);
    const other = watcher("ben", 1, 11);
    for (const one of [first, other, second, third]) hub.add(one);

    expect(first.ended).toBe(true);
    expect(second.ended).toBe(false);
    expect(third.ended).toBe(false);
    expect(other.ended).toBe(false);
    expect(hub.size).toBe(3);

    hub.receive(signal({ league: 1 }));
    expect(first.told).toEqual([]);
    expect(third.told).toEqual(["league"]);
  });

  it("has everyone load everything again after signals may have been lost", () => {
    const hub = createHub();
    const ana = watcher("ana", 1, 10);
    const cat = watcher("cat", 2, 20);
    hub.add(ana);
    hub.add(cat);

    hub.missed();

    expect(ana.told).toEqual(["league"]);
    expect(cat.told).toEqual(["league"]);
  });

  it("ends every stream when it closes, and tells nobody anything after", () => {
    const hub = createHub({ statsDelayMs: 1000 });
    const ana = watcher("ana", 1, 10);
    hub.add(ana);
    hub.receive(signal({ stats: true }));

    hub.close();
    vi.advanceTimersByTime(5000);

    expect(ana.ended).toBe(true);
    expect(ana.told).toEqual([]);
    expect(hub.size).toBe(0);
  });

  it("ignores what is not a signal", () => {
    const hub = createHub();
    const ana = watcher("ana", 1, 10);
    hub.add(ana);

    for (const junk of [
      "",
      "not json",
      "null",
      "7",
      "[]",
      "{}",
      '{"league":"1"}',
      '{"league":0}',
    ]) {
      hub.receive(junk);
    }
    hub.receive(signal({ league: 1, teams: "10" }));
    hub.receive(signal({ league: 1, teams: [10, "x"] }));

    expect(ana.told).toEqual([]);
  });
});

describe("parseSignal", () => {
  it("reads the signals this server sends", () => {
    expect(parseSignal('{"league":3}')).toEqual({ league: 3 });
    expect(parseSignal('{"league":3,"feed":true}')).toEqual({ league: 3, feed: true });
    expect(parseSignal('{"league":3,"teams":[1,2]}')).toEqual({ league: 3, teams: [1, 2] });
    expect(parseSignal('{"stats":true}')).toEqual({ stats: true });
  });
});
