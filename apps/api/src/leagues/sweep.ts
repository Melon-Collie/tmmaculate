// Settling what is due with nobody there. Everything with a deadline (a
// week's close, a draft pick, a trade's review, a waiver run) is settled by
// the next request to its league, as of the moment it was due. That is
// enough for whoever makes the request, and not for the person waiting to
// hear it is their pick: so this finds the leagues that have something due
// and settles them, the same way a request would. It runs on a timer
// (notices/index.ts); running it late, twice or in two processes changes
// nothing about what comes out.
import { and, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { leagues } from "../db/schema.ts";
import { firstWeekOf, settle } from "./closing.ts";
import { runAtOrBefore } from "./waiverwire.ts";
import { lastClosedWeek } from "./weeks.ts";

/**
 * Settles every league that has something due. Answers how many it looked
 * at. One league failing is reported and does not hold up the others.
 */
export async function settleDueLeagues(
  db: Db,
  now: Date,
  onError: (leagueId: number, error: unknown) => void = () => {},
): Promise<number> {
  const due = lastClosedWeek(now);
  const moment = now.toISOString();
  const live = isNull(leagues.endedAt);

  // Written out with table names: these compare columns of the same name.
  const behind = await db
    .select()
    .from(leagues)
    .where(
      and(
        live,
        sql`not exists (select 1 from league_weeks w where w.league_id = leagues.id and w.week >= ${due})`,
      ),
    );
  const waiting = await db
    .select()
    .from(leagues)
    .where(
      and(
        live,
        sql`(
          exists (select 1 from drafts d where d.league_id = leagues.id
            and d.status = 'active' and d.deadline <= ${moment}::timestamptz)
          or exists (select 1 from trades t where t.league_id = leagues.id
            and t.status = 'accepted' and t.review = 'league'
            and t.review_ends_at <= ${moment}::timestamptz)
        )`,
      ),
    );
  // A league's runs are at the hour it chose, so the hour is looked at here:
  // a claim is due no sooner than the first run after it was made.
  const claimed = (
    await db
      .select({
        league: leagues,
        oldest: sql<string>`(select min(c.created_at) from waiver_claims c
          where c.league_id = leagues.id and c.status = 'pending')`,
      })
      .from(leagues)
      .where(
        and(
          live,
          sql`leagues.waivers <> 'none' and exists (select 1 from waiver_claims c
            where c.league_id = leagues.id and c.status = 'pending')`,
        ),
      )
  )
    .filter(({ league, oldest }) => new Date(oldest) < runAtOrBefore(now, league.waiverHour))
    .map(({ league }) => league);

  const found = new Map(
    [...behind.filter((league) => firstWeekOf(league) <= due), ...waiting, ...claimed].map(
      (league) => [league.id, league],
    ),
  );
  for (const league of found.values()) {
    try {
      // It looks again at what is due, under the league's lock if anything is.
      await settle(db, league, now);
    } catch (error) {
      onError(league.id, error);
    }
  }
  return found.size;
}
