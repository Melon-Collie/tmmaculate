// Waiver claims: a team asks for a player nobody has, and a daily run decides
// who gets him, by the league's priority order or by blind bids. Settling
// the claims is in waiving.ts, and the clock and the waiver list in
// waiverwire.ts.
import { and, asc, desc, eq, inArray, max, ne } from "drizzle-orm";
import type {
  ClaimChanges,
  LeagueWaivers,
  NewClaim,
  TradePlayer,
  WaiverClaim,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  leaguePlayerPositions,
  type leagues,
  teams as nbaTeams,
  players,
  rosterPlayers,
  waiverClaims,
} from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";
import {
  LeagueError,
  lockAsCommissioner,
  lockAsMember,
  noSuchTeam,
  requireMember,
  type Viewer,
} from "./access.ts";
import { closeDueWeeks, closeDueWeeksQuietly, settle } from "./closing.ts";
import { draftOf, isDrafting } from "./drafting.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { toPositions } from "./positions.ts";
import { isPromised } from "./trading.ts";
import { runAfter, setWaiverOrder, waiverClock } from "./waiverwire.ts";
import type { ClaimRow } from "./waiving.ts";

export {
  DEFAULT_FAAB_BUDGET,
  DEFAULT_WAIVER_DAYS,
  DEFAULT_WAIVER_HOUR,
  MAX_FAAB_BUDGET,
  MAX_WAIVER_DAYS,
} from "./waiverwire.ts";

type LeagueRow = typeof leagues.$inferSelect;
type TeamRow = typeof fantasyTeams.$inferSelect;

/** The most claims one team can have waiting. */
export const MAX_PENDING_CLAIMS = 30;
/** How many settled claims a team's list goes back. */
const RESULTS_SHOWN = 20;

const noSuchClaim = () => new LeagueError("not_found", "No such claim.");

export type WaiverService = ReturnType<typeof createWaiverService>;

export function createWaiverService(db: Db, now: () => Date = () => new Date()) {
  /** Why claims cannot be made in the league now, or null when they can. */
  async function whyClosed(tx: Db | Tx, league: LeagueRow): Promise<string | null> {
    if (league.endedAt) return "This season is over.";
    if (league.waivers === "none") {
      return "This league has no waivers: the first team to add a free agent gets him.";
    }
    if (isDrafting(await draftOf(tx, league.id))) {
      return "The league's rosters are closed until its draft is over.";
    }
    return null;
  }

  const pendingOf = (tx: Db | Tx, teamId: number) =>
    tx
      .select()
      .from(waiverClaims)
      .where(and(eq(waiverClaims.teamId, teamId), eq(waiverClaims.status, "pending")))
      .orderBy(asc(waiverClaims.rank), asc(waiverClaims.id));

  async function view(tx: Db | Tx, league: LeagueRow, myTeamId: number): Promise<LeagueWaivers> {
    const at = now();
    const bids = league.waivers === "faab";
    const teams = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        spent: fantasyTeams.faabSpent,
      })
      .from(fantasyTeams)
      .where(eq(fantasyTeams.leagueId, league.id))
      .orderBy(asc(fantasyTeams.waiverPriority), asc(fantasyTeams.id));

    const pending = await pendingOf(tx, myTeamId);
    const settled = await tx
      .select()
      .from(waiverClaims)
      .where(and(eq(waiverClaims.teamId, myTeamId), inArray(waiverClaims.status, ["won", "lost"])))
      .orderBy(desc(waiverClaims.processedAt), desc(waiverClaims.id))
      .limit(RESULTS_SHOWN);
    const rows = [...pending, ...settled];
    const ids = [
      ...new Set(rows.flatMap((row) => [row.playerId, row.dropPlayerId ?? row.playerId])),
    ];
    const named =
      ids.length === 0
        ? []
        : await tx
            .select({
              id: players.id,
              name: players.fullName,
              position: positionLabel,
              nbaTeam: nbaTeams.abbreviation,
            })
            .from(players)
            .leftJoin(leaguePlayerPositions, ownPositions(league.id))
            .leftJoin(nbaTeams, eq(nbaTeams.id, players.teamId))
            .where(inArray(players.id, ids));
    const player = (id: number): TradePlayer => {
      const row = named.find((candidate) => candidate.id === id);
      return {
        id,
        name: row?.name ?? "A player",
        positions: toPositions(row?.position ?? null),
        nbaTeam: row?.nbaTeam ?? null,
      };
    };
    const clock = pending.length > 0 ? await waiverClock(tx, league) : null;
    const claim = (row: ClaimRow): WaiverClaim => ({
      id: row.id,
      player: player(row.playerId),
      drop: row.dropPlayerId === null ? null : player(row.dropPlayerId),
      bid: bids ? row.bid : null,
      status: row.status,
      reason: row.reason,
      runsAt:
        row.status === "pending" && clock
          ? clock.settlesAt(row.playerId, row.createdAt).toISOString()
          : null,
      createdAt: row.createdAt.toISOString(),
      processedAt: row.processedAt?.toISOString() ?? null,
    });

    return {
      type: league.waivers,
      freeAgents: league.freeAgents,
      waiverDays: league.waiverDays,
      waiverHour: league.waiverHour,
      faabBudget: league.faabBudget,
      nextRunAt:
        league.waivers === "none" || league.endedAt
          ? null
          : runAfter(at, league.waiverHour).toISOString(),
      myTeamId,
      closed: await whyClosed(tx, league),
      teams: teams.map((team, index) => ({
        team: { id: team.id, name: team.name },
        priority: index + 1,
        faabLeft: bids ? Math.max(0, league.faabBudget - team.spent) : null,
      })),
      claims: pending.map(claim),
      results: settled.map(claim),
    };
  }

  /**
   * Runs the commissioner's change to the order or a budget under the
   * league's lock, with everything that was due before it already done.
   */
  function byCommissioner(
    viewer: Viewer,
    leagueId: number,
    work: (tx: Tx, league: LeagueRow, teams: readonly TeamRow[]) => Promise<void>,
  ): Promise<LeagueWaivers> {
    return db.transaction(async (tx) => {
      const { league, teams } = await lockAsCommissioner(tx, leagueId, viewer);
      const mine = teams.find((candidate) => candidate.ownerId === viewer.id);
      if (!mine) throw new Error(`Member of league ${leagueId} has no team`);
      if (league.waivers === "none") {
        throw new LeagueError(
          "conflict",
          "This league has no waivers: the first team to add a free agent gets him.",
        );
      }
      await closeDueWeeks(tx, league, now());
      await work(tx, league, teams);
      return view(tx, league, mine.id);
    });
  }

  /**
   * Runs a change to the viewer's own claims under the league's lock, with
   * everything that was due before it already done. Claims are a team's
   * own: not even the commissioner makes them for someone else.
   */
  function change(
    viewer: Viewer,
    leagueId: number,
    work: (tx: Tx, league: LeagueRow, team: TeamRow, at: Date) => Promise<void>,
  ): Promise<LeagueWaivers> {
    return db.transaction(async (tx) => {
      // Nobody else may notice that a team has made or changed a claim.
      const { league, teams } = await lockAsMember(tx, leagueId, viewer, { quietly: true });
      const team = teams.find((candidate) => candidate.ownerId === viewer.id);
      if (!team) throw new Error(`Member of league ${leagueId} has no team`);
      await leagueChanged(tx, leagueId, { teams: [team.id] });
      const at = now();
      await closeDueWeeksQuietly(tx, league, at);
      const closed = await whyClosed(tx, league);
      if (closed) throw new LeagueError("conflict", closed);
      // A claim settled just now moved the team in the order and spent its money.
      const [fresh] = await tx.select().from(fantasyTeams).where(eq(fantasyTeams.id, team.id));
      await work(tx, league, fresh ?? team, at);
      return view(tx, league, team.id);
    });
  }

  /** The team's pending claim with this id. */
  async function find(tx: Tx, team: TeamRow, claimId: number): Promise<ClaimRow> {
    const [claim] = await tx
      .select()
      .from(waiverClaims)
      .where(and(eq(waiverClaims.id, claimId), eq(waiverClaims.teamId, team.id)));
    if (!claim) throw noSuchClaim();
    if (claim.status !== "pending") {
      throw new LeagueError(
        "conflict",
        claim.status === "cancelled"
          ? "This claim was cancelled."
          : "This claim has already been settled.",
      );
    }
    return claim;
  }

  /** Checks what a claim offers: the player to drop and the bid. */
  async function requireOffer(
    tx: Tx,
    league: LeagueRow,
    team: TeamRow,
    offer: { playerId: number; dropPlayerId: number | null; bid: number },
  ): Promise<void> {
    const roster = await tx
      .select({ playerId: rosterPlayers.playerId })
      .from(rosterPlayers)
      .where(and(eq(rosterPlayers.leagueId, league.id), eq(rosterPlayers.teamId, team.id)));
    if (offer.dropPlayerId === null) {
      if (roster.length >= league.rosterSize) {
        throw new LeagueError(
          "conflict",
          `${team.name} has ${roster.length} players, the most this league allows. Say whom it drops if the claim wins.`,
        );
      }
    } else {
      if (!roster.some((row) => row.playerId === offer.dropPlayerId)) {
        throw new LeagueError("not_found", "The player to drop is not on your team.");
      }
      if (await isPromised(tx, league.id, offer.dropPlayerId)) {
        throw new LeagueError(
          "conflict",
          "The player to drop is in a trade that is agreed and has not gone through yet.",
        );
      }
    }
    if (league.waivers === "faab") {
      const budget = Math.max(0, league.faabBudget - team.faabSpent);
      if (offer.bid > budget) {
        throw new LeagueError(
          "conflict",
          `${team.name} has $${budget} left to bid with, not $${offer.bid}.`,
        );
      }
    } else if (offer.bid > 0) {
      throw new LeagueError("conflict", "This league does not settle waivers by bids.");
    }
  }

  return {
    /** The league's waiver order and budgets, and the viewer's own claims. */
    async get(viewer: Viewer, leagueId: number): Promise<LeagueWaivers> {
      const { league, myTeamId } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return view(db, league, myTeamId);
    },

    /**
     * Puts in a claim for a player nobody has. It is settled at the first
     * daily run after he comes off waivers, against every other team's.
     */
    async claim(viewer: Viewer, leagueId: number, input: NewClaim): Promise<LeagueWaivers> {
      return change(viewer, leagueId, async (tx, league, team, at) => {
        const [player] = await tx
          .select({ name: players.fullName })
          .from(players)
          .where(eq(players.id, input.playerId));
        if (!player) throw new LeagueError("not_found", "No such player.");
        const [holder] = await tx
          .select({ id: fantasyTeams.id, name: fantasyTeams.name })
          .from(rosterPlayers)
          .innerJoin(fantasyTeams, eq(fantasyTeams.id, rosterPlayers.teamId))
          .where(
            and(eq(rosterPlayers.leagueId, leagueId), eq(rosterPlayers.playerId, input.playerId)),
          );
        if (holder) {
          throw new LeagueError(
            "conflict",
            holder.id === team.id
              ? `${player.name} is already on your team.`
              : `${player.name} is on ${holder.name}.`,
          );
        }
        if (!(await waiverClock(tx, league)).claimRunsAt(input.playerId, at)) {
          throw new LeagueError(
            "conflict",
            `${player.name} is a free agent. Add him to your team; there is nothing to wait for.`,
          );
        }

        const pending = await pendingOf(tx, team.id);
        if (pending.some((claim) => claim.playerId === input.playerId)) {
          throw new LeagueError(
            "conflict",
            `Your team already has a claim in for ${player.name}. Change that one.`,
          );
        }
        if (pending.length >= MAX_PENDING_CLAIMS) {
          throw new LeagueError(
            "conflict",
            `A team can have ${MAX_PENDING_CLAIMS} claims waiting. Cancel one first.`,
          );
        }
        const offer = {
          playerId: input.playerId,
          dropPlayerId: input.dropPlayerId ?? null,
          bid: input.bid ?? 0,
        };
        await requireOffer(tx, league, team, offer);
        const [last] = await tx
          .select({ rank: max(waiverClaims.rank) })
          .from(waiverClaims)
          .where(eq(waiverClaims.teamId, team.id));
        await tx.insert(waiverClaims).values({
          leagueId,
          teamId: team.id,
          ...offer,
          rank: (last?.rank ?? 0) + 1,
          createdBy: viewer.id,
          createdAt: at,
        });
      });
    },

    /** Changes what a pending claim offers: the bid, or the player to drop. */
    async change(
      viewer: Viewer,
      leagueId: number,
      claimId: number,
      changes: ClaimChanges,
    ): Promise<LeagueWaivers> {
      return change(viewer, leagueId, async (tx, league, team) => {
        const claim = await find(tx, team, claimId);
        const offer = {
          playerId: claim.playerId,
          dropPlayerId:
            changes.dropPlayerId === undefined ? claim.dropPlayerId : changes.dropPlayerId,
          bid: changes.bid ?? claim.bid,
        };
        await requireOffer(tx, league, team, offer);
        await tx
          .update(waiverClaims)
          .set({ dropPlayerId: offer.dropPlayerId, bid: offer.bid })
          .where(eq(waiverClaims.id, claim.id));
      });
    },

    /** Takes a pending claim back. */
    async cancel(viewer: Viewer, leagueId: number, claimId: number): Promise<LeagueWaivers> {
      return change(viewer, leagueId, async (tx, _league, team, at) => {
        const claim = await find(tx, team, claimId);
        await tx
          .update(waiverClaims)
          .set({ status: "cancelled", processedAt: at })
          .where(eq(waiverClaims.id, claim.id));
      });
    },

    /**
     * Puts the team's pending claims in this order of preference, the one it
     * wants most first. Every pending claim has to be named once.
     */
    async reorder(
      viewer: Viewer,
      leagueId: number,
      claimIds: readonly number[],
    ): Promise<LeagueWaivers> {
      return change(viewer, leagueId, async (tx, _league, team) => {
        const pending = await pendingOf(tx, team.id);
        const wanted = [...new Set(claimIds)];
        if (
          wanted.length !== pending.length ||
          wanted.some((id) => !pending.some((claim) => claim.id === id))
        ) {
          throw new LeagueError(
            "conflict",
            "Name each of your team's pending claims once. One of them may just have been settled.",
          );
        }
        for (const [index, id] of wanted.entries()) {
          await tx
            .update(waiverClaims)
            .set({ rank: index + 1 })
            .where(and(eq(waiverClaims.id, id), ne(waiverClaims.rank, index + 1)));
        }
      });
    },

    /**
     * Commissioner only: puts the league's teams in this waiver order, the
     * first of them served first. Claims that were due are settled in the
     * old order before it changes.
     */
    async setOrder(
      viewer: Viewer,
      leagueId: number,
      teamIds: readonly number[],
    ): Promise<LeagueWaivers> {
      return byCommissioner(viewer, leagueId, async (tx, _league, teams) => {
        const wanted = [...new Set(teamIds)];
        if (
          wanted.length !== teams.length ||
          wanted.some((id) => !teams.some((team) => team.id === id))
        ) {
          throw new LeagueError("conflict", "Name each of the league's teams once.");
        }
        await setWaiverOrder(tx, wanted);
      });
    },

    /**
     * Commissioner only, in a league that goes by bids: says what a team has
     * left to bid with, at most the league's budget.
     */
    async setBudget(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      faabLeft: number,
    ): Promise<LeagueWaivers> {
      return byCommissioner(viewer, leagueId, async (tx, league, teams) => {
        if (!teams.some((team) => team.id === teamId)) throw noSuchTeam();
        if (league.waivers !== "faab") {
          throw new LeagueError("conflict", "This league does not settle claims by bids.");
        }
        if (faabLeft > league.faabBudget) {
          throw new LeagueError(
            "conflict",
            `The league's budget is $${league.faabBudget}. Raise it in the settings to give a team more.`,
          );
        }
        // A claim that bids more than the team now has loses at its run, as ever.
        await tx
          .update(fantasyTeams)
          .set({ faabSpent: league.faabBudget - faabLeft })
          .where(eq(fantasyTeams.id, teamId));
      });
    },
  };
}
