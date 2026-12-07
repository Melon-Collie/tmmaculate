// Writing down what happens in a league, for its feed. Whatever makes the
// thing happen calls one of these in the same transaction; reading the feed
// and what members add to it is in feed.ts.
//
// This imports nothing but the schema, so anything can call it.
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import type { Tx } from "../db/client.ts";
import { draftPicks, feedItems, matchups } from "../db/schema.ts";

/**
 * A new feed item for an add, a drop or a claim, to put in the `feedItemId`
 * of the roster moves it is about. A claim and the drop that made room for
 * it share one.
 */
export async function moveItem(tx: Tx, leagueId: number, at: Date): Promise<number> {
  const [item] = await tx
    .insert(feedItems)
    .values({ leagueId, kind: "move", at })
    .returning({ id: feedItems.id });
  if (!item) throw new Error("The feed item was not written");
  return item.id;
}

/** Two teams have agreed on a trade: from here on it is the league's business. */
export async function tradeAgreed(
  tx: Tx,
  leagueId: number,
  tradeId: number,
  at: Date,
): Promise<void> {
  await tx.insert(feedItems).values({ leagueId, kind: "trade", at, tradeId });
}

/**
 * Trades have ended, one way or another. The ones the league knew about go
 * back to the top of its feed; an offer that never was agreed has no item.
 */
export async function tradesEnded(tx: Tx, tradeIds: readonly number[], at: Date): Promise<void> {
  if (tradeIds.length === 0) return;
  await tx
    .update(feedItems)
    .set({ at })
    .where(inArray(feedItems.tradeId, [...tradeIds]));
}

/** A week has closed: every matchup played in it has a result. */
export async function weekClosed(tx: Tx, leagueId: number, week: string, at: Date): Promise<void> {
  const played = await tx
    .select({ id: matchups.id })
    .from(matchups)
    .where(and(eq(matchups.leagueId, leagueId), eq(matchups.week, week)))
    .orderBy(matchups.id);
  if (played.length === 0) return;
  await tx
    .insert(feedItems)
    .values(played.map((row) => ({ leagueId, kind: "matchup" as const, at, matchupId: row.id })));
}

/**
 * A closed week has a wrap-up. Written after the week's results, so that it
 * stands above them in the feed.
 */
export async function weekWrappedUp(
  tx: Tx,
  leagueId: number,
  week: string,
  at: Date,
): Promise<void> {
  await tx.insert(feedItems).values({ leagueId, kind: "wrap_up", at, week });
}

/** A draft pick was made. Each round has one item, which moves up with every pick. */
export async function pickMade(tx: Tx, leagueId: number, round: number, at: Date): Promise<void> {
  await tx
    .insert(feedItems)
    .values({ leagueId, kind: "draft_round", at, draftId: leagueId, round })
    .onConflictDoUpdate({ target: [feedItems.draftId, feedItems.round], set: { at } });
}

/**
 * A draft pick was taken back. If it was the only one of its round, the
 * round's item goes too, with whatever was written under it.
 */
export async function pickTakenBack(
  tx: Tx,
  leagueId: number,
  round: number,
  teams: number,
): Promise<void> {
  const [left] = await tx
    .select({ pick: draftPicks.pick })
    .from(draftPicks)
    .where(
      and(
        eq(draftPicks.leagueId, leagueId),
        gte(draftPicks.pick, (round - 1) * teams + 1),
        lte(draftPicks.pick, round * teams),
      ),
    )
    .limit(1);
  if (left) return;
  await tx
    .delete(feedItems)
    .where(and(eq(feedItems.draftId, leagueId), eq(feedItems.round, round)));
}
