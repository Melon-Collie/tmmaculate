import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type {
  LeaguePlayer,
  LeaguePlayerList,
  PlayerDetail,
  Position,
  RosterMove,
  TeamRoster,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  leaguePlayerPositions,
  leagues,
  players,
  rosterMoves,
  rosterPlayers,
  users,
} from "../db/schema.ts";
import {
  LeagueError,
  lockAsCommissioner,
  lockTeamForChange,
  noSuchTeam,
  requireMember,
  type Viewer,
} from "./access.ts";
import { closeDueWeeks, settle } from "./closing.ts";
import { draftOf, isDrafting, keepersOpen } from "./drafting.ts";
import { rankProspects } from "./draftpicks.ts";
import { moveItem } from "./feeditems.ts";
import { allPlayers, playerDetail } from "./players.ts";
import { isPromised, voidBrokenTrades } from "./trading.ts";
import { putOnWaivers, takeOffWaivers, waiverClock } from "./waiverwire.ts";
import { easternDay } from "./weeks.ts";

export { toPositions } from "./positions.ts";

/** Lower case and without accents, so "jokic" finds "Jokić". */
const searchable = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export interface PlayerQuery {
  /** Part of a name. */
  search?: string | undefined;
  position?: Position | undefined;
  /** "available": on no team in this league. "rostered": on one. */
  availability?: "all" | "available" | "rostered" | undefined;
  /** "draft": the order an automatic draft pick goes by. */
  sort?: "points" | "average" | "draft" | "name" | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export type RosterService = ReturnType<typeof createRosterService>;

export function createRosterService(db: Db, now: () => Date = () => new Date()) {
  const byName = (a: LeaguePlayer, b: LeaguePlayer) => a.name.localeCompare(b.name);
  const byPoints = (a: LeaguePlayer, b: LeaguePlayer) =>
    b.fantasyPoints - a.fantasyPoints || byName(a, b);
  const byAverage = (a: LeaguePlayer, b: LeaguePlayer) =>
    (b.fantasyPointsPerGame ?? Number.NEGATIVE_INFINITY) -
      (a.fantasyPointsPerGame ?? Number.NEGATIVE_INFINITY) || byName(a, b);

  async function rosterOf(tx: Db | Tx, leagueId: number, teamId: number): Promise<TeamRoster> {
    const [team] = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
        rosterSize: leagues.rosterSize,
        keepers: leagues.keepers,
        endedAt: leagues.endedAt,
        rules: leagues.scoringRules,
      })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .innerJoin(leagues, eq(leagues.id, fantasyTeams.leagueId))
      .where(and(eq(fantasyTeams.id, teamId), eq(fantasyTeams.leagueId, leagueId)));
    if (!team) throw noSuchTeam();
    const everyone = await allPlayers(tx, leagueId, team.rules);
    return {
      id: team.id,
      leagueId,
      name: team.name,
      owner: { id: team.ownerId, name: team.ownerName },
      rosterSize: team.rosterSize,
      keepers: team.keepers,
      keepersOpen:
        team.keepers > 0 && team.endedAt === null && keepersOpen(await draftOf(tx, leagueId)),
      players: everyone.filter((player) => player.fantasyTeam?.id === teamId).sort(byPoints),
    };
  }

  /**
   * Locks the league for a change to this team's roster. Weeks that are due
   * are closed first, so the players a team had when a week closed are the
   * ones its empty lineup slots are filled from. A league that is drafting
   * has its rosters closed to anything else.
   */
  async function lockTeam(tx: Tx, leagueId: number, teamId: number, viewer: Viewer) {
    const locked = await lockTeamForChange(tx, leagueId, teamId, viewer);
    await closeDueWeeks(tx, locked.league, now());
    if (isDrafting(await draftOf(tx, leagueId))) {
      throw new LeagueError("conflict", "The league's rosters are closed until its draft is over.");
    }
    return locked;
  }

  return {
    /** The NBA's players as the league sees them: who has whom, and their fantasy points. */
    async players(
      viewer: Viewer,
      leagueId: number,
      query: PlayerQuery = {},
    ): Promise<LeaguePlayerList> {
      const { league } = await requireMember(db, leagueId, viewer);
      // A draft pick or a waiver claim that is due changes who is free.
      const at = now();
      await settle(db, league, at);
      const { availability = "all", sort = "points", limit = 50, offset = 0 } = query;
      const search = query.search ? searchable(query.search.trim()) : "";

      // The draft order ranks a player against everyone, not against the
      // ones that match, so the same player always has the same place.
      const everyone = await allPlayers(db, leagueId, league.scoringRules, {
        projected: sort === "draft",
      });
      const matching = (sort === "draft" ? rankProspects(everyone) : everyone).filter(
        (player) =>
          (search === "" || searchable(player.name).includes(search)) &&
          (query.position === undefined || player.positions.includes(query.position)) &&
          (availability === "all" ||
            (availability === "available") === (player.fantasyTeam === null)),
      );
      if (sort !== "draft") {
        matching.sort(sort === "name" ? byName : sort === "average" ? byAverage : byPoints);
      }
      const clock = await waiverClock(db, league);
      // While a draft has the rosters to itself nobody is claimed at all.
      const claimable = !isDrafting(await draftOf(db, leagueId));
      return {
        players: matching.slice(offset, offset + limit).map((player) => ({
          ...player,
          claimRunsAt:
            player.fantasyTeam || !claimable
              ? null
              : (clock.claimRunsAt(player.id, at)?.toISOString() ?? null),
        })),
        total: matching.length,
      };
    },

    /**
     * One player: who has him, his seasons, the games of one of them (the
     * latest when none is asked for) and what his NBA team plays next.
     */
    async player(
      viewer: Viewer,
      leagueId: number,
      playerId: number,
      query: { season?: number | undefined } = {},
    ): Promise<PlayerDetail> {
      const { league } = await requireMember(db, leagueId, viewer);
      // A draft pick or a waiver claim that is due changes who has him.
      const at = now();
      await settle(db, league, at);
      const detail = await playerDetail(db, leagueId, league.scoringRules, playerId, {
        season: query.season,
        today: easternDay(at),
      });
      if (!detail) throw new LeagueError("not_found", "No such player.");
      if (detail.player.fantasyTeam || isDrafting(await draftOf(db, leagueId))) return detail;
      const clock = await waiverClock(db, league);
      return {
        ...detail,
        player: {
          ...detail.player,
          claimRunsAt: clock.claimRunsAt(playerId, at)?.toISOString() ?? null,
        },
      };
    },

    /**
     * Gives a player his positions in this league, in place of the data
     * source's, or with `null` goes back to those. The commissioner's to do.
     * Games already locked stay in their slots.
     */
    async setPositions(
      viewer: Viewer,
      leagueId: number,
      playerId: number,
      positions: readonly Position[] | null,
    ): Promise<PlayerDetail> {
      await db.transaction(async (tx) => {
        const { league } = await lockAsCommissioner(tx, leagueId, viewer);
        // A week that is due closes with the positions its players had.
        await closeDueWeeks(tx, league, now());
        const [player] = await tx
          .select({ id: players.id })
          .from(players)
          .where(eq(players.id, playerId));
        if (!player) throw new LeagueError("not_found", "No such player.");
        if (positions === null) {
          await tx
            .delete(leaguePlayerPositions)
            .where(
              and(
                eq(leaguePlayerPositions.leagueId, leagueId),
                eq(leaguePlayerPositions.playerId, playerId),
              ),
            );
          return;
        }
        const label = positions.join("-");
        await tx
          .insert(leaguePlayerPositions)
          .values({ leagueId, playerId, label })
          .onConflictDoUpdate({
            target: [leaguePlayerPositions.leagueId, leaguePlayerPositions.playerId],
            set: { label, updatedAt: new Date() },
          });
      });
      return this.player(viewer, leagueId, playerId);
    },

    /** One team and its roster, for anyone in the league. */
    async team(viewer: Viewer, leagueId: number, teamId: number): Promise<TeamRoster> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return rosterOf(db, leagueId, teamId);
    },

    /**
     * Puts a free agent on a team: first come, first served. The team's owner
     * does it, or the commissioner for any team. A player who is on waivers,
     * and every player in a league that gives its free agents out by claim,
     * has to be claimed instead; the commissioner can still put one on
     * someone else's team.
     */
    async add(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      playerId: number,
    ): Promise<TeamRoster> {
      return db.transaction(async (tx) => {
        const { league, team, byCommissioner } = await lockTeam(tx, leagueId, teamId, viewer);

        const [player] = await tx
          .select({ name: players.fullName })
          .from(players)
          .where(eq(players.id, playerId));
        if (!player) throw new LeagueError("not_found", "No such player.");

        const roster = await tx
          .select({ teamId: rosterPlayers.teamId, playerId: rosterPlayers.playerId })
          .from(rosterPlayers)
          .where(eq(rosterPlayers.leagueId, leagueId));
        const holder = roster.find((row) => row.playerId === playerId);
        if (holder) {
          const [other] = await tx
            .select({ name: fantasyTeams.name })
            .from(fantasyTeams)
            .where(eq(fantasyTeams.id, holder.teamId));
          throw new LeagueError(
            "conflict",
            holder.teamId === teamId
              ? `${player.name} is already on this team.`
              : `${player.name} is already on ${other?.name ?? "another team"}.`,
          );
        }
        const held = roster.filter((row) => row.teamId === teamId).length;
        if (held >= league.rosterSize) {
          throw new LeagueError(
            "conflict",
            `${team.name} has ${held} players, the most this league allows. Drop one first.`,
          );
        }

        if (!byCommissioner) {
          const clock = await waiverClock(tx, league);
          if (clock.claimRunsAt(playerId, now())) {
            const waiting = clock.clearsAt(playerId);
            throw new LeagueError(
              "conflict",
              waiting && waiting > now()
                ? `${player.name} is on waivers. Put in a claim for him.`
                : `This league gives out its free agents by claim. Put in a claim for ${player.name}.`,
            );
          }
        }

        await tx.insert(rosterPlayers).values({ leagueId, teamId, playerId, acquiredAt: now() });
        await takeOffWaivers(tx, leagueId, [playerId]);
        await tx.insert(rosterMoves).values({
          leagueId,
          teamId,
          teamName: team.name,
          playerId,
          kind: "add",
          actorId: viewer.id,
          byCommissioner,
          createdAt: now(),
          feedItemId: await moveItem(tx, leagueId, now()),
        });
        return rosterOf(tx, leagueId, teamId);
      });
    },

    /**
     * Releases a player from a team. He is on waivers for the league's number
     * of days before he is a free agent again.
     */
    async drop(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      playerId: number,
    ): Promise<TeamRoster> {
      return db.transaction(async (tx) => {
        const { league, team, byCommissioner } = await lockTeam(tx, leagueId, teamId, viewer);
        if (await isPromised(tx, leagueId, playerId)) {
          throw new LeagueError(
            "conflict",
            "That player is in a trade that is agreed and has not gone through yet.",
          );
        }
        const dropped = await tx
          .delete(rosterPlayers)
          .where(
            and(
              eq(rosterPlayers.leagueId, leagueId),
              eq(rosterPlayers.teamId, teamId),
              eq(rosterPlayers.playerId, playerId),
            ),
          )
          .returning({ playerId: rosterPlayers.playerId });
        if (dropped.length === 0) {
          throw new LeagueError("not_found", "That player is not on this team.");
        }
        await tx.insert(rosterMoves).values({
          leagueId,
          teamId,
          teamName: team.name,
          playerId,
          kind: "drop",
          actorId: viewer.id,
          byCommissioner,
          createdAt: now(),
          feedItemId: await moveItem(tx, leagueId, now()),
        });
        await putOnWaivers(tx, league, [playerId], now());
        // An offer with him in it cannot be carried out any more.
        await voidBrokenTrades(tx, league, now());
        return rosterOf(tx, leagueId, teamId);
      });
    },

    /**
     * Says which of a team's players it keeps through the league's next
     * draft, replacing what it said before. The team's owner does it, or the
     * commissioner for any team, until the draft starts. A team that names
     * nobody keeps its best players.
     */
    async setKeepers(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      playerIds: readonly number[],
    ): Promise<TeamRoster> {
      return db.transaction(async (tx) => {
        const { league, team } = await lockTeamForChange(tx, leagueId, teamId, viewer);
        await closeDueWeeks(tx, league, now());
        if (league.keepers === 0) {
          throw new LeagueError("conflict", "This league has no keepers.");
        }
        if (!keepersOpen(await draftOf(tx, leagueId))) {
          throw new LeagueError(
            "conflict",
            "The league's draft has started, so keepers can no longer change.",
          );
        }
        const wanted = [...new Set(playerIds)];
        if (wanted.length > league.keepers) {
          throw new LeagueError(
            "conflict",
            `${team.name} can keep ${league.keepers} ${league.keepers === 1 ? "player" : "players"}, not ${wanted.length}.`,
          );
        }
        const roster = await tx
          .select({ playerId: rosterPlayers.playerId })
          .from(rosterPlayers)
          .where(and(eq(rosterPlayers.leagueId, leagueId), eq(rosterPlayers.teamId, teamId)));
        if (wanted.some((id) => !roster.some((row) => row.playerId === id))) {
          throw new LeagueError("not_found", "That player is not on this team.");
        }
        await tx
          .update(rosterPlayers)
          .set({
            keeper:
              wanted.length > 0 ? sql<boolean>`${inArray(rosterPlayers.playerId, wanted)}` : false,
          })
          .where(and(eq(rosterPlayers.leagueId, leagueId), eq(rosterPlayers.teamId, teamId)));
        return rosterOf(tx, leagueId, teamId);
      });
    },

    /** The league's latest adds, drops, claims won and traded players, newest first. */
    async moves(viewer: Viewer, leagueId: number, limit = 20): Promise<RosterMove[]> {
      const { league } = await requireMember(db, leagueId, viewer);
      // A trade whose review has run out, or a claim whose run has come,
      // moves players as of then.
      await settle(db, league, now());
      const rows = await db
        .select({
          id: rosterMoves.id,
          kind: rosterMoves.kind,
          teamName: rosterMoves.teamName,
          fromTeamName: rosterMoves.fromTeamName,
          bid: rosterMoves.bid,
          playerId: players.id,
          playerName: players.fullName,
          byCommissioner: rosterMoves.byCommissioner,
          at: rosterMoves.createdAt,
        })
        .from(rosterMoves)
        .innerJoin(players, eq(players.id, rosterMoves.playerId))
        .where(eq(rosterMoves.leagueId, leagueId))
        .orderBy(desc(rosterMoves.id))
        .limit(limit);
      return rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        teamName: row.teamName,
        fromTeamName: row.fromTeamName,
        bid: row.bid,
        player: { id: row.playerId, name: row.playerName },
        byCommissioner: row.byCommissioner,
        at: row.at.toISOString(),
      }));
    },
  };
}
