// Who is watching which league right now, and passing signals on to them.
// It lives in the server's memory and knows nothing of HTTP or the database:
// index.ts feeds it what Postgres NOTIFY delivers and routes/live.ts turns
// what it tells a watcher into a stream.
import { parseSignal } from "./signal.ts";

/**
 * What a watcher is told. "league": load everything of the league again.
 * "feed": only its feed. "stats": whatever shows scores or stats.
 */
export type LiveEvent = "league" | "feed" | "stats";

export interface Watcher {
  userId: string;
  leagueId: number;
  /** The watcher's team in the league. */
  teamId: number;
  tell(what: LiveEvent): void;
  /** The hub is done with this watcher; its stream should end. */
  end(): void;
}

export interface HubOptions {
  /**
   * How long to wait after a stats signal before telling anyone, so a poll
   * that updates ten games one after the other is told about once.
   */
  statsDelayMs?: number;
  /** How many streams one person can hold. One more ends their oldest. */
  maxPerUser?: number;
}

export type Hub = ReturnType<typeof createHub>;

export function createHub({ statsDelayMs = 1500, maxPerUser = 10 }: HubOptions = {}) {
  const byLeague = new Map<number, Set<Watcher>>();
  // Insertion order is age: a Set keeps it, so the first of a user is the oldest.
  const byUser = new Map<string, Set<Watcher>>();
  let statsTimer: ReturnType<typeof setTimeout> | null = null;

  function remove(watcher: Watcher) {
    const inLeague = byLeague.get(watcher.leagueId);
    inLeague?.delete(watcher);
    if (inLeague?.size === 0) byLeague.delete(watcher.leagueId);
    const ofUser = byUser.get(watcher.userId);
    ofUser?.delete(watcher);
    if (ofUser?.size === 0) byUser.delete(watcher.userId);
  }

  const everyone = () => [...byLeague.values()].flatMap((watchers) => [...watchers]);

  return {
    /** Starts telling a watcher. Returns how to stop. */
    add(watcher: Watcher): () => void {
      const ofUser = byUser.get(watcher.userId) ?? new Set();
      byUser.set(watcher.userId, ofUser);
      const inLeague = byLeague.get(watcher.leagueId) ?? new Set();
      byLeague.set(watcher.leagueId, inLeague);
      ofUser.add(watcher);
      inLeague.add(watcher);
      while (ofUser.size > maxPerUser) {
        const [oldest] = ofUser;
        if (!oldest) break;
        remove(oldest);
        oldest.end();
      }
      return () => remove(watcher);
    },

    /** Takes one NOTIFY payload. Anything that is not a signal is ignored. */
    receive(payload: string): void {
      const signal = parseSignal(payload);
      if (!signal) return;
      if ("stats" in signal) {
        statsTimer ??= setTimeout(() => {
          statsTimer = null;
          for (const watcher of everyone()) watcher.tell("stats");
        }, statsDelayMs);
        return;
      }
      const what: LiveEvent = signal.feed ? "feed" : "league";
      for (const watcher of byLeague.get(signal.league) ?? []) {
        if (signal.teams && !signal.teams.includes(watcher.teamId)) continue;
        watcher.tell(what);
      }
    },

    /**
     * Signals may have been lost (the connection that listens for them
     * dropped and came back), so everyone loads everything again.
     */
    missed(): void {
      for (const watcher of everyone()) watcher.tell("league");
    },

    /** Ends every stream, for a server that is shutting down. */
    close(): void {
      if (statsTimer) clearTimeout(statsTimer);
      statsTimer = null;
      for (const watcher of everyone()) {
        remove(watcher);
        watcher.end();
      }
    },

    /** How many streams are open. */
    get size(): number {
      let count = 0;
      for (const watchers of byLeague.values()) count += watchers.size;
      return count;
    },
  };
}
