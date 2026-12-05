import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "../providers/types.ts";
import { type LastRunStore, retryDelay, startScheduler } from "./scheduler.ts";

const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

function memoryStore(initial: Record<string, Date> = {}): LastRunStore & { saved: string[] } {
  const runs = new Map(Object.entries(initial));
  const saved: string[] = [];
  return {
    saved,
    load: async (name) => runs.get(name) ?? null,
    save: async (name, at) => {
      runs.set(name, at);
      saved.push(`${name}@${at.toISOString()}`);
    },
  };
}

describe("startScheduler", () => {
  it("runs a job straight away and then once per interval", async () => {
    const run = vi.fn(async () => {});
    const scheduler = startScheduler({ jobs: [{ name: "a", everyMs: 10 * MINUTE, run }] });

    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30 * MINUTE);
    expect(run).toHaveBeenCalledTimes(5);

    await scheduler.stop();
  });

  it("never overlaps a job with itself: the interval starts when a run ends", async () => {
    let running = 0;
    let maxRunning = 0;
    const run = vi.fn(async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 25 * MINUTE));
      running--;
    });
    const scheduler = startScheduler({ jobs: [{ name: "slow", everyMs: 10 * MINUTE, run }] });

    // 0-25 first run, 35-60 second run, 70-... third run.
    await vi.advanceTimersByTimeAsync(71 * MINUTE);
    expect(run).toHaveBeenCalledTimes(3);
    expect(maxRunning).toBe(1);

    const stopping = scheduler.stop();
    await vi.advanceTimersByTimeAsync(25 * MINUTE);
    await stopping;
  });

  it("runs one job at a time, making a job that comes due wait its turn", async () => {
    const events: string[] = [];
    const job = (name: string, takesMs: number) => ({
      name,
      everyMs: 60 * MINUTE,
      run: async () => {
        events.push(`${name} starts`);
        await new Promise((resolve) => setTimeout(resolve, takesMs));
        events.push(`${name} ends`);
      },
    });
    const scheduler = startScheduler({ jobs: [job("a", 5 * MINUTE), job("b", MINUTE)] });

    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(events).toEqual(["a starts", "a ends", "b starts", "b ends"]);

    await scheduler.stop();
  });

  it("starts jobs in the order listed, even when one has to look up its last run first", async () => {
    const order: string[] = [];
    const slowStore: LastRunStore = {
      load: () => new Promise((resolve) => setTimeout(() => resolve(null), 50)),
      save: async () => {},
    };
    const scheduler = startScheduler({
      lastRuns: slowStore,
      jobs: [
        {
          name: "rosters",
          everyMs: 60 * MINUTE,
          persist: true,
          run: async () => void order.push("rosters"),
        },
        { name: "injuries", everyMs: 60 * MINUTE, run: async () => void order.push("injuries") },
      ],
    });

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(order).toEqual(["rosters", "injuries"]);
    await scheduler.stop();
  });

  it("does not start a waiting job once stopped", async () => {
    const waiting = vi.fn(async () => {});
    const scheduler = startScheduler({
      jobs: [
        {
          name: "slow",
          everyMs: 60 * MINUTE,
          run: () => new Promise((resolve) => setTimeout(resolve, 5 * MINUTE)),
        },
        { name: "waiting", everyMs: 60 * MINUTE, run: waiting },
      ],
    });
    await vi.advanceTimersByTimeAsync(MINUTE);

    const stopping = scheduler.stop();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    await stopping;
    expect(waiting).not.toHaveBeenCalled();
  });

  it("keeps a job going after it fails, retrying sooner than the interval and backing off", async () => {
    const errors: number[] = [];
    let calls = 0;
    const run = vi.fn(async () => {
      calls++;
      if (calls <= 3) throw new Error("boom");
    });
    const scheduler = startScheduler({
      jobs: [{ name: "flaky", everyMs: 24 * 60 * MINUTE, run }],
      onError: (_job, _error, retryInMs) => errors.push(retryInMs),
    });

    await vi.advanceTimersByTimeAsync(0); // fails, retry in 1 min
    await vi.advanceTimersByTimeAsync(1 * MINUTE); // fails, retry in 2 min
    await vi.advanceTimersByTimeAsync(2 * MINUTE); // fails, retry in 4 min
    expect(errors).toEqual([1 * MINUTE, 2 * MINUTE, 4 * MINUTE]);
    await vi.advanceTimersByTimeAsync(4 * MINUTE); // succeeds
    expect(run).toHaveBeenCalledTimes(4);

    // Back on the normal interval, and the backoff has reset.
    await vi.advanceTimersByTimeAsync(24 * 60 * MINUTE - 1);
    expect(run).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(5);

    await scheduler.stop();
  });

  it("does not let one failing job hold up another", async () => {
    const good = vi.fn(async () => {});
    const bad = vi.fn(async () => {
      throw new Error("boom");
    });
    const scheduler = startScheduler({
      jobs: [
        { name: "bad", everyMs: MINUTE, run: bad },
        { name: "good", everyMs: MINUTE, run: good },
      ],
    });
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(good).toHaveBeenCalledTimes(6);
    await scheduler.stop();
  });

  it("waits out the rest of the interval for a persisted job that ran before the restart", async () => {
    const run = vi.fn(async () => {});
    const lastRuns = memoryStore({ daily: new Date("2026-12-05T06:00:00Z") });
    const scheduler = startScheduler({
      jobs: [{ name: "daily", everyMs: 24 * 60 * MINUTE, persist: true, run }],
      lastRuns,
    });

    // Last ran six hours ago, so it is due in eighteen.
    await vi.advanceTimersByTimeAsync(18 * 60 * MINUTE - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(lastRuns.saved).toEqual(["daily@2026-12-06T06:00:00.000Z"]);

    await scheduler.stop();
  });

  it("runs a persisted job straight away when it is overdue or has never run", async () => {
    const overdue = vi.fn(async () => {});
    const never = vi.fn(async () => {});
    const scheduler = startScheduler({
      jobs: [
        { name: "overdue", everyMs: 60 * MINUTE, persist: true, run: overdue },
        { name: "never", everyMs: 60 * MINUTE, persist: true, run: never },
      ],
      lastRuns: memoryStore({ overdue: new Date("2026-12-05T09:00:00Z") }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(overdue).toHaveBeenCalledTimes(1);
    expect(never).toHaveBeenCalledTimes(1);
    await scheduler.stop();
  });

  it("does not record a failed run as a success", async () => {
    const lastRuns = memoryStore();
    const scheduler = startScheduler({
      jobs: [
        {
          name: "daily",
          everyMs: 60 * MINUTE,
          persist: true,
          run: async () => {
            throw new Error("boom");
          },
        },
      ],
      lastRuns,
    });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(lastRuns.saved).toEqual([]);
    await scheduler.stop();
  });

  it("stops promptly while idle and runs nothing afterwards", async () => {
    const run = vi.fn(async () => {});
    const scheduler = startScheduler({ jobs: [{ name: "a", everyMs: MINUTE, run }] });
    await vi.advanceTimersByTimeAsync(0);

    await scheduler.stop();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("retryDelay", () => {
  it("doubles from one minute and is capped at thirty", () => {
    const error = new Error("boom");
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => retryDelay(error, n) / MINUTE)).toEqual([
      1, 2, 4, 8, 16, 30, 30,
    ]);
  });

  it("waits the full thirty minutes as soon as the provider blocks us", () => {
    expect(retryDelay(new ProviderError("blocked", "403"), 1)).toBe(30 * MINUTE);
  });
});
