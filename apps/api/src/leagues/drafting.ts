// The draft's clock. A team has until a deadline to pick; when it passes, or
// when the team has auto-pick on, the pick is made for it.
//
// Like the close of a week, nothing runs at the deadline. The next request
// that touches the league makes every pick that is due, each stamped with the
// moment it should have happened, so the result is the same as if a timer
// had fired.
import { and, asc, eq, inArray, max, notInArray, sql } from "drizzle-orm";
import type { Position } from "../contract.ts";
import type { Tx } from "../db/client.ts";
import {
  draftPickOwners,
  draftPicks,
  draftQueue,
  drafts,
  draftTeams,
  fantasyTeams,
  type leagues,
  rosterPlayers,
} from "../db/schema.ts";
import { onTheClock, SLOW_PICK_SECONDS } from "../notices/notices.ts";
import {
  automaticPick,
  pickOfTurn,
  picksToCome,
  rankProspects,
  roundOfPick,
  turnOfPick,
} from "./draftpicks.ts";
import { pickMade } from "./feeditems.ts";
import { allPlayers } from "./players.ts";
import { setWaiverOrder } from "./waiverwire.ts";

type LeagueRow = typeof leagues.$inferSelect;
export type DraftRow = typeof drafts.$inferSelect;

export async function draftOf(tx: Pick<Tx, "select">, leagueId: number) {
  const [draft] = await tx.select().from(drafts).where(eq(drafts.leagueId, leagueId));
  return draft;
}

/** Whether a draft keeps the league's rosters to itself: any that is not finished. */
export const isDrafting = (draft: Pick<DraftRow, "status"> | undefined) =>
  draft !== undefined && draft.status !== "done";

/**
 * Whether teams can still say whom they keep: until the league's draft
 * starts. A league that has drafted chooses again in its next season.
 */
export const keepersOpen = (draft: Pick<DraftRow, "status"> | undefined) =>
  draft === undefined || draft.status === "setup";

/** Whether the league's draft has a pick whose time has run out. */
export async function hasPicksDue(
  tx: Pick<Tx, "select">,
  leagueId: number,
  now: Date,
): Promise<boolean> {
  const draft = await draftOf(tx, leagueId);
  return draft?.status === "active" && draft.deadline !== null && draft.deadline <= now;
}

/**
 * The teams in the order they pick in the first round, with how many players
 * each has and how many of those it has marked to keep.
 */
export async function turnsOf(tx: Pick<Tx, "select">, leagueId: number) {
  return tx
    .select({
      teamId: draftTeams.teamId,
      autopick: draftTeams.autopick,
      // Written out with table names: with no join, drizzle leaves them off
      // a column, and both tables call theirs "team_id".
      held: sql<number>`(select count(*)::int from roster_players r where r.team_id = draft_teams.team_id)`,
      marked: sql<number>`(select count(*)::int from roster_players r where r.team_id = draft_teams.team_id and r.keeper)`,
    })
    .from(draftTeams)
    .where(eq(draftTeams.leagueId, leagueId))
    .orderBy(asc(draftTeams.position), asc(draftTeams.teamId));
}

type Turn = Awaited<ReturnType<typeof turnsOf>>[number];

/**
 * How many players a team will have when the draft starts: the ones it has
 * marked, or its best ones when it has marked none, and never more than the
 * league lets a team keep.
 */
export const keptBy = (turn: Pick<Turn, "held" | "marked">, keepers: number) =>
  Math.min(keepers, turn.marked > 0 ? turn.marked : turn.held);

/** The number of the latest pick made. 0 before the first. */
export async function lastPickOf(tx: Pick<Tx, "select">, leagueId: number): Promise<number> {
  const [made] = await tx
    .select({ pick: max(draftPicks.pick) })
    .from(draftPicks)
    .where(eq(draftPicks.leagueId, leagueId));
  return made?.pick ?? 0;
}

/**
 * The draft's picks that were traded: the number of each, and the place in
 * the order of the team that owns it now.
 */
async function tradedPicks(
  tx: Pick<Tx, "select">,
  league: LeagueRow,
  draft: DraftRow,
  turns: readonly Turn[],
): Promise<Map<number, number>> {
  const rows = await tx
    .select({
      round: draftPickOwners.round,
      originalTeamId: draftPickOwners.originalTeamId,
      ownerTeamId: draftPickOwners.ownerTeamId,
    })
    .from(draftPickOwners)
    .where(and(eq(draftPickOwners.leagueId, league.id), eq(draftPickOwners.season, league.season)));
  const placeOf = new Map(turns.map((turn, index) => [turn.teamId, index]));
  const owners = new Map<number, number>();
  for (const row of rows) {
    const original = placeOf.get(row.originalTeamId);
    const owner = placeOf.get(row.ownerTeamId);
    if (original === undefined || owner === undefined || row.round > draft.rounds) continue;
    owners.set(pickOfTurn(row.round, original, turns.length, draft.order), owner);
  }
  return owners;
}

/**
 * The draft's teams and the picks it still has to make, soonest first. A
 * team stops picking when its roster is full.
 *
 * `teamOf` is the team that makes a pick, and `originalOf` the team whose
 * place in the order it is. They differ for a pick that was traded.
 */
export async function picksLeft(tx: Pick<Tx, "select">, league: LeagueRow, draft: DraftRow) {
  const turns = await turnsOf(tx, league.id);
  const after = await lastPickOf(tx, league.id);
  const owners = await tradedPicks(tx, league, draft, turns);
  const at = (place: number, pick: number) => {
    const turn = turns[place];
    if (!turn) throw new Error(`Draft of league ${league.id} has no team for pick ${pick}`);
    return turn;
  };
  const originalOf = (pick: number) => at(turnOfPick(pick, turns.length, draft.order), pick);
  const teamOf = (pick: number) =>
    at(owners.get(pick) ?? turnOfPick(pick, turns.length, draft.order), pick);
  if (draft.status === "done") return { turns, after, toCome: [], teamOf, originalOf };
  const room = turns.map(
    (turn) =>
      league.rosterSize - (draft.status === "setup" ? keptBy(turn, league.keepers) : turn.held),
  );
  return {
    turns,
    after,
    toCome: picksToCome(after, draft.rounds, draft.order, room, owners),
    teamOf,
    originalOf,
  };
}

/**
 * Cuts every team down to the players it keeps, as the draft starts: the
 * ones it marked, or its best by projection when it marked none, up to the
 * league's limit. Everyone else is free to be drafted.
 */
export async function releaseAllButKeepers(tx: Tx, league: LeagueRow): Promise<void> {
  const roster = await tx
    .select({
      teamId: rosterPlayers.teamId,
      playerId: rosterPlayers.playerId,
      keeper: rosterPlayers.keeper,
    })
    .from(rosterPlayers)
    .where(eq(rosterPlayers.leagueId, league.id));
  if (roster.length === 0) return;
  if (league.keepers === 0) {
    await tx.delete(rosterPlayers).where(eq(rosterPlayers.leagueId, league.id));
    return;
  }

  const everyone = await allPlayers(tx, league.id, league.scoringRules, { projected: true });
  const place = new Map(rankProspects(everyone).map((player, index) => [player.id, index]));
  const best = (a: { playerId: number }, b: { playerId: number }) =>
    (place.get(a.playerId) ?? 0) - (place.get(b.playerId) ?? 0);
  const kept: number[] = [];
  for (const teamId of new Set(roster.map((row) => row.teamId))) {
    const mine = roster.filter((row) => row.teamId === teamId);
    const marked = mine.filter((row) => row.keeper);
    const from = marked.length > 0 ? marked : mine;
    kept.push(
      ...[...from]
        .sort(best)
        .slice(0, league.keepers)
        .map((row) => row.playerId),
    );
  }
  await tx
    .delete(rosterPlayers)
    .where(and(eq(rosterPlayers.leagueId, league.id), notInArray(rosterPlayers.playerId, kept)));
  await tx
    .update(rosterPlayers)
    .set({ keeper: true })
    .where(and(eq(rosterPlayers.leagueId, league.id), inArray(rosterPlayers.playerId, kept)));
}

export interface NewPick {
  pick: number;
  /** The round it is in, which is where the league's feed tells of it. */
  round: number;
  teamId: number;
  playerId: number;
  auto: boolean;
  actorId: string | null;
  byCommissioner: boolean;
  at: Date;
}

/** Records a pick: the player joins the team and leaves every wish list. */
export async function writePick(tx: Tx, leagueId: number, pick: NewPick): Promise<void> {
  const { at, round, ...row } = pick;
  await tx.insert(draftPicks).values({ leagueId, ...row, pickedAt: at });
  await pickMade(tx, leagueId, round, at);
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
  const rosters = new Map<number, Position[][]>();
  for (const player of everyone) {
    if (!player.fantasyTeam) continue;
    const roster = rosters.get(player.fantasyTeam.id) ?? [];
    roster.push(player.positions);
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
      rosters.set(teamId, [...roster, choice.positions]);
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
 *
 * In a slow draft the owner of the team this leaves on the clock is sent
 * word, unless they are `by`, the person whose request this is: they are
 * here.
 */
export async function makeDuePicks(
  tx: Tx,
  league: LeagueRow,
  now: Date,
  from?: Date,
  by?: string,
): Promise<void> {
  const draft = await draftOf(tx, league.id);
  if (draft?.status !== "active" || draft.deadline === null) return;
  const { turns, toCome, teamOf } = await picksLeft(tx, league, draft);

  let left = toCome.length;
  let deadline = draft.deadline;
  let latest = from ?? null;
  let board: Awaited<ReturnType<typeof loadBoard>> | null = null;
  for (const pick of toCome) {
    const turn = teamOf(pick);
    let at: Date;
    if (turn.autopick) at = latest ?? (now < deadline ? now : deadline);
    else if (deadline <= now) at = deadline;
    else break;

    board ??= await loadBoard(tx, league);
    const choice = board.take(turn.teamId);
    if (!choice) {
      // Every player there is has been drafted: nothing more can be picked.
      left = 0;
      latest = at;
      break;
    }
    await writePick(tx, league.id, {
      pick,
      round: roundOfPick(pick, turns.length),
      teamId: turn.teamId,
      playerId: choice.id,
      auto: true,
      actorId: null,
      byCommissioner: false,
      at,
    });
    latest = at;
    deadline = new Date(at.getTime() + draft.pickSeconds * 1000);
    left -= 1;
  }

  if (left === 0) {
    await tx
      .update(drafts)
      .set({ status: "done", deadline: null, finishedAt: latest ?? now })
      .where(eq(drafts.leagueId, league.id));
    // Waivers start over in the reverse of the order the teams drafted in.
    await setWaiverOrder(
      tx,
      [...turns].reverse().map((turn) => turn.teamId),
    );
    return;
  }
  if (deadline.getTime() !== draft.deadline.getTime()) {
    await tx.update(drafts).set({ deadline }).where(eq(drafts.leagueId, league.id));
  }

  // Word goes out when a pick's clock starts: the caller has just made the
  // pick before it or started the draft (`from`), or picks were made here.
  // A request that only came across a clock already running tells nobody.
  const clockStarted = from !== undefined || left < toCome.length;
  const up = toCome[toCome.length - left];
  if (!clockStarted || up === undefined || draft.pickSeconds < SLOW_PICK_SECONDS) return;
  const [owner] = await tx
    .select({ id: fantasyTeams.ownerId })
    .from(fantasyTeams)
    .where(eq(fantasyTeams.id, teamOf(up).teamId));
  if (!owner || owner.id === by) return;
  await onTheClock(tx, { leagueId: league.id, userId: owner.id, pick: up, deadline, at: now });
}
