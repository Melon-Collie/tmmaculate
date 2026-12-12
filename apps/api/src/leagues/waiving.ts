// Settling waiver claims. The service in waivers.ts decides who may claim
// what; closing.ts calls in here for the claims whose run has come.
//
// Like the close of a week, nothing happens at the hour of a run. The next
// request that touches the league settles every claim that was due, each
// stamped with its run, so the result is the same as if a timer had fired.
import { and, asc, eq, inArray, lt } from "drizzle-orm";
import type { WaiverType } from "../contract.ts";
import type { Tx } from "../db/client.ts";
import {
  fantasyTeams,
  type leagues,
  players,
  rosterMoves,
  rosterPlayers,
  waiverClaims,
} from "../db/schema.ts";
import { claimsSettled } from "../notices/notices.ts";
import { moveItem } from "./feeditems.ts";
import { isPromised, voidBrokenTrades } from "./trading.ts";
import { putOnWaivers, runAtOrBefore, takeOffWaivers, waiverClock } from "./waiverwire.ts";

type LeagueRow = typeof leagues.$inferSelect;
export type ClaimRow = typeof waiverClaims.$inferSelect;

const pendingIn = (leagueId: number) =>
  and(eq(waiverClaims.leagueId, leagueId), eq(waiverClaims.status, "pending"));

/**
 * The league's pending claims whose run has come by `moment`, each with the
 * run that settles it. A claim waits for the first run after it was made,
 * and for the player to come off waivers.
 */
async function claimsDue(tx: Pick<Tx, "select">, league: LeagueRow, moment: Date) {
  if (league.waivers === "none") return [];
  // No claim is settled before the first run after it was made, which lets
  // most requests stop here without looking at who is on waivers.
  const made = await tx
    .select()
    .from(waiverClaims)
    .where(
      and(
        pendingIn(league.id),
        lt(waiverClaims.createdAt, runAtOrBefore(moment, league.waiverHour)),
      ),
    );
  if (made.length === 0) return [];
  const clock = await waiverClock(tx, league);
  return made
    .map((claim) => ({ claim, runsAt: clock.settlesAt(claim.playerId, claim.createdAt) }))
    .filter(({ runsAt }) => runsAt <= moment);
}

/** Whether the league has a claim whose run has come. */
export async function hasClaimsDue(
  tx: Pick<Tx, "select">,
  league: LeagueRow,
  now: Date,
): Promise<boolean> {
  return (await claimsDue(tx, league, now)).length > 0;
}

/** The earliest run by `until` that has claims to settle, if there is one. */
export async function nextClaimRun(
  tx: Pick<Tx, "select">,
  league: LeagueRow,
  until: Date,
): Promise<Date | null> {
  const due = await claimsDue(tx, league, until);
  return due.reduce<Date | null>(
    (first, { runsAt }) => (first === null || runsAt < first ? runsAt : first),
    null,
  );
}

/**
 * Which claim is settled next. By priority, the team at the front of the
 * order gets the claim it wants most. By bids, the highest bid goes first;
 * equal bids go by the order, and a team's own equal bids by its preference.
 */
export function nextClaim<T extends Pick<ClaimRow, "id" | "teamId" | "bid" | "rank">>(
  claims: readonly T[],
  order: readonly number[],
  type: WaiverType,
): T | undefined {
  const place = (claim: T) => {
    const at = order.indexOf(claim.teamId);
    return at === -1 ? order.length : at;
  };
  return [...claims].sort(
    (a, b) =>
      (type === "faab" ? b.bid - a.bid : 0) ||
      place(a) - place(b) ||
      a.rank - b.rank ||
      a.id - b.id,
  )[0];
}

/** Ends every pending claim of the league without anyone getting a player. */
export async function failPendingClaims(
  tx: Tx,
  leagueId: number,
  reason: string,
  at: Date,
): Promise<void> {
  await tx
    .update(waiverClaims)
    .set({ status: "lost", reason, processedAt: at })
    .where(pendingIn(leagueId));
}

/**
 * Settles every claim whose run has come by `at`, as of `at`. The caller
 * must hold the league's row lock and call this with the moment of a run.
 */
export async function settleClaims(tx: Tx, league: LeagueRow, at: Date): Promise<void> {
  const left = (await claimsDue(tx, league, at)).map(({ claim }) => claim);
  if (left.length === 0) return;

  const teams = await tx
    .select({
      id: fantasyTeams.id,
      name: fantasyTeams.name,
      ownerId: fantasyTeams.ownerId,
      priority: fantasyTeams.waiverPriority,
      spent: fantasyTeams.faabSpent,
    })
    .from(fantasyTeams)
    .where(eq(fantasyTeams.leagueId, league.id))
    .orderBy(asc(fantasyTeams.waiverPriority), asc(fantasyTeams.id));
  const roster = await tx
    .select({ teamId: rosterPlayers.teamId, playerId: rosterPlayers.playerId })
    .from(rosterPlayers)
    .where(eq(rosterPlayers.leagueId, league.id));
  const named = await tx
    .select({ id: players.id, name: players.fullName })
    .from(players)
    .where(
      inArray(players.id, [
        ...new Set(left.flatMap((claim) => [claim.playerId, claim.dropPlayerId ?? claim.playerId])),
      ]),
    );
  const nameOf = (playerId: number) =>
    named.find((player) => player.id === playerId)?.name ?? "A player";
  const teamName = (teamId: number) => teams.find((team) => team.id === teamId)?.name ?? "A team";

  const bids = league.waivers === "faab";
  const holder = new Map(roster.map((row) => [row.playerId, row.teamId]));
  const sizeOf = (teamId: number) => [...holder.values()].filter((id) => id === teamId).length;
  const spent = new Map(teams.map((team) => [team.id, team.spent]));
  let order = teams.map((team) => team.id);
  let last = Math.max(0, ...teams.map((team) => team.priority));
  /** Who won whom at this run, and for how much. */
  const won = new Map<number, ClaimRow>();
  /** The players let go at this run. They are on waivers from now. */
  const released = new Set<number>();
  /** What each team is told of the run: whom it got and whom it did not. */
  const news = new Map<number, { won: string[]; lost: string[] }>();
  const newsFor = (teamId: number) => {
    const told = news.get(teamId) ?? { won: [], lost: [] };
    news.set(teamId, told);
    return told;
  };

  /** Why a claim loses, in words for its team, or null when it wins. */
  async function whyLost(claim: ClaimRow): Promise<string | null> {
    const has = holder.get(claim.playerId);
    if (has === claim.teamId) return `${nameOf(claim.playerId)} was already on the team.`;
    if (has !== undefined) {
      const winner = won.get(claim.playerId);
      if (!winner) return `${teamName(has)} had him by then.`;
      if (bids && winner.bid > claim.bid) return `${teamName(has)} bid $${winner.bid}.`;
      return bids
        ? `${teamName(has)} bid the same and was ahead in the waiver order.`
        : `${teamName(has)} was ahead in the waiver order.`;
    }
    if (bids) {
      const budget = Math.max(0, league.faabBudget - (spent.get(claim.teamId) ?? 0));
      if (claim.bid > budget) {
        return `The bid of $${claim.bid} was more than the $${budget} the team had left.`;
      }
    }
    if (claim.dropPlayerId !== null) {
      if (holder.get(claim.dropPlayerId) !== claim.teamId) {
        return `${nameOf(claim.dropPlayerId)}, the player to drop for him, was no longer on the team.`;
      }
      if (await isPromised(tx, league.id, claim.dropPlayerId)) {
        return `${nameOf(claim.dropPlayerId)}, the player to drop for him, was in a trade that had been agreed.`;
      }
    } else if (sizeOf(claim.teamId) >= league.rosterSize) {
      return "The roster was full and the claim named nobody to drop.";
    }
    return null;
  }

  while (left.length > 0) {
    const claim = nextClaim(left, order, league.waivers);
    if (!claim) break;
    left.splice(left.indexOf(claim), 1);
    // A player let go at this very run is on waivers now: a claim for him waits.
    if (released.has(claim.playerId)) continue;

    const reason = await whyLost(claim);
    if (reason) {
      await tx
        .update(waiverClaims)
        .set({ status: "lost", reason, processedAt: at })
        .where(eq(waiverClaims.id, claim.id));
      newsFor(claim.teamId).lost.push(nameOf(claim.playerId));
      continue;
    }

    const move = {
      leagueId: league.id,
      teamId: claim.teamId,
      teamName: teamName(claim.teamId),
      actorId: claim.createdBy,
      byCommissioner: false,
      createdAt: at,
      feedItemId: await moveItem(tx, league.id, at),
    };
    if (claim.dropPlayerId !== null) {
      await tx
        .delete(rosterPlayers)
        .where(
          and(
            eq(rosterPlayers.leagueId, league.id),
            eq(rosterPlayers.playerId, claim.dropPlayerId),
          ),
        );
      await tx.insert(rosterMoves).values({ ...move, playerId: claim.dropPlayerId, kind: "drop" });
      await putOnWaivers(tx, league, [claim.dropPlayerId], at);
      holder.delete(claim.dropPlayerId);
      released.add(claim.dropPlayerId);
    }
    // He is the team's from the run on: games before it do not count for it.
    await tx.insert(rosterPlayers).values({
      leagueId: league.id,
      teamId: claim.teamId,
      playerId: claim.playerId,
      acquiredAt: at,
    });
    await takeOffWaivers(tx, league.id, [claim.playerId]);
    await tx
      .insert(rosterMoves)
      .values({ ...move, playerId: claim.playerId, kind: "claim", bid: bids ? claim.bid : null });
    holder.set(claim.playerId, claim.teamId);
    won.set(claim.playerId, claim);

    // Whoever wins goes to the back of the order.
    last += 1;
    order = [...order.filter((id) => id !== claim.teamId), claim.teamId];
    if (bids) spent.set(claim.teamId, (spent.get(claim.teamId) ?? 0) + claim.bid);
    await tx
      .update(fantasyTeams)
      .set({ waiverPriority: last, faabSpent: spent.get(claim.teamId) ?? 0 })
      .where(eq(fantasyTeams.id, claim.teamId));
    await tx
      .update(waiverClaims)
      .set({ status: "won", processedAt: at })
      .where(eq(waiverClaims.id, claim.id));
    newsFor(claim.teamId).won.push(nameOf(claim.playerId));
  }

  for (const [teamId, { won: got, lost }] of news) {
    const owner = teams.find((team) => team.id === teamId)?.ownerId;
    if (!owner) continue;
    await claimsSettled(tx, {
      leagueId: league.id,
      userId: owner,
      teamId,
      run: at,
      won: got,
      // A player the team wanted twice over and got is not also one it missed.
      lost: [...new Set(lost)].filter((name) => !got.includes(name)),
    });
  }

  // A trade with a player in it who was dropped here cannot go through.
  if (released.size > 0) await voidBrokenTrades(tx, league, at);
}
