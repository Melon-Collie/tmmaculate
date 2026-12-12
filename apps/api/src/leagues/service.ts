// The rules of leagues and their teams: who may see and change what. The HTTP
// routes in ../routes/leagues.ts only translate requests into these calls.
import { randomBytes } from "node:crypto";
import { DEFAULT_NBA_RULES } from "@tmmaculate/scoring";
import { and, asc, count, eq, isNull, max, ne, sql } from "drizzle-orm";
import type {
  Handover,
  Invite,
  League,
  LeagueChanges,
  LeagueSummary,
  LeagueTeam,
  LineupSlots,
  NewLeague,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  draftQueue,
  drafts,
  draftTeams,
  fantasyTeams,
  leaguePlayerPositions,
  leagues,
  lineupLocks,
  rosterPlayers,
  users,
} from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";
import {
  LeagueError,
  lockAsCommissioner,
  lockAsMember,
  noSuchLeague,
  requireMember,
  type Viewer,
} from "./access.ts";
import { closeDueWeeks, settle } from "./closing.ts";
import { draftOf, isDrafting } from "./drafting.ts";
import { hasSchedule } from "./matchups.ts";
import { DEFAULT_LINEUP_SLOTS, lineupSize, SLOT_NAMES, SLOT_ORDER } from "./positions.ts";
import { hasWeeksLeft, seasonAt, seasonsOf } from "./seasons.ts";
import {
  carryPicksOver,
  DEFAULT_REVIEW_HOURS,
  voidOpenTrades,
  voidTradesOfPicksFrom,
} from "./trading.ts";
import {
  clearWaivers,
  DEFAULT_FAAB_BUDGET,
  DEFAULT_WAIVER_DAYS,
  DEFAULT_WAIVER_HOUR,
} from "./waiverwire.ts";
import { failPendingClaims } from "./waiving.ts";
import { currentWeek } from "./weeks.ts";

export { LeagueError, type LeagueErrorCode, type Viewer } from "./access.ts";

export const DEFAULT_MAX_TEAMS = 10;
export const DEFAULT_ROSTER_SIZE = 13;

const newInviteCode = () => randomBytes(9).toString("base64url");

export type LeagueService = ReturnType<typeof createLeagueService>;

/** A lineup has to fit in the roster it is picked from. */
function requireLineupFits(slots: LineupSlots, rosterSize: number) {
  const size = lineupSize(slots);
  if (size < 1) throw new LeagueError("conflict", "A lineup needs at least one slot.");
  if (size > rosterSize) {
    throw new LeagueError(
      "conflict",
      `A lineup of ${size} does not fit a roster of ${rosterSize}. Make the lineup smaller or the roster larger.`,
    );
  }
}

/** A team cannot keep more players than it can hold. */
function requireKeepersFit(keepers: number, rosterSize: number) {
  if (keepers > rosterSize) {
    throw new LeagueError(
      "conflict",
      `A team cannot keep ${keepers} players on a roster of ${rosterSize}.`,
    );
  }
}

const noSuchHandover = () =>
  new LeagueError("not_found", "This link is no longer valid. Ask the commissioner for a new one.");

export function createLeagueService(db: Db, now: () => Date = () => new Date()) {
  async function teamsOf(
    tx: Db | Tx,
    leagueId: number,
    forCommissioner: boolean,
  ): Promise<LeagueTeam[]> {
    const rows = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
        handoverCode: fantasyTeams.handoverCode,
        playerCount: sql<number>`(select count(*)::int from ${rosterPlayers} where ${rosterPlayers.teamId} = ${fantasyTeams.id})`,
      })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .where(eq(fantasyTeams.leagueId, leagueId))
      .orderBy(asc(fantasyTeams.id));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      owner: { id: row.ownerId, name: row.ownerName },
      playerCount: row.playerCount,
      handoverCode: forCommissioner ? row.handoverCode : null,
    }));
  }

  async function detail(tx: Db | Tx, leagueId: number, viewer: Viewer): Promise<League> {
    const [league] = await tx.select().from(leagues).where(eq(leagues.id, leagueId));
    if (!league) throw noSuchLeague();
    return {
      id: league.id,
      name: league.name,
      sport: league.sport,
      season: league.season,
      endedAt: league.endedAt?.toISOString() ?? null,
      seasons: await seasonsOf(tx, leagueId, viewer.id),
      keepers: league.keepers,
      tiebreaker: league.tiebreaker,
      tradeReview: league.tradeReview,
      tradeReviewHours: league.tradeReviewHours,
      tradeDeadline: league.tradeDeadline,
      waivers: league.waivers,
      freeAgents: league.freeAgents,
      waiverDays: league.waiverDays,
      waiverHour: league.waiverHour,
      faabBudget: league.faabBudget,
      maxTeams: league.maxTeams,
      rosterSize: league.rosterSize,
      lineupSlots: league.lineupSlots,
      scoringRules: league.scoringRules,
      commissionerId: league.commissionerId,
      inviteCode: league.inviteCode,
      createdAt: league.createdAt.toISOString(),
      hasSchedule: await hasSchedule(tx, leagueId),
      draftStatus: (await draftOf(tx, leagueId))?.status ?? null,
      teams: await teamsOf(tx, leagueId, league.commissionerId === viewer.id),
    };
  }

  function requireFreeName(
    teams: { id: number; name: string }[],
    name: string,
    exceptTeamId?: number,
  ) {
    const taken = teams.some(
      (team) => team.id !== exceptTeamId && team.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new LeagueError("conflict", `Another team in this league is called "${name}".`);
    }
  }

  return {
    /** Creates a league with the viewer as its commissioner and first team. */
    async create(viewer: Viewer, input: NewLeague): Promise<League> {
      const rosterSize = input.rosterSize ?? DEFAULT_ROSTER_SIZE;
      const lineupSlots = input.lineupSlots ?? DEFAULT_LINEUP_SLOTS;
      requireLineupFits(lineupSlots, rosterSize);
      requireKeepersFit(input.keepers ?? 0, rosterSize);
      return db.transaction(async (tx) => {
        const [league] = await tx
          .insert(leagues)
          .values({
            name: input.name,
            sport: "nba",
            maxTeams: input.maxTeams ?? DEFAULT_MAX_TEAMS,
            rosterSize,
            keepers: input.keepers ?? 0,
            tiebreaker: input.tiebreaker ?? "points",
            tradeReview: input.tradeReview ?? "none",
            tradeReviewHours: input.tradeReviewHours ?? DEFAULT_REVIEW_HOURS,
            tradeDeadline: input.tradeDeadline ?? null,
            waivers: input.waivers ?? "rolling",
            freeAgents: input.freeAgents ?? "open",
            waiverDays: input.waiverDays ?? DEFAULT_WAIVER_DAYS,
            waiverHour: input.waiverHour ?? DEFAULT_WAIVER_HOUR,
            faabBudget: input.faabBudget ?? DEFAULT_FAAB_BUDGET,
            lineupSlots,
            scoringRules: input.scoringRules ?? DEFAULT_NBA_RULES,
            commissionerId: viewer.id,
            inviteCode: newInviteCode(),
            season: seasonAt(now()),
            createdAt: now(),
          })
          .returning({ id: leagues.id });
        if (!league) throw new Error("Insert returned no league");
        await tx.insert(fantasyTeams).values({
          leagueId: league.id,
          ownerId: viewer.id,
          name: input.teamName,
          waiverPriority: 1,
        });
        return detail(tx, league.id, viewer);
      });
    },

    /** The leagues the viewer has a team in, newest first. */
    async listFor(viewer: Viewer): Promise<LeagueSummary[]> {
      const rows = await db
        .select({
          id: leagues.id,
          name: leagues.name,
          sport: leagues.sport,
          maxTeams: leagues.maxTeams,
          season: leagues.season,
          endedAt: leagues.endedAt,
          commissionerId: leagues.commissionerId,
          teamId: fantasyTeams.id,
          teamName: fantasyTeams.name,
          teamCount: sql<number>`(select count(*)::int from ${fantasyTeams} t where t.league_id = ${leagues.id})`,
        })
        .from(fantasyTeams)
        .innerJoin(leagues, eq(leagues.id, fantasyTeams.leagueId))
        .where(eq(fantasyTeams.ownerId, viewer.id))
        .orderBy(sql`${leagues.id} desc`);
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        sport: row.sport,
        maxTeams: row.maxTeams,
        season: row.season,
        ended: row.endedAt !== null,
        teamCount: row.teamCount,
        commissionerId: row.commissionerId,
        myTeam: { id: row.teamId, name: row.teamName },
      }));
    },

    /** One league, for someone who has a team in it. */
    async get(viewer: Viewer, leagueId: number): Promise<League> {
      const { league } = await requireMember(db, leagueId, viewer);
      // Draft picks that are due change the teams' player counts.
      await settle(db, league, now());
      return detail(db, leagueId, viewer);
    },

    /** Commissioner only. */
    async update(viewer: Viewer, leagueId: number, changes: LeagueChanges): Promise<League> {
      return db.transaction(async (tx) => {
        const { league, teams } = await lockAsCommissioner(tx, leagueId, viewer);
        if (changes.maxTeams !== undefined && changes.maxTeams < teams.length) {
          throw new LeagueError(
            "conflict",
            `The league already has ${teams.length} teams. Remove some before making it smaller.`,
          );
        }
        if (changes.rosterSize !== undefined) {
          const [fullest] = await tx
            .select({ name: fantasyTeams.name, players: count() })
            .from(rosterPlayers)
            .innerJoin(fantasyTeams, eq(fantasyTeams.id, rosterPlayers.teamId))
            .where(eq(rosterPlayers.leagueId, leagueId))
            .groupBy(fantasyTeams.id)
            .orderBy(sql`count(*) desc`)
            .limit(1);
          if (fullest && fullest.players > changes.rosterSize) {
            throw new LeagueError(
              "conflict",
              `${fullest.name} has ${fullest.players} players. Drop some before making rosters smaller.`,
            );
          }
        }
        if (changes.rosterSize !== undefined) {
          const draft = await draftOf(tx, leagueId);
          if (draft && isDrafting(draft) && draft.rounds > changes.rosterSize) {
            throw new LeagueError(
              "conflict",
              `The draft has ${draft.rounds} rounds, which a roster of ${changes.rosterSize} cannot hold.`,
            );
          }
        }
        if (changes.keepers !== undefined || changes.rosterSize !== undefined) {
          requireKeepersFit(
            changes.keepers ?? league.keepers,
            changes.rosterSize ?? league.rosterSize,
          );
        }
        if (changes.lineupSlots !== undefined || changes.rosterSize !== undefined) {
          requireLineupFits(
            changes.lineupSlots ?? league.lineupSlots,
            changes.rosterSize ?? league.rosterSize,
          );
        }
        const waiversChange =
          changes.waivers !== undefined ||
          changes.freeAgents !== undefined ||
          changes.waiverDays !== undefined ||
          changes.waiverHour !== undefined ||
          changes.faabBudget !== undefined;
        if (
          changes.lineupSlots !== undefined ||
          changes.scoringRules !== undefined ||
          waiversChange
        ) {
          // Weeks that are due close under the old lineup and the old rules,
          // and claims that are due are settled the way they were made.
          await closeDueWeeks(tx, league, now());
        }
        if (changes.waivers === "none" && league.waivers !== "none") {
          await failPendingClaims(tx, leagueId, "The league turned waivers off.", now());
          await clearWaivers(tx, leagueId);
        }
        if (changes.lineupSlots !== undefined) {
          // A slot holding a locked game this week cannot be taken away.
          const taken = await tx
            .select({ team: fantasyTeams.name, slot: lineupLocks.slot, locked: count() })
            .from(lineupLocks)
            .innerJoin(fantasyTeams, eq(fantasyTeams.id, lineupLocks.teamId))
            .where(
              and(eq(lineupLocks.leagueId, leagueId), eq(lineupLocks.week, currentWeek(now()))),
            )
            .groupBy(fantasyTeams.id, lineupLocks.slot);
          for (const slot of SLOT_ORDER) {
            const most = taken
              .filter((row) => row.slot === slot)
              .sort((a, b) => b.locked - a.locked)[0];
            if (most && most.locked > changes.lineupSlots[slot]) {
              throw new LeagueError(
                "conflict",
                `${most.team} has already locked ${most.locked} ${SLOT_NAMES[slot]} ${most.locked === 1 ? "slot" : "slots"} this week. Change it after the week closes.`,
              );
            }
          }
        }
        const set = {
          ...(changes.name !== undefined ? { name: changes.name } : {}),
          ...(changes.maxTeams !== undefined ? { maxTeams: changes.maxTeams } : {}),
          ...(changes.rosterSize !== undefined ? { rosterSize: changes.rosterSize } : {}),
          ...(changes.keepers !== undefined ? { keepers: changes.keepers } : {}),
          ...(changes.tiebreaker !== undefined ? { tiebreaker: changes.tiebreaker } : {}),
          // A trade already agreed on keeps the review it was accepted under.
          ...(changes.tradeReview !== undefined ? { tradeReview: changes.tradeReview } : {}),
          ...(changes.tradeReviewHours !== undefined
            ? { tradeReviewHours: changes.tradeReviewHours }
            : {}),
          // A player already on waivers stays there for as long as he was put there for.
          ...(changes.waivers !== undefined ? { waivers: changes.waivers } : {}),
          ...(changes.freeAgents !== undefined ? { freeAgents: changes.freeAgents } : {}),
          ...(changes.waiverDays !== undefined ? { waiverDays: changes.waiverDays } : {}),
          // Claims that wait are settled at the new hour; a player on waivers
          // comes off at the run he was put there until.
          ...(changes.waiverHour !== undefined ? { waiverHour: changes.waiverHour } : {}),
          // Null takes the deadline away. A trade agreed on before it still goes through.
          ...(changes.tradeDeadline !== undefined ? { tradeDeadline: changes.tradeDeadline } : {}),
          ...(changes.faabBudget !== undefined ? { faabBudget: changes.faabBudget } : {}),
          ...(changes.lineupSlots !== undefined ? { lineupSlots: changes.lineupSlots } : {}),
          ...(changes.scoringRules !== undefined ? { scoringRules: changes.scoringRules } : {}),
        };
        if (Object.keys(set).length > 0) {
          await tx
            .update(leagues)
            .set({ ...set, updatedAt: new Date() })
            .where(eq(leagues.id, leagueId));
        }
        return detail(tx, leagueId, viewer);
      });
    },

    /** Commissioner only. Replaces the invite code, which turns every old invite link off. */
    async resetInviteCode(viewer: Viewer, leagueId: number): Promise<League> {
      return db.transaction(async (tx) => {
        await lockAsCommissioner(tx, leagueId, viewer);
        await tx
          .update(leagues)
          .set({ inviteCode: newInviteCode(), updatedAt: new Date() })
          .where(eq(leagues.id, leagueId));
        return detail(tx, leagueId, viewer);
      });
    },

    /**
     * Commissioner only. Makes someone else who has a team in the league its
     * commissioner. The one who was keeps their team and is a member like any.
     */
    async setCommissioner(viewer: Viewer, leagueId: number, userId: string): Promise<League> {
      return db.transaction(async (tx) => {
        const { teams } = await lockAsCommissioner(tx, leagueId, viewer);
        if (!teams.some((team) => team.ownerId === userId)) {
          throw new LeagueError(
            "conflict",
            "The new commissioner has to have a team in the league.",
          );
        }
        await tx
          .update(leagues)
          .set({ commissionerId: userId, updatedAt: new Date() })
          .where(eq(leagues.id, leagueId));
        return detail(tx, leagueId, viewer);
      });
    },

    /**
     * Commissioner only. Puts out a link that hands a team to whoever opens
     * it, or with `on` false takes it back. A new link replaces the old one.
     */
    async offerTeam(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      on: boolean,
    ): Promise<League> {
      return db.transaction(async (tx) => {
        const { league, teams } = await lockAsCommissioner(tx, leagueId, viewer);
        const team = teams.find((candidate) => candidate.id === teamId);
        if (!team) throw new LeagueError("not_found", "No such team in this league.");
        if (on && team.ownerId === league.commissionerId) {
          throw new LeagueError(
            "conflict",
            "The commissioner's team stays with the commissioner. Make someone else commissioner first.",
          );
        }
        await tx
          .update(fantasyTeams)
          .set({ handoverCode: on ? newInviteCode() : null, updatedAt: new Date() })
          .where(eq(fantasyTeams.id, teamId));
        return detail(tx, leagueId, viewer);
      });
    },

    /** What a handover link leads to. Works signed out, so its page can show the team first. */
    async previewHandover(viewer: Viewer | null, code: string): Promise<Handover> {
      const [found] = await db
        .select({
          leagueId: leagues.id,
          leagueName: leagues.name,
          teamId: fantasyTeams.id,
          teamName: fantasyTeams.name,
          ownerName: users.name,
        })
        .from(fantasyTeams)
        .innerJoin(leagues, eq(leagues.id, fantasyTeams.leagueId))
        .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
        .where(and(eq(fantasyTeams.handoverCode, code), isNull(leagues.endedAt)));
      if (!found) throw noSuchHandover();
      const [mine] = viewer
        ? await db
            .select({ id: fantasyTeams.id })
            .from(fantasyTeams)
            .where(
              and(eq(fantasyTeams.leagueId, found.leagueId), eq(fantasyTeams.ownerId, viewer.id)),
            )
        : [];
      return {
        leagueId: found.leagueId,
        leagueName: found.leagueName,
        team: { id: found.teamId, name: found.teamName },
        ownerName: found.ownerName,
        isMember: mine !== undefined,
      };
    },

    /**
     * The viewer takes the team a handover link is for: its players, its
     * record, its picks and its place in everything. Whoever had it is out
     * of the league. The link works once.
     */
    async acceptHandover(viewer: Viewer, code: string): Promise<League> {
      return db.transaction(async (tx) => {
        const [offered] = await tx
          .select({ leagueId: fantasyTeams.leagueId })
          .from(fantasyTeams)
          .where(eq(fantasyTeams.handoverCode, code));
        if (!offered) throw noSuchHandover();
        // Not locked through access.ts (the viewer has no team yet), so the
        // pages open on the league are told here.
        const [league] = await tx
          .select()
          .from(leagues)
          .where(eq(leagues.id, offered.leagueId))
          .for("update");
        if (!league || league.endedAt) throw noSuchHandover();
        await leagueChanged(tx, league.id);
        const teams = await tx
          .select()
          .from(fantasyTeams)
          .where(eq(fantasyTeams.leagueId, league.id));
        // Looked up again under the lock: the link may have been taken back.
        const team = teams.find((candidate) => candidate.handoverCode === code);
        if (!team) throw noSuchHandover();
        if (teams.some((other) => other.ownerId === viewer.id)) {
          throw new LeagueError("conflict", "You already have a team in this league.");
        }
        if (team.ownerId === league.commissionerId) {
          throw new LeagueError("conflict", "This team is the commissioner's and stays with them.");
        }
        // What was due is settled as the team's old owner left it.
        await closeDueWeeks(tx, league, now());
        await tx
          .update(fantasyTeams)
          .set({ ownerId: viewer.id, handoverCode: null, updatedAt: new Date() })
          .where(eq(fantasyTeams.id, team.id));
        return detail(tx, league.id, viewer);
      });
    },

    /**
     * Commissioner only. Deletes the league and every team in it: this season
     * of it, and no other. Deleting the season in play opens the one before
     * it again, which undoes having started this one.
     */
    async remove(viewer: Viewer, leagueId: number): Promise<void> {
      await db.transaction(async (tx) => {
        const { league } = await lockAsCommissioner(tx, leagueId, viewer, { evenIfEnded: true });
        if (league.previousLeagueId !== null && league.endedAt === null) {
          await tx
            .update(leagues)
            .set({ endedAt: null, updatedAt: new Date() })
            .where(eq(leagues.id, league.previousLeagueId));
        }
        await tx.delete(leagues).where(eq(leagues.id, leagueId));
      });
    },

    /**
     * Commissioner only. Starts the league's next season: a new league with
     * the same settings, teams and owners, and this one becomes history.
     *
     * With keepers, every team takes its whole roster along, to be cut down
     * to the players it keeps when the new season's draft starts. Invite
     * links go on working: they lead to the new season.
     */
    async startNextSeason(viewer: Viewer, leagueId: number): Promise<League> {
      return db.transaction(async (tx) => {
        const { league, teams } = await lockAsCommissioner(tx, leagueId, viewer);
        const at = now();
        await closeDueWeeks(tx, league, at);
        if (isDrafting(await draftOf(tx, leagueId))) {
          throw new LeagueError(
            "conflict",
            "The league's draft is not over. Finish or remove it before starting the next season.",
          );
        }
        if (await hasWeeksLeft(tx, leagueId)) {
          throw new LeagueError(
            "conflict",
            "This season's schedule still has weeks to play. The next season can start once its last week has closed.",
          );
        }

        await voidOpenTrades(tx, leagueId, "The season ended before it went through.", at);
        await failPendingClaims(tx, leagueId, "The season ended before it was settled.", at);

        // The invite code moves on with the league, so links people already
        // have lead to the season that can be joined.
        await tx
          .update(leagues)
          .set({ endedAt: at, inviteCode: newInviteCode(), updatedAt: new Date() })
          .where(eq(leagues.id, leagueId));
        const [next] = await tx
          .insert(leagues)
          .values({
            name: league.name,
            sport: league.sport,
            maxTeams: league.maxTeams,
            rosterSize: league.rosterSize,
            keepers: league.keepers,
            tiebreaker: league.tiebreaker,
            tradeReview: league.tradeReview,
            tradeReviewHours: league.tradeReviewHours,
            waivers: league.waivers,
            freeAgents: league.freeAgents,
            waiverDays: league.waiverDays,
            waiverHour: league.waiverHour,
            faabBudget: league.faabBudget,
            lineupSlots: league.lineupSlots,
            scoringRules: league.scoringRules,
            commissionerId: league.commissionerId,
            inviteCode: league.inviteCode,
            season: league.season + 1,
            previousLeagueId: league.id,
            createdAt: at,
          })
          .returning({ id: leagues.id });
        if (!next) throw new Error("Insert returned no league");

        const carried = await tx
          .insert(fantasyTeams)
          .values(
            [...teams]
              .sort((a, b) => a.id - b.id)
              .map((team) => ({
                leagueId: next.id,
                ownerId: team.ownerId,
                name: team.name,
                previousTeamId: team.id,
                // The waiver order carries over; every budget starts full again.
                waiverPriority: team.waiverPriority,
              })),
          )
          .returning({ id: fantasyTeams.id, previousTeamId: fantasyTeams.previousTeamId });
        const newTeamOf = new Map(carried.map((team) => [team.previousTeamId, team.id]));
        // Picks of the new season's draft that were traded ahead of time.
        await carryPicksOver(tx, league, next.id, newTeamOf);
        // The positions the commissioner corrected stay corrected.
        const corrected = await tx
          .select({ playerId: leaguePlayerPositions.playerId, label: leaguePlayerPositions.label })
          .from(leaguePlayerPositions)
          .where(eq(leaguePlayerPositions.leagueId, leagueId));
        if (corrected.length > 0) {
          await tx
            .insert(leaguePlayerPositions)
            .values(corrected.map((row) => ({ ...row, leagueId: next.id })));
        }
        if (league.keepers > 0) {
          const held = await tx
            .select({ teamId: rosterPlayers.teamId, playerId: rosterPlayers.playerId })
            .from(rosterPlayers)
            .where(eq(rosterPlayers.leagueId, leagueId));
          const rows = held.flatMap((row) => {
            const teamId = newTeamOf.get(row.teamId);
            return teamId === undefined
              ? []
              : [{ leagueId: next.id, teamId, playerId: row.playerId, acquiredAt: at }];
          });
          if (rows.length > 0) await tx.insert(rosterPlayers).values(rows);
        }
        return detail(tx, next.id, viewer);
      });
    },

    /** What an invite link leads to. Works signed out, so the join page can show it first. */
    async previewInvite(viewer: Viewer | null, inviteCode: string): Promise<Invite> {
      const [league] = await db
        .select({
          id: leagues.id,
          name: leagues.name,
          sport: leagues.sport,
          maxTeams: leagues.maxTeams,
          commissionerName: users.name,
        })
        .from(leagues)
        .innerJoin(users, eq(users.id, leagues.commissionerId))
        .where(eq(leagues.inviteCode, inviteCode));
      if (!league) throw new LeagueError("not_found", "This invite link is no longer valid.");

      const [teams] = await db
        .select({ count: count() })
        .from(fantasyTeams)
        .where(eq(fantasyTeams.leagueId, league.id));
      const [mine] = viewer
        ? await db
            .select({ id: fantasyTeams.id })
            .from(fantasyTeams)
            .where(and(eq(fantasyTeams.leagueId, league.id), eq(fantasyTeams.ownerId, viewer.id)))
        : [];
      return {
        leagueId: league.id,
        name: league.name,
        sport: league.sport,
        maxTeams: league.maxTeams,
        teamCount: teams?.count ?? 0,
        commissionerName: league.commissionerName,
        isMember: mine !== undefined,
      };
    },

    /** Adds a team for the viewer to the league the invite code belongs to. */
    async join(viewer: Viewer, inviteCode: string, teamName: string): Promise<League> {
      return db.transaction(async (tx) => {
        const [league] = await tx
          .select()
          .from(leagues)
          .where(eq(leagues.inviteCode, inviteCode))
          .for("update");
        if (!league || league.endedAt) {
          throw new LeagueError("not_found", "This invite link is no longer valid.");
        }
        // Not locked through access.ts (the viewer has no team yet), so the
        // pages open on the league are told here.
        await leagueChanged(tx, league.id);

        const teams = await tx
          .select()
          .from(fantasyTeams)
          .where(eq(fantasyTeams.leagueId, league.id));
        if (teams.some((team) => team.ownerId === viewer.id)) {
          throw new LeagueError("conflict", "You already have a team in this league.");
        }
        if (teams.length >= league.maxTeams) {
          throw new LeagueError("conflict", "This league is full.");
        }
        if (await hasSchedule(tx, league.id)) {
          throw new LeagueError(
            "conflict",
            "This league's schedule is made, so no more teams can join.",
          );
        }
        // Picks that are due are made first, so a draft that has run out of
        // time is seen as it really stands.
        await closeDueWeeks(tx, league, now());
        const draft = await draftOf(tx, league.id);
        if (draft?.status === "active" || draft?.status === "paused") {
          throw new LeagueError(
            "conflict",
            "This league's draft is under way, so no teams can join until it ends.",
          );
        }
        requireFreeName(teams, teamName);

        const [team] = await tx
          .insert(fantasyTeams)
          .values({
            leagueId: league.id,
            ownerId: viewer.id,
            name: teamName,
            // A new team goes to the back of the waiver order.
            waiverPriority: Math.max(0, ...teams.map((other) => other.waiverPriority)) + 1,
          })
          .returning({ id: fantasyTeams.id });
        if (!team) throw new Error("Insert returned no team");
        if (draft?.status === "setup") {
          // A team that joins before the draft starts picks last, until the
          // commissioner draws or sets the order again.
          const [last] = await tx
            .select({ position: max(draftTeams.position) })
            .from(draftTeams)
            .where(eq(draftTeams.leagueId, league.id));
          await tx
            .insert(draftTeams)
            .values({ leagueId: league.id, teamId: team.id, position: (last?.position ?? 0) + 1 });
        }
        return detail(tx, league.id, viewer);
      });
    },

    /** A team's owner, or the commissioner, renames it. */
    async renameTeam(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      name: string,
    ): Promise<League> {
      return db.transaction(async (tx) => {
        const { teams, isCommissioner } = await lockAsMember(tx, leagueId, viewer);
        const team = teams.find((candidate) => candidate.id === teamId);
        if (!team) throw new LeagueError("not_found", "No such team in this league.");
        if (team.ownerId !== viewer.id && !isCommissioner) {
          throw new LeagueError(
            "forbidden",
            "Only its owner or the commissioner can rename a team.",
          );
        }
        requireFreeName(teams, name, teamId);
        await tx
          .update(fantasyTeams)
          .set({ name, updatedAt: new Date() })
          .where(and(eq(fantasyTeams.id, teamId), ne(fantasyTeams.name, name)));
        return detail(tx, leagueId, viewer);
      });
    },

    /**
     * Removes a team: its owner leaving, or the commissioner removing someone.
     * The commissioner's own team stays for as long as the league exists.
     */
    async removeTeam(viewer: Viewer, leagueId: number, teamId: number): Promise<void> {
      await db.transaction(async (tx) => {
        const { league, teams, isCommissioner } = await lockAsMember(tx, leagueId, viewer);
        const team = teams.find((candidate) => candidate.id === teamId);
        if (!team) throw new LeagueError("not_found", "No such team in this league.");
        if (team.ownerId !== viewer.id && !isCommissioner) {
          throw new LeagueError(
            "forbidden",
            "Only the commissioner can remove someone else's team.",
          );
        }
        if (team.ownerId === league.commissionerId) {
          throw new LeagueError(
            "conflict",
            "The commissioner cannot leave the league. Delete the league instead.",
          );
        }
        if (await hasSchedule(tx, leagueId)) {
          throw new LeagueError(
            "conflict",
            "The league's schedule is made, so teams cannot leave. The commissioner can discard the schedule until its first week closes.",
          );
        }
        await closeDueWeeks(tx, league, now());
        const draft = await draftOf(tx, leagueId);
        if (draft?.status === "active" || draft?.status === "paused") {
          throw new LeagueError(
            "conflict",
            "The league's draft is under way, so teams cannot leave until it ends.",
          );
        }
        if (draft?.status === "done") {
          // Without this team's picks the record of the draft would have
          // holes in it, so it goes too. The other rosters stay.
          await tx.delete(draftQueue).where(eq(draftQueue.leagueId, leagueId));
          await tx.delete(drafts).where(eq(drafts.leagueId, leagueId));
        }
        await voidTradesOfPicksFrom(tx, teamId, now());
        await tx.delete(fantasyTeams).where(eq(fantasyTeams.id, teamId));
      });
    },
  };
}
