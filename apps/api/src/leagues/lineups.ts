// Lineups: the games that count toward a team's score each week.
//
// One game per lineup slot counts. After a player's game is over, his team's
// manager may lock it into an empty slot the player fits, until that player's
// next game tips off or the week closes. A lock is final. Nobody sets a
// starting lineup beforehand; locking a game is what puts the player in it.
import { type ScoringRules, scoreStatLine } from "@tmmaculate/scoring";
import { and, asc, between, eq, inArray, notInArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type {
  GameInPlay,
  LeagueScores,
  LineupCandidate,
  LineupGame,
  LineupLock,
  LineupSlot,
  LineupSlots,
  LineupWeek,
  TeamLineup,
} from "../contract.ts";
import type { Db, Tx } from "../db/client.ts";
import {
  fantasyTeams,
  games,
  leaguePlayerPositions,
  type leagues,
  lineupLocks,
  playerGameStats,
  playerInjuries,
  players,
  rosterPlayers,
  teams,
  users,
} from "../db/schema.ts";
import {
  LeagueError,
  lockTeamForChange,
  noSuchTeam,
  requireMember,
  type Viewer,
} from "./access.ts";
import { closeDueWeeks, firstWeekOf, settle } from "./closing.ts";
import { ownPositions, positionLabel } from "./eligibility.ts";
import { HISTORY_GAMES, headingFor, recentGames, shareLeft } from "./pace.ts";
import { SLOT_NAMES, SLOT_ORDER, slotFits, toPositions } from "./positions.ts";
import { addDays, closesAt, currentWeek, lastDayOf } from "./weeks.ts";

type LeagueRow = typeof leagues.$inferSelect;

export interface NewLock {
  playerId: number;
  /** The game the manager saw, so that a newer one is never locked by mistake. */
  gameId: number;
  slot: LineupSlot;
}

const homeTeam = alias(teams, "home_team");
const awayTeam = alias(teams, "away_team");

const gameColumns = {
  id: games.id,
  day: games.gameDay,
  startsAt: games.startsAt,
  status: games.status,
  period: games.period,
  clock: games.clock,
  homeScore: games.homeScore,
  awayScore: games.awayScore,
  homeTeamId: games.homeTeamId,
  awayTeamId: games.awayTeamId,
  home: homeTeam.abbreviation,
  away: awayTeam.abbreviation,
};

interface GameRow {
  id: number;
  day: string;
  startsAt: Date;
  status: (typeof games.status.enumValues)[number];
  period: number | null;
  clock: string | null;
  homeScore: number | null;
  awayScore: number | null;
  homeTeamId: number;
  awayTeamId: number;
  home: string;
  away: string;
}

/** The game as the given NBA team's players see it. */
function fromSide(game: GameRow, nbaTeamId: number | null): LineupGame {
  const home = game.homeTeamId === nbaTeamId;
  return {
    id: game.id,
    day: game.day,
    startsAt: game.startsAt.toISOString(),
    opponent: home ? game.away : game.home,
    home,
  };
}

/** Where a game being played stands, as the given NBA team's players see it. */
function inPlay(game: GameRow, nbaTeamId: number | null, counts: boolean): GameInPlay {
  const home = game.homeTeamId === nbaTeamId;
  const started = game.status === "live";
  return {
    game: fromSide(game, nbaTeamId),
    period: started ? game.period : null,
    clock: started ? game.clock : null,
    score:
      started && game.homeScore !== null && game.awayScore !== null
        ? {
            own: home ? game.homeScore : game.awayScore,
            opponent: home ? game.awayScore : game.homeScore,
          }
        : null,
    counts,
  };
}

const hundredths = (points: number) => Math.round(points * 100);

/** Adds fantasy points up exactly, in hundredths. */
export const sumOf = (points: number[]) => points.reduce((sum, p) => sum + hundredths(p), 0) / 100;

export function weekInfo(league: LeagueRow, week: string, at: Date): LineupWeek {
  const closes = closesAt(week);
  return {
    start: week,
    end: lastDayOf(week),
    closesAt: closes.toISOString(),
    closed: at >= closes,
    previous: week > firstWeekOf(league) ? addDays(week, -7) : null,
    next: week < currentWeek(at) ? addDays(week, 7) : null,
  };
}

export interface TeamLock {
  teamId: number;
  slot: LineupSlot;
  lock: LineupLock;
}

/**
 * The league's locked games for a week with what each is worth, oldest first.
 * A closed week gives the points written down at its close; an open one is
 * scored from the stat lines as they stand.
 */
export async function locksOf(
  tx: Db | Tx,
  league: LeagueRow,
  week: string,
  teamId?: number,
): Promise<TeamLock[]> {
  const rows = await tx
    .select({
      teamId: lineupLocks.teamId,
      slot: lineupLocks.slot,
      auto: lineupLocks.auto,
      points: lineupLocks.points,
      playerId: players.id,
      playerName: players.fullName,
      position: positionLabel,
      nbaTeamId: players.teamId,
      nbaTeam: teams.abbreviation,
      playedFor: playerGameStats.teamId,
      stats: playerGameStats.stats,
      didNotPlay: playerGameStats.didNotPlay,
      game: gameColumns,
    })
    .from(lineupLocks)
    .innerJoin(players, eq(players.id, lineupLocks.playerId))
    .leftJoin(leaguePlayerPositions, ownPositions(lineupLocks.leagueId))
    .leftJoin(teams, eq(teams.id, players.teamId))
    .innerJoin(games, eq(games.id, lineupLocks.gameId))
    .innerJoin(homeTeam, eq(homeTeam.id, games.homeTeamId))
    .innerJoin(awayTeam, eq(awayTeam.id, games.awayTeamId))
    .leftJoin(
      playerGameStats,
      and(
        eq(playerGameStats.gameId, lineupLocks.gameId),
        eq(playerGameStats.playerId, lineupLocks.playerId),
      ),
    )
    .where(
      and(
        eq(lineupLocks.leagueId, league.id),
        eq(lineupLocks.week, week),
        teamId === undefined ? undefined : eq(lineupLocks.teamId, teamId),
      ),
    )
    .orderBy(asc(lineupLocks.id));
  return rows.map((row) => ({
    teamId: row.teamId,
    slot: row.slot,
    lock: {
      player: {
        id: row.playerId,
        name: row.playerName,
        positions: toPositions(row.position),
        nbaTeam: row.nbaTeam,
      },
      // The side he played on that night, which a later trade does not change.
      game: fromSide(row.game, row.playedFor ?? row.nbaTeamId),
      fantasyPoints:
        row.points !== null
          ? row.points / 100
          : row.stats && !row.didNotPlay
            ? scoreStatLine(row.stats, league.scoringRules as ScoringRules)
            : 0,
      auto: row.auto,
    },
  }));
}

/** Every slot of a lineup in order, with the game locked into it if there is one. */
export function slotsOf(
  league: LeagueRow,
  locks: { slot: LineupSlot; lock: LineupLock }[],
): { slot: LineupSlot; lock: LineupLock | null }[] {
  return SLOT_ORDER.flatMap((slot) => {
    const filled = locks.filter((lock) => lock.slot === slot).map(({ lock }) => lock);
    // A slot count lowered since then does not hide a game that was locked.
    const count = Math.max(league.lineupSlots[slot], filled.length);
    return Array.from({ length: count }, (_, index) => ({ slot, lock: filled[index] ?? null }));
  });
}

/** How many of each slot are still empty. */
export function openSlots(slots: LineupSlots, locks: { slot: LineupSlot }[]): LineupSlots {
  const open = { ...slots };
  for (const slot of SLOT_ORDER) {
    open[slot] = Math.max(0, open[slot] - locks.filter((lock) => lock.slot === slot).length);
  }
  return open;
}

export type LineupService = ReturnType<typeof createLineupService>;

export function createLineupService(db: Db, now: () => Date = () => new Date()) {
  /**
   * The team's players whose game is not locked this week, each with the game
   * he could be locked for, if there is one right now.
   */
  async function candidatesOf(
    tx: Db | Tx,
    league: LeagueRow,
    teamId: number,
    week: string,
    at: Date,
    locks: { slot: LineupSlot; lock: LineupLock }[],
  ): Promise<LineupCandidate[]> {
    const lockedIds = locks.map(({ lock }) => lock.player.id);
    const roster = await tx
      .select({
        id: players.id,
        name: players.fullName,
        position: positionLabel,
        nbaTeamId: players.teamId,
        nbaTeam: teams.abbreviation,
        injury: playerInjuries.status,
        acquiredAt: rosterPlayers.acquiredAt,
      })
      .from(rosterPlayers)
      .innerJoin(players, eq(players.id, rosterPlayers.playerId))
      .leftJoin(leaguePlayerPositions, ownPositions(rosterPlayers.leagueId))
      .leftJoin(teams, eq(teams.id, players.teamId))
      .leftJoin(playerInjuries, eq(playerInjuries.playerId, players.id))
      .where(
        and(
          eq(rosterPlayers.teamId, teamId),
          lockedIds.length > 0 ? notInArray(rosterPlayers.playerId, lockedIds) : undefined,
        ),
      );
    const nbaTeamIds = [...new Set(roster.flatMap((row) => row.nbaTeamId ?? []))];
    if (roster.length === 0) return [];

    // This week's games and the week after's, so that "his next game" is
    // found even when it falls after the week ends.
    const schedule: GameRow[] =
      nbaTeamIds.length === 0
        ? []
        : await tx
            .select(gameColumns)
            .from(games)
            .innerJoin(homeTeam, eq(homeTeam.id, games.homeTeamId))
            .innerJoin(awayTeam, eq(awayTeam.id, games.awayTeamId))
            .where(
              and(
                eq(games.stage, "regular"),
                notInArray(games.status, ["postponed", "cancelled"]),
                between(games.gameDay, week, addDays(week, 13)),
                or(inArray(games.homeTeamId, nbaTeamIds), inArray(games.awayTeamId, nbaTeamIds)),
              ),
            )
            .orderBy(asc(games.startsAt));

    const latest = new Map<number, GameRow>();
    const next = new Map<number, GameRow>();
    for (const game of schedule) {
      for (const side of [game.homeTeamId, game.awayTeamId]) {
        if (game.startsAt <= at) latest.set(side, game);
        else if (!next.has(side)) next.set(side, game);
      }
    }

    const latestIds = [...new Set([...latest.values()].map((game) => game.id))];
    const lines =
      latestIds.length === 0
        ? []
        : await tx
            .select({
              gameId: playerGameStats.gameId,
              playerId: playerGameStats.playerId,
              didNotPlay: playerGameStats.didNotPlay,
              minutes: playerGameStats.minutes,
              stats: playerGameStats.stats,
            })
            .from(playerGameStats)
            .where(
              and(
                inArray(playerGameStats.gameId, latestIds),
                inArray(
                  playerGameStats.playerId,
                  roster.map((row) => row.id),
                ),
              ),
            );
    const lineOf = new Map(lines.map((line) => [`${line.gameId}:${line.playerId}`, line]));
    const rules = league.scoringRules as ScoringRules;

    /** The game a player is in right now, if it is this team's and he has been on the floor. */
    const liveGame = (row: (typeof roster)[number]) => {
      const game = row.nbaTeamId === null ? undefined : latest.get(row.nbaTeamId);
      if (game?.status !== "live" || game.day > lastDayOf(week)) return null;
      if (row.acquiredAt > game.startsAt) return null;
      const line = lineOf.get(`${game.id}:${row.id}`);
      return line && !line.didNotPlay ? { game, stats: line.stats, minutes: line.minutes } : null;
    };
    // What each of them usually does, to say what his game is heading for.
    const usual = await recentGames(
      tx,
      rules,
      roster.filter((row) => liveGame(row) !== null).map((row) => row.id),
    );

    const closes = closesAt(week);
    const lastDay = lastDayOf(week);
    const open = openSlots(league.lineupSlots, locks);

    const candidates = roster.map((row): LineupCandidate => {
      const positions = toPositions(row.position);
      const mine = row.nbaTeamId === null ? undefined : latest.get(row.nbaTeamId);
      const upcoming = row.nbaTeamId === null ? undefined : next.get(row.nbaTeamId);
      const candidate: LineupCandidate = {
        player: {
          id: row.id,
          name: row.name,
          positions,
          nbaTeam: row.nbaTeam,
          injury: row.injury,
        },
        state: "waiting",
        game: null,
        inPlay: null,
        live: null,
        lockUntil: null,
        openSlots: [],
        nextGame: upcoming ? fromSide(upcoming, row.nbaTeamId) : null,
      };
      // Nothing played yet this week, or his latest game belongs to the next one.
      if (!mine || mine.day > lastDay) return candidate;
      if (mine.status !== "final") {
        const live = liveGame(row);
        const now = inPlay(mine, row.nbaTeamId, row.acquiredAt <= mine.startsAt);
        if (!live) return { ...candidate, state: "live", inPlay: now };
        const endings = headingFor(
          live.stats,
          (usual.get(row.id) ?? [])
            .filter((game) => game.played)
            .slice(0, HISTORY_GAMES)
            .map((game) => game.stats),
          shareLeft(live.game, at),
          rules,
        );
        return {
          ...candidate,
          state: "live",
          inPlay: now,
          live: {
            game: now.game,
            minutes: live.minutes,
            stats: live.stats,
            fantasyPoints: scoreStatLine(live.stats, rules),
            projected: Math.round((sumOf(endings) / endings.length) * 10) / 10,
          },
        };
      }
      // A game from before he joined this team is not this team's to lock.
      if (row.acquiredAt > mine.startsAt) return candidate;
      const line = lineOf.get(`${mine.id}:${row.id}`);
      if (!line || line.didNotPlay) return { ...candidate, state: "sat" };
      const until = upcoming && upcoming.startsAt < closes ? upcoming.startsAt : closes;
      return {
        ...candidate,
        state: "lockable",
        game: {
          ...fromSide(mine, row.nbaTeamId),
          fantasyPoints: scoreStatLine(line.stats, rules),
        },
        lockUntil: until.toISOString(),
        openSlots: SLOT_ORDER.filter((slot) => open[slot] > 0 && slotFits(slot, positions)),
      };
    });

    const rank = { lockable: 0, live: 1, waiting: 2, sat: 3 };
    return candidates.sort(
      (a, b) =>
        rank[a.state] - rank[b.state] ||
        (b.game?.fantasyPoints ?? 0) - (a.game?.fantasyPoints ?? 0) ||
        (b.live?.projected ?? 0) - (a.live?.projected ?? 0) ||
        a.player.name.localeCompare(b.player.name),
    );
  }

  async function view(
    tx: Db | Tx,
    league: LeagueRow,
    teamId: number,
    week: string,
    viewer: Viewer,
  ): Promise<TeamLineup> {
    const [team] = await tx
      .select({
        id: fantasyTeams.id,
        name: fantasyTeams.name,
        ownerId: users.id,
        ownerName: users.name,
      })
      .from(fantasyTeams)
      .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
      .where(and(eq(fantasyTeams.id, teamId), eq(fantasyTeams.leagueId, league.id)));
    if (!team) throw noSuchTeam();

    const at = now();
    const info = weekInfo(league, week, at);
    const locks = await locksOf(tx, league, week, teamId);
    return {
      team: {
        id: team.id,
        leagueId: league.id,
        name: team.name,
        owner: { id: team.ownerId, name: team.ownerName },
      },
      canEdit:
        league.endedAt === null &&
        (team.ownerId === viewer.id || league.commissionerId === viewer.id),
      week: info,
      slots: slotsOf(league, locks),
      total: sumOf(locks.map(({ lock }) => lock.fantasyPoints)),
      candidates: info.closed ? [] : await candidatesOf(tx, league, teamId, week, at, locks),
    };
  }

  return {
    /** A team's lineup for a week (the current one unless told), for anyone in the league. */
    async lineup(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      week?: string,
    ): Promise<TeamLineup> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      return view(db, league, teamId, week ?? currentWeek(now()), viewer);
    },

    /**
     * Locks a player's latest game into a slot of this week's lineup. The
     * team's owner does it, or the commissioner for any team. It cannot be
     * undone.
     */
    async lock(
      viewer: Viewer,
      leagueId: number,
      teamId: number,
      input: NewLock,
    ): Promise<TeamLineup> {
      return db.transaction(async (tx) => {
        const { league, byCommissioner } = await lockTeamForChange(tx, leagueId, teamId, viewer);
        const at = now();
        await closeDueWeeks(tx, league, at);
        const week = currentWeek(at);

        const [player] = await tx
          .select({ name: players.fullName })
          .from(players)
          .where(eq(players.id, input.playerId));
        if (!player) throw new LeagueError("not_found", "No such player.");

        const locks = await locksOf(tx, league, week, teamId);
        if (locks.some(({ lock }) => lock.player.id === input.playerId)) {
          throw new LeagueError("conflict", `${player.name} is already in this week's lineup.`);
        }
        const candidates = await candidatesOf(tx, league, teamId, week, at, locks);
        const candidate = candidates.find((c) => c.player.id === input.playerId);
        if (!candidate) throw new LeagueError("not_found", "That player is not on this team.");

        if (candidate.state === "live") {
          throw new LeagueError(
            "conflict",
            `${player.name} is playing right now. Lock the game once it is over.`,
          );
        }
        if (candidate.game?.id !== input.gameId) {
          throw new LeagueError(
            "conflict",
            candidate.game
              ? `${player.name} has played again since. Look at his latest game before locking it.`
              : `${player.name} has no game that can be locked right now.`,
          );
        }
        if (!slotFits(input.slot, candidate.player.positions)) {
          throw new LeagueError(
            "conflict",
            `${player.name} does not fit a ${SLOT_NAMES[input.slot]} slot.`,
          );
        }
        if (!candidate.openSlots.includes(input.slot)) {
          throw new LeagueError(
            "conflict",
            `This week's ${SLOT_NAMES[input.slot]} slots are all taken.`,
          );
        }

        await tx.insert(lineupLocks).values({
          leagueId,
          teamId,
          week,
          slot: input.slot,
          playerId: input.playerId,
          gameId: input.gameId,
          actorId: viewer.id,
          byCommissioner,
        });
        return view(tx, league, teamId, week, viewer);
      });
    },

    /** Every team's total for a week, best first. */
    async scores(viewer: Viewer, leagueId: number, week?: string): Promise<LeagueScores> {
      const { league } = await requireMember(db, leagueId, viewer);
      await settle(db, league, now());
      const at = now();
      const shown = week ?? currentWeek(at);
      const [members, locks] = await Promise.all([
        db
          .select({
            id: fantasyTeams.id,
            name: fantasyTeams.name,
            ownerId: users.id,
            ownerName: users.name,
          })
          .from(fantasyTeams)
          .innerJoin(users, eq(users.id, fantasyTeams.ownerId))
          .where(eq(fantasyTeams.leagueId, leagueId)),
        locksOf(db, league, shown),
      ]);
      const size = SLOT_ORDER.reduce((sum, slot) => sum + league.lineupSlots[slot], 0);
      return {
        week: weekInfo(league, shown, at),
        teams: members
          .map((team) => {
            const mine = locks.filter((lock) => lock.teamId === team.id);
            return {
              id: team.id,
              name: team.name,
              owner: { id: team.ownerId, name: team.ownerName },
              total: sumOf(mine.map(({ lock }) => lock.fantasyPoints)),
              locked: mine.length,
              slots: Math.max(size, mine.length),
            };
          })
          .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
      };
    },
  };
}
