// The draft's clock. A team has until a deadline to pick; when it passes, or
// when the team has auto-pick on, the pick is made for it.
//
// Like the close of a week, nothing runs at the deadline. The next request
// that touches the league makes every pick that is due, each stamped with the
// moment it should have happened, so the result is the same as if a timer
// had fired.
import { and, asc, count, eq } from "drizzle-orm";
import type { Position } from "../contract.ts";
import type { Tx } from "../db/client.ts";
import {
  draftPicks,
  draftQueue,
  drafts,
  draftTeams,
  type leagues,
  rosterPlayers,
} from "../db/schema.ts";
import { automaticPick, rankProspects, turnOfPick } from "./draftpicks.ts";
import { allPlayers } from "./players.ts";

type LeagueRow = typeof leagues.$inferSelect;
export type DraftRow = typeof drafts.$inferSelect;

export async function draftOf(tx: Pick<Tx, "select">, leagueId: number) {
  const [draft] = await tx.select().from(drafts).where(eq(drafts.leagueId, leagueId));
  return draft;
}

/** Whether a draft keeps the league's rosters to itself: any that is not finished. */
export const isDrafting = (draft: Pick<DraftRow, "status"> | undefined) =>
  draft !== undefined && draft.status !== "done";

/** Whether the league's draft has a pick whose time has run out. */
export async function hasPicksDue(
  tx: Pick<Tx, "select">,
  leagueId: number,
  now: Date,
): Promise<boolean> {
  const draft = await draftOf(tx, leagueId);
  return draft?.status === "active" && draft.deadline !== null && draft.deadline <= now;
}

/** The teams in the order they pick in the first round. */
export async function turnsOf(tx: Pick<Tx, "select">, leagueId: number) {
  return tx
    .select({ teamId: draftTeams.teamId, autopick: draftTeams.autopick })
    .from(draftTeams)
    .where(eq(draftTeams.leagueId, leagueId))
    .orderBy(asc(draftTeams.position), asc(draftTeams.teamId));
}

export async function picksMade(tx: Pick<Tx, "select">, leagueId: number): Promise<number> {
  const [made] = await tx
    .select({ picks: count() })
    .from(draftPicks)
    .where(eq(draftPicks.leagueId, leagueId));
  return made?.picks ?? 0;
}

export interface NewPick {
  pick: number;
  teamId: number;
  playerId: number;
  auto: boolean;
  actorId: string | null;
  byCommissioner: boolean;
  at: Date;
}

/** Records a pick: the player joins the team and leaves every wish list. */
export async function writePick(tx: Tx, leagueId: number, pick: NewPick): Promise<void> {
  const { at, ...row } = pick;
  await tx.insert(draftPicks).values({ leagueId, ...row, pickedAt: at });
  await tx
    .insert(rosterPlayers)
    .values({ leagueId, teamId: pick.teamId, playerId: pick.playerId, acquiredAt: at });
  await tx
    .delete(draftQueue)
    .where(and(eq(draftQueue.leagueId, leagueId), eq(draftQueue.playerId, pick.playerId)));
}

/** What automatic picks choose from: who is free, each team's players and wish list. */
async function loadBoard(tx: Tx, league: LeagueRow) {
  const everyone = await allPlayers(tx, league.id, league.scoringRules, { projected: true });
  let free = rankProspects(everyone.filter((player) => player.fantasyTeam === null));
  const rosters = new Map<number, (Position | null)[]>();
  for (const player of everyone) {
    if (!player.fantasyTeam) continue;
    const roster = rosters.get(player.fantasyTeam.id) ?? [];
    roster.push(player.position);
    rosters.set(player.fantasyTeam.id, roster);
  }
  const queued = await tx
    .select({ teamId: draftQueue.teamId, playerId: draftQueue.playerId })
    .from(draftQueue)
    .where(eq(draftQueue.leagueId, league.id))
    .orderBy(asc(draftQueue.rank));

  return {
    /** Chooses for a team and takes that player off the board. */
    take(teamId: number) {
      const roster = rosters.get(teamId) ?? [];
      const queue = queued.filter((row) => row.teamId === teamId).map((row) => row.playerId);
      const choice = automaticPick(free, queue, league.lineupSlots, roster);
      if (!choice) return null;
      free = free.filter((player) => player.id !== choice.id);
      rosters.set(teamId, [...roster, choice.position]);
      return choice;
    },
  };
}

/**
 * Makes every pick that is due and ends the draft after its last one. The
 * caller must hold the league's row lock.
 *
 * A team with auto-pick on picks the moment it is up: at `from` when the
 * caller has just made the pick before it, and otherwise now.
 */
export async function makeDuePicks(
  tx: Tx,
  league: LeagueRow,
  now: Date,
  from?: Date,
): Promise<void> {
  const draft = await draftOf(tx, league.id);
  if (draft?.status !== "active" || draft.deadline === null) return;
  const turns = await turnsOf(tx, league.id);
  const total = draft.rounds * turns.length;

  let pick = (await picksMade(tx, league.id)) + 1;
  let deadline = draft.deadline;
  let latest = from ?? null;
  let board: Awaited<ReturnType<typeof loadBoard>> | null = null;
  while (pick <= total) {
    const turn = turns[turnOfPick(pick, turns.length, draft.order)];
    if (!turn) throw new Error(`Draft of league ${league.id} has no team for pick ${pick}`);
    let at: Date;
    if (turn.autopick) at = latest ?? (now < deadline ? now : deadline);
    else if (deadline <= now) at = deadline;
    else break;

    board ??= await loadBoard(tx, league);
    const choice = board.take(turn.teamId);
    if (!choice) {
      // Every player there is has been drafted: nothing more can be picked.
      pick = total + 1;
      latest = at;
      break;
    }
    await writePick(tx, league.id, {
      pick,
      teamId: turn.teamId,
      playerId: choice.id,
      auto: true,
      actorId: null,
      byCommissioner: false,
      at,
    });
    latest = at;
    deadline = new Date(at.getTime() + draft.pickSeconds * 1000);
    pick += 1;
  }

  if (pick > total) {
    await tx
      .update(drafts)
      .set({ status: "done", deadline: null, finishedAt: latest ?? now })
      .where(eq(drafts.leagueId, league.id));
  } else if (deadline.getTime() !== draft.deadline.getTime()) {
    await tx.update(drafts).set({ deadline }).where(eq(drafts.leagueId, league.id));
  }
}
