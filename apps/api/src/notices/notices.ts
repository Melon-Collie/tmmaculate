// Writing down what to tell someone who may not be looking: that it is
// their pick, that their team got an offer or what became of one, that
// their claims were settled, that someone answered what they wrote.
// Whatever makes the thing happen calls one of these in the same
// transaction, so a notice exists exactly when the thing did. Sending them
// is in delivery.ts.
//
// This imports nothing but the schema, so anything can call it.
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { type NoticeData, notices, type TradeNews } from "../db/schema.ts";

/** The NOTIFY channel that says a notice is waiting. It carries nothing else. */
export const NOTICE_CHANNEL = "tmmaculate_notices";

/**
 * The shortest time for a pick at which a team is told it is on the clock.
 * Below it a draft is played with everyone in the room, and an email would
 * arrive after the pick it is about.
 */
export const SLOW_PICK_SECONDS = 10 * 60;

const HOUR = 60 * 60 * 1000;

type Kind = (typeof notices.$inferInsert)["kind"];

/** Writes a notice, unless the same thing has been told before. */
async function tell(
  tx: Db | Tx,
  notice: {
    kind: Kind;
    leagueId: number;
    userId: string;
    key: string;
    data?: NoticeData;
    at: Date;
    expiresAt: Date;
  },
): Promise<void> {
  const { at, ...row } = notice;
  const written = await tx
    .insert(notices)
    .values({ ...row, createdAt: at, nextTryAt: at })
    .onConflictDoNothing({ target: notices.key })
    .returning({ id: notices.id });
  // Heard when the transaction commits, and not at all if it does not.
  if (written.length > 0) await tx.execute(sql`select pg_notify(${NOTICE_CHANNEL}, '')`);
}

/**
 * A team is up in a draft, with until `deadline` to pick. Each pick is told
 * of once, so a draft that is paused and started again does not repeat it.
 */
export async function onTheClock(
  tx: Tx,
  to: { leagueId: number; userId: string; pick: number; deadline: Date; at: Date },
): Promise<void> {
  await tell(tx, {
    kind: "on_the_clock",
    leagueId: to.leagueId,
    userId: to.userId,
    key: `clock:${to.leagueId}:${to.pick}`,
    data: { seconds: Math.round((to.deadline.getTime() - to.at.getTime()) / 1000) },
    at: to.at,
    expiresAt: to.deadline,
  });
}

/** A team has been offered a trade. */
export async function tradeOffered(
  tx: Tx,
  to: { leagueId: number; userId: string; tradeId: number; at: Date },
): Promise<void> {
  await tell(tx, {
    kind: "trade_offer",
    leagueId: to.leagueId,
    userId: to.userId,
    key: `trade:${to.tradeId}`,
    at: to.at,
    expiresAt: new Date(to.at.getTime() + 72 * HOUR),
  });
}

/**
 * A waiver run settled a team's claims: the players it got and the ones it
 * did not, by name. `run` is the moment of the run, which may be long past
 * when a league nobody opened is caught up; such news is not sent.
 */
export async function claimsSettled(
  tx: Tx,
  to: {
    leagueId: number;
    userId: string;
    teamId: number;
    run: Date;
    won: string[];
    lost: string[];
  },
): Promise<void> {
  await tell(tx, {
    kind: "claims_settled",
    leagueId: to.leagueId,
    userId: to.userId,
    key: `claims:${to.teamId}:${to.run.toISOString()}`,
    data: { won: to.won, lost: to.lost },
    at: to.run,
    expiresAt: new Date(to.run.getTime() + 24 * HOUR),
  });
}

/**
 * What became of a trade, for one of the people in it: the other team
 * agreed or said no, or the trade went through or was stopped. Each turn is
 * told once to each of them.
 */
export async function tradeNews(
  tx: Tx,
  to: { leagueId: number; userId: string; tradeId: number; what: TradeNews; at: Date },
): Promise<void> {
  await tell(tx, {
    kind: "trade_news",
    leagueId: to.leagueId,
    userId: to.userId,
    key: `trade:${to.tradeId}:${to.what}:${to.userId}`,
    data: { what: to.what },
    at: to.at,
    expiresAt: new Date(to.at.getTime() + 72 * HOUR),
  });
}

/**
 * Someone wrote a comment under a post of this person's, or with `reply`
 * one that answers a comment of theirs.
 */
export async function commented(
  tx: Db | Tx,
  to: { leagueId: number; userId: string; commentId: number; reply?: boolean; at: Date },
): Promise<void> {
  await tell(tx, {
    kind: "comment",
    leagueId: to.leagueId,
    userId: to.userId,
    key: to.reply ? `comment:${to.commentId}:reply` : `comment:${to.commentId}`,
    ...(to.reply ? { data: { about: "reply" as const } } : {}),
    at: to.at,
    expiresAt: new Date(to.at.getTime() + 24 * HOUR),
  });
}

/**
 * A post or a comment names this person. Told once for each thing written,
 * so changing it afterwards does not say so again.
 */
export async function mentioned(
  tx: Db | Tx,
  to: { leagueId: number; userId: string; in: "post" | "comment"; id: number; at: Date },
): Promise<void> {
  await tell(tx, {
    kind: "comment",
    leagueId: to.leagueId,
    userId: to.userId,
    key: `mention:${to.in}:${to.id}:${to.userId}`,
    data: { about: "mention" },
    at: to.at,
    expiresAt: new Date(to.at.getTime() + 24 * HOUR),
  });
}
