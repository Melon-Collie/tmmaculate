// Live updates as the server wires them up: feeding the hub from the
// database, and who may watch a league.
import { sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { requireMember, type Viewer } from "../leagues/access.ts";
import { createHub, type Hub, type LiveEvent } from "./hub.ts";
import { LIVE_CHANNEL } from "./signal.ts";

export type { Hub, LiveEvent } from "./hub.ts";
export { createHub } from "./hub.ts";
export { LIVE_CHANNEL } from "./signal.ts";

/** A payload that is not a signal, sent once at startup to see that NOTIFY arrives at all. */
const PROBE = "probe";

/**
 * Starts passing the database's signals to a hub, and answers whether they
 * really arrive: a NOTIFY sent now has to come back within `waitMs`. Behind
 * a pooler that hands out a connection per transaction, listening succeeds
 * and nothing is ever heard.
 */
export async function feedHub(
  database: {
    db: Db;
    listen: (
      channel: string,
      onNotify: (payload: string) => void,
      onListening?: () => void,
    ) => Promise<void>;
  },
  hub: Hub,
  waitMs = 3000,
): Promise<boolean> {
  let listening = false;
  let probed = () => {};
  const heard = new Promise<boolean>((resolve) => {
    probed = () => resolve(true);
    setTimeout(() => resolve(false), waitMs).unref();
  });
  await database.listen(
    LIVE_CHANNEL,
    (payload) => (payload === PROBE ? probed() : hub.receive(payload)),
    () => {
      // Every time but the first, signals may have gone by unheard.
      if (listening) hub.missed();
      listening = true;
    },
  );
  await database.db.execute(sql`select pg_notify(${LIVE_CHANNEL}, ${PROBE})`);
  return heard;
}

export interface LiveListener {
  tell(what: LiveEvent): void;
  end(): void;
}

export type LiveService = ReturnType<typeof createLiveService>;

/**
 * With no hub given it makes one nothing feeds, so watchers are told
 * nothing: enough for tests that are about something else.
 */
export function createLiveService(db: Db, hub: Hub = createHub()) {
  return {
    /**
     * Checks that the viewer has a team in the league, and answers with how
     * to start watching it. Starting returns how to stop.
     */
    async watch(viewer: Viewer, leagueId: number): Promise<(listener: LiveListener) => () => void> {
      const { myTeamId } = await requireMember(db, leagueId, viewer);
      return (listener) => hub.add({ userId: viewer.id, leagueId, teamId: myTeamId, ...listener });
    },
  };
}
