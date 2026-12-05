// The rules of leagues and their teams: who may see and change what. The HTTP
// routes in ../routes/leagues.ts only translate requests into these calls.
import { randomBytes } from "node:crypto";
import { DEFAULT_NBA_RULES, type ScoringRules } from "@tmmaculate/scoring";
import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { fantasyTeams, leagues, users } from "../db/schema.ts";

export const DEFAULT_MAX_TEAMS = 10;

export type LeagueErrorCode = "not_found" | "forbidden" | "conflict";

/** A request the rules do not allow. The message is safe to show to the user. */
export class LeagueError extends Error {
  override readonly name = "LeagueError";

  constructor(
    readonly code: LeagueErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Viewer {
  id: string;
}

export interface LeagueTeam {
  id: number;
  name: string;
  owner: { id: string; name: string };
}

export interface LeagueDetail {
  id: number;
  name: string;
  sport: "nba";
  maxTeams: number;
  scoringRules: ScoringRules;
  commissionerId: string;
  inviteCode: string;
  createdAt: string;
  teams: LeagueTeam[];
}

export interface LeagueSummary {
  id: number;
  name: string;
  sport: "nba";
  maxTeams: number;
  teamCount: number;
  commissionerId: string;
  myTeam: { id: number; name: string };
}

export interface InvitePreview {
  leagueId: number;
  name: string;
  sport: "nba";
  maxTeams: number;
  teamCount: number;
  commissionerName: string;
  /** Whether the person asking already has a team in the league. */
  isMember: boolean;
}

export interface NewLeague {
  name: string;
  /** The creator's own team. */
  teamName: string;
  maxTeams?: number | undefined;
  scoringRules?: ScoringRules | undefined;
}

export interface LeagueChanges {
  name?: string | undefined;
  maxTeams?: number | undefined;
  scoringRules?: ScoringRules | undefined;
}

const newInviteCode = () => randomBytes(9).toString("base64url");

// A league that does not exist and one the viewer is not in look the same
// from outside, so ids cannot be probed for.
const noSuchLeague = () => new LeagueError("not_found", "No such league.");

export type LeagueService = ReturnType<typeof createLeagueService>;

export function createLeagueService(db: Db) {
  async function teamsOf(tx: Db | Tx, leagueId: number): Promise<LeagueTeam[]> {
    const rows = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
      })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .where(eq(fantasyTeams.leagueId, leagueId))
      .orderBy(asc(fantasyTeams.id));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      owner: { id: row.ownerId, name: row.ownerName },
    }));
  }

  async function detail(tx: Db | Tx, leagueId: number): Promise<LeagueDetail> {
    const [league] = await tx.select().from(leagues).where(eq(leagues.id, leagueId));
    if (!league) throw noSuchLeague();
    return {
      id: league.id,
      name: league.name,
      sport: league.sport,
      maxTeams: league.maxTeams,
      scoringRules: league.scoringRules,
      commissionerId: league.commissionerId,
      inviteCode: league.inviteCode,
      createdAt: league.createdAt.toISOString(),
      teams: await teamsOf(tx, leagueId),
    };
  }

  /**
   * The league, locked until the transaction ends so that two changes to its
   * teams cannot interleave, and only if the viewer has a team in it.
   */
  async function lockAsMember(tx: Tx, leagueId: number, viewer: Viewer) {
    const [league] = await tx.select().from(leagues).where(eq(leagues.id, leagueId)).for("update");
    if (!league) throw noSuchLeague();
    const teams = await tx.select().from(fantasyTeams).where(eq(fantasyTeams.leagueId, leagueId));
    if (!teams.some((team) => team.ownerId === viewer.id)) throw noSuchLeague();
    return { league, teams, isCommissioner: league.commissionerId === viewer.id };
  }

  async function lockAsCommissioner(tx: Tx, leagueId: number, viewer: Viewer) {
    const locked = await lockAsMember(tx, leagueId, viewer);
    if (!locked.isCommissioner) {
      throw new LeagueError("forbidden", "Only the commissioner can do that.");
    }
    return locked;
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
    async create(viewer: Viewer, input: NewLeague): Promise<LeagueDetail> {
      return db.transaction(async (tx) => {
        const [league] = await tx
          .insert(leagues)
          .values({
            name: input.name,
            sport: "nba",
            maxTeams: input.maxTeams ?? DEFAULT_MAX_TEAMS,
            scoringRules: input.scoringRules ?? DEFAULT_NBA_RULES,
            commissionerId: viewer.id,
            inviteCode: newInviteCode(),
          })
          .returning({ id: leagues.id });
        if (!league) throw new Error("Insert returned no league");
        await tx
          .insert(fantasyTeams)
          .values({ leagueId: league.id, ownerId: viewer.id, name: input.teamName });
        return detail(tx, league.id);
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
        teamCount: row.teamCount,
        commissionerId: row.commissionerId,
        myTeam: { id: row.teamId, name: row.teamName },
      }));
    },

    /** One league, for someone who has a team in it. */
    async get(viewer: Viewer, leagueId: number): Promise<LeagueDetail> {
      const [membership] = await db
        .select({ id: fantasyTeams.id })
        .from(fantasyTeams)
        .where(and(eq(fantasyTeams.leagueId, leagueId), eq(fantasyTeams.ownerId, viewer.id)));
      if (!membership) throw noSuchLeague();
      return detail(db, leagueId);
    },

    /** Commissioner only. */
    async update(viewer: Viewer, leagueId: number, changes: LeagueChanges): Promise<LeagueDetail> {
      return db.transaction(async (tx) => {
        const { teams } = await lockAsCommissioner(tx, leagueId, viewer);
        if (changes.maxTeams !== undefined && changes.maxTeams < teams.length) {
          throw new LeagueError(
            "conflict",
            `The league already has ${teams.length} teams. Remove some before making it smaller.`,
          );
        }
        const set = {
          ...(changes.name !== undefined ? { name: changes.name } : {}),
          ...(changes.maxTeams !== undefined ? { maxTeams: changes.maxTeams } : {}),
          ...(changes.scoringRules !== undefined ? { scoringRules: changes.scoringRules } : {}),
        };
        if (Object.keys(set).length > 0) {
          await tx
            .update(leagues)
            .set({ ...set, updatedAt: new Date() })
            .where(eq(leagues.id, leagueId));
        }
        return detail(tx, leagueId);
      });
    },

    /** Commissioner only. Replaces the invite code, which turns every old invite link off. */
    async resetInviteCode(viewer: Viewer, leagueId: number): Promise<LeagueDetail> {
      return db.transaction(async (tx) => {
        await lockAsCommissioner(tx, leagueId, viewer);
        await tx
          .update(leagues)
          .set({ inviteCode: newInviteCode(), updatedAt: new Date() })
          .where(eq(leagues.id, leagueId));
        return detail(tx, leagueId);
      });
    },

    /** Commissioner only. Deletes the league and every team in it. */
    async remove(viewer: Viewer, leagueId: number): Promise<void> {
      await db.transaction(async (tx) => {
        await lockAsCommissioner(tx, leagueId, viewer);
        await tx.delete(leagues).where(eq(leagues.id, leagueId));
      });
    },

    /** What an invite link leads to. Works signed out, so the join page can show it first. */
    async previewInvite(viewer: Viewer | null, inviteCode: string): Promise<InvitePreview> {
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
    async join(viewer: Viewer, inviteCode: string, teamName: string): Promise<LeagueDetail> {
      return db.transaction(async (tx) => {
        const [league] = await tx
          .select()
          .from(leagues)
          .where(eq(leagues.inviteCode, inviteCode))
          .for("update");
        if (!league) throw new LeagueError("not_found", "This invite link is no longer valid.");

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
        requireFreeName(teams, teamName);

        await tx
          .insert(fantasyTeams)
          .values({ leagueId: league.id, ownerId: viewer.id, name: teamName });
        return detail(tx, league.id);
      });
    },

    /** A team's owner, or the commissioner, renames it. */
    async renameTeam(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      name: string,
    ): Promise<LeagueDetail> {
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
        return detail(tx, leagueId);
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
        await tx.delete(fantasyTeams).where(eq(fantasyTeams.id, teamId));
      });
    },
  };
}
