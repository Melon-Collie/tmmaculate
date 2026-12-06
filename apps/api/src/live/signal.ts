// Saying that something changed, so the pages showing it can load it again.
//
// A signal is a Postgres NOTIFY sent from the transaction that makes the
// change: it goes out when that commits and never if it rolls back, and
// Postgres folds equal ones from one transaction into one. It says where to
// look and nothing about what happened, so nothing private travels with it.
// The hub (hub.ts) hears them and passes them on to the open pages.
//
// This imports nothing but the database's types, so anything can call it.
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";

/** The NOTIFY channel every signal goes out on. */
export const LIVE_CHANNEL = "tmmaculate_live";

export type Signal =
  /**
   * A league changed. `feed` when only what members wrote in its feed did.
   * `teams` when only those teams may know that anything happened at all.
   */
  | { league: number; feed?: true; teams?: number[] }
  /** NBA stats or games changed, which moves the scores of every league. */
  | { stats: true };

const send = (db: Db | Tx, signal: Signal) =>
  db.execute(sql`select pg_notify(${LIVE_CHANNEL}, ${JSON.stringify(signal)})`);

/**
 * Tells the pages open on a league to load it again.
 *
 * `teams` keeps it to those teams' owners, for a change the rest of the
 * league must not notice: an offer between two teams, a waiver claim, a
 * draft queue. `feed` says only the feed's posts, comments or reactions
 * changed, so nothing else needs loading.
 */
export async function leagueChanged(
  db: Db | Tx,
  leagueId: number,
  to: { feed?: true; teams?: readonly number[] } = {},
): Promise<void> {
  await send(db, {
    league: leagueId,
    ...(to.feed ? { feed: true as const } : {}),
    // Sorted, so the same teams in another order fold into one signal.
    ...(to.teams ? { teams: [...new Set(to.teams)].sort((a, b) => a - b) } : {}),
  });
}

/** Tells every open league page that scores may have moved. */
export async function statsChanged(db: Db | Tx): Promise<void> {
  await send(db, { stats: true });
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

/** What a NOTIFY payload says, or null for one this code did not send. */
export function parseSignal(payload: string): Signal | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { stats, league, feed, teams } = value as Record<string, unknown>;
  if (stats === true) return { stats: true };
  if (!isId(league)) return null;
  if (teams !== undefined && !(Array.isArray(teams) && teams.every(isId))) return null;
  return {
    league,
    ...(feed === true ? { feed: true as const } : {}),
    ...(teams ? { teams: teams as number[] } : {}),
  };
}
