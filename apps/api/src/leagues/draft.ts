// A league's draft: the commissioner sets it up and runs it, teams pick in
// turn, and a pick nobody makes in time is made for them (see drafting.ts).
import { randomInt } from "node:crypto";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import type {
  Draft,
  DraftClock,
  DraftQueue,
  DraftSettings,
  DraftTurn,
  LeagueDraft,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  draftPicks,
  draftQueue,
  drafts,
  draftTeams,
  fantasyTeams,
  leaguePlayerPositions,
  leagues,
  teams as nbaTeams,
  players,
  rosterPlayers,
  users,
} from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";
import {
  LeagueError,
  lockAsCommissioner,
  lockAsMember,
  lockTeamForChange,
  noSuchTeam,
  requireMember,
  type Viewer,
} from "./access.ts";
import { closeDueWeeks, closeDueWeeksQuietly, settle } from "./closing.ts";
import {
  type DraftRow,
  draftOf,
  makeDuePicks,
  picksLeft,
  releaseAllButKeepers,
  turnsOf,
  writePick,
} from "./drafting.ts";
import { MAX_PICK_SECONDS, MIN_PICK_SECONDS, roundOfPick } from "./draftpicks.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { pickTakenBack } from "./feeditems.ts";
import { finishOf } from "./finish.ts";
import { allPlayers } from "./players.ts";
import { toPositions } from "./positions.ts";
import { voidBrokenTrades, voidOpenTrades } from "./trading.ts";
import { clearWaivers } from "./waiverwire.ts";
import { failPendingClaims } from "./waiving.ts";

export { MAX_PICK_SECONDS, MIN_PICK_SECONDS } from "./draftpicks.ts";

export const DEFAULT_PICK_SECONDS = 90;
/** The most players one wish list holds. */
export const MAX_QUEUE = 100;

type LeagueRow = typeof leagues.$inferSelect;

function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

const noDraft = () => new LeagueError("not_found", "This league has no draft.");

const afterSeconds = (at: Date, seconds: number) => new Date(at.getTime() + seconds * 1000);

export type DraftService = ReturnType<typeof createDraftService>;

export function createDraftService(db: Db, now: () => Date = () => new Date()) {
  async function draftView(tx: Db | Tx, league: LeagueRow, row: DraftRow): Promise<Draft> {
    const leagueId = row.leagueId;
    const teams = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
        autopick: draftTeams.autopick,
      })
      .from(draftTeams)
      .innerJoin(fantasyTeams, eq(fantasyTeams.id, draftTeams.teamId))
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .where(eq(draftTeams.leagueId, leagueId))
      .orderBy(asc(draftTeams.position), asc(draftTeams.teamId));
    const picks = await tx
      .select({
        pick: draftPicks.pick,
        teamId: fantasyTeams.id,
        teamName: fantasyTeams.name,
        playerId: players.id,
        playerName: players.fullName,
        position: positionLabel,
        nbaTeam: nbaTeams.abbreviation,
        auto: draftPicks.auto,
        byCommissioner: draftPicks.byCommissioner,
        at: draftPicks.pickedAt,
      })
      .from(draftPicks)
      .innerJoin(fantasyTeams, eq(fantasyTeams.id, draftPicks.teamId))
      .innerJoin(players, eq(players.id, draftPicks.playerId))
      .leftJoin(leaguePlayerPositions, ownPositions(leagueId))
      .leftJoin(nbaTeams, eq(nbaTeams.id, players.teamId))
      .where(eq(draftPicks.leagueId, leagueId))
      .orderBy(asc(draftPicks.pick));
    const kept = await tx
      .select({
        teamId: rosterPlayers.teamId,
        id: players.id,
        name: players.fullName,
        position: positionLabel,
        nbaTeam: nbaTeams.abbreviation,
      })
      .from(rosterPlayers)
      .innerJoin(players, eq(players.id, rosterPlayers.playerId))
      .leftJoin(leaguePlayerPositions, ownPositions(leagueId))
      .leftJoin(nbaTeams, eq(nbaTeams.id, players.teamId))
      .where(and(eq(rosterPlayers.leagueId, leagueId), rosterPlayers.keeper))
      .orderBy(asc(players.fullName));
    const { turns, toCome, teamOf, originalOf } = await picksLeft(tx, league, row);

    const named = (teamId: number) => {
      const team = teams.find((one) => one.id === teamId);
      if (!team) throw new Error(`Draft of league ${leagueId} has no team ${teamId}`);
      return { id: team.id, name: team.name };
    };
    /** The team a pick started out with, when that is not the one making it. */
    const from = (pick: number, teamId: number) => {
      const original = originalOf(pick).teamId;
      return original === teamId ? null : named(original);
    };
    const turn = (pick: number): DraftTurn => {
      const team = named(teamOf(pick).teamId);
      return { pick, round: roundOfPick(pick, teams.length), team, from: from(pick, team.id) };
    };
    const [next, ...later] = toCome;
    const waiting = row.status === "active" || row.status === "paused";
    const onTheClock: DraftClock | null =
      waiting && next !== undefined
        ? {
            ...turn(next),
            deadline: row.deadline?.toISOString() ?? null,
            secondsLeft: row.deadline
              ? Math.max(0, Math.ceil((row.deadline.getTime() - now().getTime()) / 1000))
              : (row.pausedSecondsLeft ?? row.pickSeconds),
          }
        : null;
    // All of them: the draft board shows who has every pick still to be made.
    const upcoming = waiting ? later : toCome;

    return {
      status: row.status,
      order: row.order,
      rounds: row.rounds,
      pickSeconds: row.pickSeconds,
      teams: teams.map((team, index) => ({
        team: { id: team.id, name: team.name, owner: { id: team.ownerId, name: team.ownerName } },
        position: index + 1,
        autopick: team.autopick,
        keepers: kept
          .filter((player) => player.teamId === team.id)
          .map((player) => ({
            id: player.id,
            name: player.name,
            positions: toPositions(player.position),
            nbaTeam: player.nbaTeam,
          })),
        playerCount: turns.find((one) => one.teamId === team.id)?.held ?? 0,
      })),
      totalPicks: picks.length + toCome.length,
      picks: picks.map((pick) => ({
        pick: pick.pick,
        round: roundOfPick(pick.pick, teams.length),
        team: { id: pick.teamId, name: pick.teamName },
        from: from(pick.pick, pick.teamId),
        player: {
          id: pick.playerId,
          name: pick.playerName,
          positions: toPositions(pick.position),
          nbaTeam: pick.nbaTeam,
        },
        auto: pick.auto,
        byCommissioner: pick.byCommissioner,
        at: pick.at.toISOString(),
      })),
      onTheClock,
      upcoming: upcoming.map(turn),
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
    };
  }

  async function rostered(tx: Db | Tx, leagueId: number): Promise<number> {
    const [held] = await tx
      .select({ players: count() })
      .from(rosterPlayers)
      .where(eq(rosterPlayers.leagueId, leagueId));
    return held?.players ?? 0;
  }

  async function view(
    tx: Db | Tx,
    league: LeagueRow,
    myTeamId: number,
    canEdit: boolean,
  ): Promise<LeagueDraft> {
    const row = await draftOf(tx, league.id);
    return {
      draft: row ? await draftView(tx, league, row) : null,
      canEdit: canEdit && league.endedAt === null,
      myTeamId,
      rosterSize: league.rosterSize,
      keepers: league.keepers,
      rosteredPlayers: await rostered(tx, league.id),
    };
  }

  /**
   * Runs a change to the draft under the league's lock, with everything that
   * was due before it already done, and answers with the draft as it is after.
   */
  function change(
    viewer: Viewer,
    leagueId: number,
    who: "commissioner" | "member",
    work: (tx: Tx, locked: Awaited<ReturnType<typeof lockAsMember>>, at: Date) => Promise<void>,
  ): Promise<LeagueDraft> {
    return db.transaction(async (tx) => {
      const locked =
        who === "commissioner"
          ? await lockAsCommissioner(tx, leagueId, viewer)
          : await lockAsMember(tx, leagueId, viewer);
      const at = now();
      await closeDueWeeks(tx, locked.league, at);
      await work(tx, locked, at);
      const mine = locked.teams.find((team) => team.ownerId === viewer.id);
      return view(tx, locked.league, mine?.id ?? 0, locked.isCommissioner);
    });
  }

  /** The league's draft, which must be in one of these states. */
  async function draftIn(tx: Tx, leagueId: number, ...states: DraftRow["status"][]) {
    const draft = await draftOf(tx, leagueId);
    if (!draft) throw noDraft();
    if (!states.includes(draft.status)) {
      throw new LeagueError(
        "conflict",
        {
          setup: "The draft has not started yet.",
          active: "The draft is under way.",
          paused: "The draft is paused.",
          done: "The draft is over.",
        }[draft.status],
      );
    }
    return draft;
  }

  async function writeOrder(tx: Tx, leagueId: number, teamIds: readonly number[]) {
    for (const [index, teamId] of teamIds.entries()) {
      await tx
        .update(draftTeams)
        .set({ position: index + 1 })
        .where(and(eq(draftTeams.leagueId, leagueId), eq(draftTeams.teamId, teamId)));
    }
  }

  async function queueOf(tx: Db | Tx, league: LeagueRow, teamId: number): Promise<DraftQueue> {
    const rows = await tx
      .select({ playerId: draftQueue.playerId })
      .from(draftQueue)
      .where(eq(draftQueue.teamId, teamId))
      .orderBy(asc(draftQueue.rank));
    if (rows.length === 0) return { teamId, players: [] };
    const everyone = new Map(
      (await allPlayers(tx, league.id, league.scoringRules, { projected: true })).map((player) => [
        player.id,
        player,
      ]),
    );
    return {
      teamId,
      players: rows.flatMap((row) => {
        const player = everyone.get(row.playerId);
        return player && player.fantasyTeam === null ? [player] : [];
      }),
    };
  }

  /** A wish list is its owner's alone; not even the commissioner sees it. */
  function requireOwnTeam(
    teams: { id: number; ownerId: string }[],
    teamId: number,
    viewer: Viewer,
  ) {
    const team = teams.find((candidate) => candidate.id === teamId);
    if (!team) throw noSuchTeam();
    if (team.ownerId !== viewer.id) {
      throw new LeagueError("forbidden", "A draft queue is private to the team's owner.");
    }
  }

  return {
    /** The draft as it stands, for anyone in the league. */
    async get(viewer: Viewer, leagueId: number): Promise<LeagueDraft> {
      const { league, myTeamId, isCommissioner } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return view(db, league, myTeamId, isCommissioner);
    },

    /**
     * Commissioner only. Sets a draft up, or changes one that has not started.
     * From here until it ends, players reach rosters only through it.
     *
     * In a league without keepers a draft starts from empty rosters. With
     * keepers the rosters stay as they are until the draft starts, when each
     * team is cut down to the players it keeps.
     */
    async setup(viewer: Viewer, leagueId: number, settings: DraftSettings): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx, { league, teams }) => {
        const existing = await draftOf(tx, leagueId);
        if (existing && existing.status !== "setup") {
          throw new LeagueError(
            "conflict",
            existing.status === "done"
              ? "This league's draft is over. Remove it to set up another."
              : "The draft has started, so its settings cannot change.",
          );
        }
        const rounds = settings.rounds ?? existing?.rounds ?? league.rosterSize;
        if (rounds > league.rosterSize) {
          throw new LeagueError(
            "conflict",
            `A draft of ${rounds} rounds does not fit a roster of ${league.rosterSize}.`,
          );
        }
        const pickSeconds = settings.pickSeconds ?? existing?.pickSeconds ?? DEFAULT_PICK_SECONDS;
        if (rounds < 1 || pickSeconds < MIN_PICK_SECONDS || pickSeconds > MAX_PICK_SECONDS) {
          throw new LeagueError("conflict", "A pick takes between 30 seconds and 24 hours.");
        }

        const held = await rostered(tx, leagueId);
        if (held > 0 && !settings.clearRosters && league.keepers === 0) {
          throw new LeagueError(
            "conflict",
            `The league's rosters hold ${held} ${held === 1 ? "player" : "players"}. A draft starts from empty rosters, so release them first.`,
          );
        }
        if (held > 0 && settings.clearRosters) {
          await tx.delete(rosterPlayers).where(eq(rosterPlayers.leagueId, leagueId));
          await voidBrokenTrades(tx, league, now());
        }

        const values = { rounds, pickSeconds, order: settings.order ?? existing?.order ?? "snake" };
        if (existing) {
          await tx.update(drafts).set(values).where(eq(drafts.leagueId, leagueId));
          return;
        }
        await tx.insert(drafts).values({ leagueId, ...values, createdAt: now() });
        // From here players reach rosters only through the draft.
        await failPendingClaims(tx, leagueId, "The league set up a draft.", now());
        await tx.insert(draftTeams).values(
          shuffled(teams.map((team) => team.id).sort((a, b) => a - b)).map((teamId, index) => ({
            leagueId,
            teamId,
            position: index + 1,
          })),
        );
      });
    },

    /**
     * Commissioner only, before the draft starts. Puts the teams in this
     * order for the first round, or draws a new order when none is given.
     * By "last_season" it is the reverse of how last season ended: the team
     * that finished last picks first and the champion last. A team that was
     * not there last season picks after the ones that were.
     */
    async setOrder(
      viewer: Viewer,
      leagueId: number,
      teamIds: readonly number[] | undefined,
      by?: "last_season" | undefined,
    ): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx, { league, teams }) => {
        await draftIn(tx, leagueId, "setup");
        const all = teams.map((team) => team.id).sort((a, b) => a - b);
        if (by === "last_season") {
          const [last] =
            league.previousLeagueId === null
              ? []
              : await tx.select().from(leagues).where(eq(leagues.id, league.previousLeagueId));
          const finish = last ? await finishOf(tx, last) : null;
          if (!finish?.played) {
            throw new LeagueError(
              "conflict",
              "There is no last season to go by: this league has none, or no week of it was played.",
            );
          }
          const placeOf = new Map(finish.teams.map((row) => [row.team.id, row.place]));
          const place = (team: (typeof teams)[number]) =>
            team.previousTeamId === null ? undefined : placeOf.get(team.previousTeamId);
          const back = teams
            .filter((team) => place(team) !== undefined)
            .sort((a, b) => (place(b) ?? 0) - (place(a) ?? 0));
          const fresh = teams.filter((team) => place(team) === undefined);
          return writeOrder(
            tx,
            leagueId,
            [...back, ...fresh].map((team) => team.id),
          );
        }
        if (teamIds === undefined) return writeOrder(tx, leagueId, shuffled(all));
        const given = [...teamIds].sort((a, b) => a - b);
        if (given.length !== all.length || given.some((id, index) => id !== all[index])) {
          throw new LeagueError("conflict", "The order must name every team in the league once.");
        }
        await writeOrder(tx, leagueId, teamIds);
      });
    },

    /** Commissioner only. Puts the first team on the clock. */
    async start(viewer: Viewer, leagueId: number): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx, { league, teams }, at) => {
        const draft = await draftIn(tx, leagueId, "setup");
        if (teams.length < 2) {
          throw new LeagueError("conflict", "A draft needs at least two teams.");
        }
        // From here the draft has the rosters and this season's picks to
        // itself, so whatever was still being traded is off.
        await voidOpenTrades(tx, leagueId, "The league's draft started.", at);
        await releaseAllButKeepers(tx, league);
        // Everyone the draft leaves over goes on waivers when it ends.
        await clearWaivers(tx, leagueId);
        const [pool] = await tx.select({ players: count() }).from(players);
        const free = (pool?.players ?? 0) - (await rostered(tx, leagueId));
        const started = { ...draft, status: "active" as const };
        const picks = (await picksLeft(tx, league, started)).toCome.length;
        if (free < picks) {
          throw new LeagueError(
            "conflict",
            `There are ${free} players to draft and ${picks} picks to make. Use fewer rounds.`,
          );
        }
        await tx
          .update(drafts)
          .set({ status: "active", startedAt: at, deadline: afterSeconds(at, draft.pickSeconds) })
          .where(eq(drafts.leagueId, leagueId));
        await makeDuePicks(tx, league, at, at, viewer.id);
      });
    },

    /** Commissioner only. Stops the clock, keeping the time the pick had left. */
    async pause(viewer: Viewer, leagueId: number): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx, _locked, at) => {
        const draft = await draftIn(tx, leagueId, "active");
        const left = draft.deadline ? (draft.deadline.getTime() - at.getTime()) / 1000 : 0;
        await tx
          .update(drafts)
          .set({
            status: "paused",
            deadline: null,
            pausedSecondsLeft: Math.max(1, Math.ceil(left)),
          })
          .where(eq(drafts.leagueId, leagueId));
      });
    },

    /** Commissioner only. Starts the clock again where it stopped. */
    async resume(viewer: Viewer, leagueId: number): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx, { league }, at) => {
        const draft = await draftIn(tx, leagueId, "paused");
        await tx
          .update(drafts)
          .set({
            status: "active",
            deadline: afterSeconds(at, draft.pausedSecondsLeft ?? draft.pickSeconds),
            pausedSecondsLeft: null,
          })
          .where(eq(drafts.leagueId, leagueId));
        await makeDuePicks(tx, league, at, undefined, viewer.id);
      });
    },

    /**
     * Drafts a player for the team on the clock: its owner does it, or the
     * commissioner for any team. `pick` is the pick the caller believes is up,
     * so a choice made as the time ran out cannot land on a later one.
     */
    async pick(
      viewer: Viewer,
      leagueId: number,
      choice: { playerId: number; pick: number },
    ): Promise<LeagueDraft> {
      return change(
        viewer,
        leagueId,
        "member",
        async (tx, { league, teams, isCommissioner }, at) => {
          const draft = await draftOf(tx, leagueId);
          if (!draft) throw noDraft();
          if (draft.status !== "active") {
            throw new LeagueError(
              "conflict",
              {
                setup: "The draft has not started yet.",
                paused: "The draft is paused.",
                done: "The draft is over.",
              }[draft.status],
            );
          }
          const { after, toCome, teamOf } = await picksLeft(tx, league, draft);
          const pick = toCome[0];
          if (pick === undefined) throw new Error(`Draft of league ${leagueId} has no pick left`);
          if (choice.pick !== pick) {
            throw new LeagueError(
              "conflict",
              choice.pick <= after
                ? `Pick ${choice.pick} has already been made. Pick ${pick} is up now.`
                : `Pick ${pick} is up now, not pick ${choice.pick}.`,
            );
          }
          const team = teams.find((candidate) => candidate.id === teamOf(pick).teamId);
          if (!team) throw new Error(`Draft of league ${leagueId} has no team for pick ${pick}`);
          const own = team.ownerId === viewer.id;
          if (!own && !isCommissioner) {
            throw new LeagueError("forbidden", `It is ${team.name}'s pick.`);
          }

          const [player] = await tx
            .select({ name: players.fullName })
            .from(players)
            .where(eq(players.id, choice.playerId));
          if (!player) throw new LeagueError("not_found", "No such player.");
          const [holder] = await tx
            .select({ name: fantasyTeams.name })
            .from(rosterPlayers)
            .innerJoin(fantasyTeams, eq(fantasyTeams.id, rosterPlayers.teamId))
            .where(
              and(
                eq(rosterPlayers.leagueId, leagueId),
                eq(rosterPlayers.playerId, choice.playerId),
              ),
            );
          if (holder) {
            throw new LeagueError("conflict", `${player.name} has already gone to ${holder.name}.`);
          }

          await writePick(tx, leagueId, {
            pick,
            round: roundOfPick(pick, teams.length),
            teamId: team.id,
            playerId: choice.playerId,
            auto: false,
            actorId: viewer.id,
            byCommissioner: !own,
            at,
          });
          await tx
            .update(drafts)
            .set({ deadline: afterSeconds(at, draft.pickSeconds) })
            .where(eq(drafts.leagueId, leagueId));
          await makeDuePicks(tx, league, at, at, viewer.id);
        },
      );
    },

    /**
     * Commissioner only, while paused. Takes the latest pick back: the player
     * is free again and that team is up, with its full time and with auto-pick
     * off so the pick is not simply made again.
     */
    async undoLastPick(viewer: Viewer, leagueId: number): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx) => {
        if ((await draftOf(tx, leagueId))?.status === "active") {
          throw new LeagueError("conflict", "Pause the draft before taking a pick back.");
        }
        const draft = await draftIn(tx, leagueId, "paused");
        const [last] = await tx
          .select()
          .from(draftPicks)
          .where(eq(draftPicks.leagueId, leagueId))
          .orderBy(desc(draftPicks.pick))
          .limit(1);
        if (!last) throw new LeagueError("conflict", "No pick has been made yet.");
        await tx
          .delete(draftPicks)
          .where(and(eq(draftPicks.leagueId, leagueId), eq(draftPicks.pick, last.pick)));
        const teams = (await turnsOf(tx, leagueId)).length;
        await pickTakenBack(tx, leagueId, roundOfPick(last.pick, teams), teams);
        await tx
          .delete(rosterPlayers)
          .where(
            and(eq(rosterPlayers.leagueId, leagueId), eq(rosterPlayers.playerId, last.playerId)),
          );
        await tx
          .update(draftTeams)
          .set({ autopick: false })
          .where(and(eq(draftTeams.leagueId, leagueId), eq(draftTeams.teamId, last.teamId)));
        await tx
          .update(drafts)
          .set({ pausedSecondsLeft: draft.pickSeconds })
          .where(eq(drafts.leagueId, leagueId));
      });
    },

    /**
     * Turns auto-pick on or off for a team: its owner, or the commissioner.
     * A team on the clock that turns it on picks at once.
     */
    async setAutopick(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      on: boolean,
    ): Promise<LeagueDraft> {
      return db.transaction(async (tx) => {
        const { league } = await lockTeamForChange(tx, leagueId, teamId, viewer);
        const at = now();
        await closeDueWeeks(tx, league, at);
        await draftIn(tx, leagueId, "setup", "active", "paused");
        await tx
          .update(draftTeams)
          .set({ autopick: on })
          .where(and(eq(draftTeams.leagueId, leagueId), eq(draftTeams.teamId, teamId)));
        await makeDuePicks(tx, league, at, undefined, viewer.id);
        const { myTeamId, isCommissioner } = await requireMember(tx, leagueId, viewer);
        return view(tx, league, myTeamId, isCommissioner);
      });
    },

    /** The viewer's own wish list. */
    async queue(viewer: Viewer, leagueId: number, teamId: number): Promise<DraftQueue> {
      const { league } = await requireMember(db, leagueId, viewer);
      const teams = await db
        .select({ id: fantasyTeams.id, ownerId: fantasyTeams.ownerId })
        .from(fantasyTeams)
        .where(eq(fantasyTeams.leagueId, leagueId));
      requireOwnTeam(teams, teamId, viewer);
      await settle(db, league, now());
      return queueOf(db, league, teamId);
    },

    /**
     * Replaces the viewer's wish list, most wanted first. Players already on
     * a roster are left out.
     */
    async setQueue(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      playerIds: readonly number[],
    ): Promise<DraftQueue> {
      return db.transaction(async (tx) => {
        // A wish list is its team's own, so nobody else is told it changed.
        const { league, teams } = await lockAsMember(tx, leagueId, viewer, { quietly: true });
        requireOwnTeam(teams, teamId, viewer);
        await leagueChanged(tx, leagueId, { teams: [teamId] });
        await closeDueWeeksQuietly(tx, league, now());
        await draftIn(tx, leagueId, "setup", "active", "paused");

        const wanted = [...new Set(playerIds)];
        if (wanted.length > MAX_QUEUE) {
          throw new LeagueError("conflict", `A draft queue holds at most ${MAX_QUEUE} players.`);
        }
        const known =
          wanted.length === 0
            ? []
            : await tx.select({ id: players.id }).from(players).where(inArray(players.id, wanted));
        if (known.length !== wanted.length) throw new LeagueError("not_found", "No such player.");
        const taken = new Set(
          (
            await tx
              .select({ playerId: rosterPlayers.playerId })
              .from(rosterPlayers)
              .where(eq(rosterPlayers.leagueId, leagueId))
          ).map((row) => row.playerId),
        );
        const free = wanted.filter((id) => !taken.has(id));

        await tx.delete(draftQueue).where(eq(draftQueue.teamId, teamId));
        if (free.length > 0) {
          await tx
            .insert(draftQueue)
            .values(
              free.map((playerId, index) => ({ leagueId, teamId, playerId, rank: index + 1 })),
            );
        }
        return queueOf(tx, league, teamId);
      });
    },

    /**
     * Commissioner only. Removes the draft. One that was stopped part way is
     * undone, the players it gave out free again; one that finished leaves
     * the rosters it made and only its record goes. Players a team kept stay
     * with it, and the ones released when the draft started stay free.
     */
    async remove(viewer: Viewer, leagueId: number): Promise<LeagueDraft> {
      return change(viewer, leagueId, "commissioner", async (tx) => {
        if ((await draftOf(tx, leagueId))?.status === "active") {
          throw new LeagueError("conflict", "Pause the draft before removing it.");
        }
        const draft = await draftIn(tx, leagueId, "setup", "paused", "done");
        if (draft.status === "paused") {
          const drafted = tx
            .select({ playerId: draftPicks.playerId })
            .from(draftPicks)
            .where(eq(draftPicks.leagueId, leagueId));
          await tx
            .delete(rosterPlayers)
            .where(
              and(eq(rosterPlayers.leagueId, leagueId), inArray(rosterPlayers.playerId, drafted)),
            );
        }
        await tx.delete(draftQueue).where(eq(draftQueue.leagueId, leagueId));
        await tx.delete(drafts).where(eq(drafts.leagueId, leagueId));
      });
    },
  };
}
