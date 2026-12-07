// Copies data from a stats provider into our tables.
//
// Every function here is safe to run again at any time: a second run with
// unchanged provider data writes nothing. Each makes its provider requests
// first and then applies the result in one transaction, so a failed request
// or a bad response leaves the database as it was.
import { NBA_STAT_KEYS, type StatLine } from "@tmmaculate/scoring";
import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import {
  gameExternalIds,
  games,
  playerExternalIds,
  playerGameStats,
  playerInjuries,
  players,
  type StatLineSnapshot,
  statCorrections,
  teamExternalIds,
  teams,
} from "../db/schema.ts";
import { statsChanged } from "../live/signal.ts";
import type { GameStatus, StatsProvider } from "../providers/types.ts";

/** The provider's data cannot be applied as it stands. Nothing was written. */
export class SyncError extends Error {
  override readonly name = "SyncError";
}

export interface SyncCounts {
  created: number;
  updated: number;
}

/** The fields of `next` whose values differ from `current`, or null if none do. */
function changes<T extends object>(current: T, next: Partial<T>): Partial<T> | null {
  const changed: Partial<T> = {};
  let any = false;
  for (const key of Object.keys(next) as (keyof T)[]) {
    const a = current[key];
    const b = next[key];
    const same = a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
    if (!same) {
      changed[key] = b;
      any = true;
    }
  }
  return any ? changed : null;
}

/** The id of the row an `insert ... returning` just created. */
function insertedId(rows: { id: number }[]): number {
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("Insert returned no row");
  return id;
}

async function teamIdsByRef(tx: Db | Tx, providerId: string): Promise<Map<string, number>> {
  const rows = await tx
    .select({ ref: teamExternalIds.externalId, id: teamExternalIds.teamId })
    .from(teamExternalIds)
    .where(eq(teamExternalIds.provider, providerId));
  return new Map(rows.map((row) => [row.ref, row.id]));
}

function requireTeam(teamIds: Map<string, number>, ref: string, providerId: string): number {
  const id = teamIds.get(ref);
  if (id === undefined) {
    throw new SyncError(`Unknown ${providerId} team "${ref}". Sync teams first.`);
  }
  return id;
}

/**
 * Creates or updates every team the provider lists. A team this provider has
 * not been mapped to yet is matched to an existing team by name ("Celtics"),
 * so a second provider attaches to the same rows instead of duplicating them.
 */
export async function syncTeams(db: Db, provider: StatsProvider): Promise<SyncCounts> {
  const incoming = await provider.getTeams();
  const counts = { created: 0, updated: 0 };

  await db.transaction(async (tx) => {
    const mapped = await teamIdsByRef(tx, provider.id);

    for (const team of incoming) {
      const next = { abbreviation: team.abbreviation, location: team.location, name: team.name };
      const mappedId = mapped.get(team.ref);

      if (mappedId !== undefined) {
        const [current] = await tx.select().from(teams).where(eq(teams.id, mappedId));
        const changed = current && changes(current, next);
        if (changed) {
          await tx
            .update(teams)
            .set({ ...changed, updatedAt: new Date() })
            .where(eq(teams.id, mappedId));
          counts.updated++;
        }
        continue;
      }

      const [sameName] = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.name, team.name));
      let teamId = sameName?.id;
      if (teamId === undefined) {
        teamId = insertedId(await tx.insert(teams).values(next).returning({ id: teams.id }));
        counts.created++;
      }
      await tx
        .insert(teamExternalIds)
        .values({ provider: provider.id, externalId: team.ref, teamId });
    }
  });

  return counts;
}

/**
 * Creates or updates every player on every team's roster, and clears the team
 * of any player this provider knows who is no longer on a roster.
 *
 * A player the provider has not been mapped to yet is always created as a new
 * player. Matching one provider's players to another's is not implemented.
 */
export async function syncRosters(
  db: Db,
  provider: StatsProvider,
): Promise<SyncCounts & { released: number }> {
  const teamIds = await teamIdsByRef(db, provider.id);
  if (teamIds.size === 0) {
    throw new SyncError(`No ${provider.id} teams are known. Sync teams first.`);
  }

  // Fetch everything before writing anything: releasing players is only safe
  // when every roster is known.
  const rosters: { teamId: number; players: Awaited<ReturnType<StatsProvider["getRoster"]>> }[] =
    [];
  for (const [ref, teamId] of teamIds) {
    const roster = await provider.getRoster(ref);
    if (roster.length === 0) {
      throw new SyncError(`${provider.id} returned an empty roster for team "${ref}".`);
    }
    rosters.push({ teamId, players: roster });
  }

  const counts = { created: 0, updated: 0, released: 0 };

  await db.transaction(async (tx) => {
    const mappedRows = await tx
      .select({ ref: playerExternalIds.externalId, id: playerExternalIds.playerId })
      .from(playerExternalIds)
      .where(eq(playerExternalIds.provider, provider.id));
    const mapped = new Map(mappedRows.map((row) => [row.ref, row.id]));
    const onARoster: number[] = [];

    for (const { teamId, players: roster } of rosters) {
      for (const player of roster) {
        const next = {
          fullName: player.fullName,
          teamId,
          position: player.position,
          jersey: player.jersey,
          birthDate: player.birthDate,
          // Only what the provider knows: one that says nothing leaves what is there.
          ...(player.draft ? { draftYear: player.draft.year, draftPick: player.draft.pick } : {}),
        };
        const mappedId = mapped.get(player.ref);

        if (mappedId === undefined) {
          const playerId = insertedId(
            await tx.insert(players).values(next).returning({ id: players.id }),
          );
          await tx
            .insert(playerExternalIds)
            .values({ provider: provider.id, externalId: player.ref, playerId });
          mapped.set(player.ref, playerId);
          onARoster.push(playerId);
          counts.created++;
          continue;
        }

        onARoster.push(mappedId);
        const [current] = await tx.select().from(players).where(eq(players.id, mappedId));
        const changed = current && changes(current, next);
        if (changed) {
          await tx
            .update(players)
            .set({ ...changed, updatedAt: new Date() })
            .where(eq(players.id, mappedId));
          counts.updated++;
        }
      }
    }

    const released = await tx
      .update(players)
      .set({ teamId: null, updatedAt: new Date() })
      .where(
        and(
          isNotNull(players.teamId),
          inArray(players.id, [...mapped.values()]),
          notInArray(players.id, onARoster),
        ),
      )
      .returning({ id: players.id });
    counts.released = released.length;
  });

  return counts;
}

export interface SyncedGame {
  id: number;
  status: GameStatus;
}

export interface GamesSyncResult extends SyncCounts {
  games: SyncedGame[];
  /** Games left out because a team in them is not one of the league's teams. */
  skipped: number;
}

/**
 * Creates or updates the games on one league game day (`YYYY-MM-DD`, US
 * Eastern), and returns them so the caller can decide which box scores to fetch.
 *
 * A game against a team we do not have is skipped, not refused: preseason
 * has games against clubs from other leagues, and one of those must not stop
 * the rest of the day from syncing.
 */
export async function syncGames(
  db: Db,
  provider: StatsProvider,
  day: string,
): Promise<GamesSyncResult> {
  const incoming = await provider.getGames(day);
  const result: GamesSyncResult = { created: 0, updated: 0, games: [], skipped: 0 };

  await db.transaction(async (tx) => {
    const teamIds = await teamIdsByRef(tx, provider.id);
    if (teamIds.size === 0 && incoming.length > 0) {
      throw new SyncError(`No ${provider.id} teams are known. Sync teams first.`);
    }

    for (const game of incoming) {
      const homeTeamId = teamIds.get(game.homeTeamRef);
      const awayTeamId = teamIds.get(game.awayTeamRef);
      if (homeTeamId === undefined || awayTeamId === undefined) {
        result.skipped++;
        continue;
      }
      const next = {
        season: game.season,
        stage: game.stage,
        gameDay: day,
        startsAt: new Date(game.startsAt),
        status: game.status,
        homeTeamId,
        awayTeamId,
        homeScore: game.homeScore,
        awayScore: game.awayScore,
        period: game.period,
        clock: game.clock,
      };

      const [mapping] = await tx
        .select({ id: gameExternalIds.gameId })
        .from(gameExternalIds)
        .where(
          and(eq(gameExternalIds.provider, provider.id), eq(gameExternalIds.externalId, game.ref)),
        );

      if (!mapping) {
        const gameId = insertedId(await tx.insert(games).values(next).returning({ id: games.id }));
        await tx
          .insert(gameExternalIds)
          .values({ provider: provider.id, externalId: game.ref, gameId });
        result.created++;
        result.games.push({ id: gameId, status: game.status });
        continue;
      }

      const [current] = await tx.select().from(games).where(eq(games.id, mapping.id));
      const changed = current && changes(current, next);
      if (changed) {
        await tx
          .update(games)
          .set({ ...changed, updatedAt: new Date() })
          .where(eq(games.id, mapping.id));
        result.updated++;
      }
      result.games.push({ id: mapping.id, status: game.status });
    }
    // A game that was added, moved, started or ended shows on open pages.
    if (result.created + result.updated > 0) await statsChanged(tx);
  });

  return result;
}

function sameStats(a: StatLine, b: StatLine): boolean {
  return NBA_STAT_KEYS.every((key) => a[key] === b[key]);
}

function sameLine(a: StatLineSnapshot, b: StatLineSnapshot): boolean {
  return (
    a.teamId === b.teamId &&
    a.starter === b.starter &&
    a.didNotPlay === b.didNotPlay &&
    a.minutes === b.minutes &&
    sameStats(a.stats, b.stats)
  );
}

export interface BoxScoreSyncResult {
  status: GameStatus;
  /** Stat lines in the provider's box score. */
  lines: number;
  /** Lines that were new or different from what was stored. */
  changed: number;
  /** Changed lines that had already been stored as final. */
  corrections: number;
}

/**
 * Stores every player's stat line for one game.
 *
 * Lines are overwritten freely while a game is live. Once a line has been
 * stored from a final box score, any later change to it is also recorded in
 * `stat_corrections` with the values before and after.
 *
 * A player in the box score that this provider has not been mapped to yet
 * is created with just a name, so their stat line is never dropped. In a
 * recent game that is someone signed since the last roster sync, and they are
 * put on the team they played for. In an old game it is someone who has since
 * left the league, and they are left without a team.
 *
 * A line the provider later removes from a box score stays stored as it
 * last was. That happens: a player listed as inactive when the game starts
 * can be gone from the box score by the time it ends. When the game is final
 * such a line is marked final with the rest, or the live poll would wait for
 * it for good.
 */
/** A player first seen in a game this recent is assumed to still be on that team. */
const STILL_ON_TEAM_MS = 2 * 24 * 60 * 60 * 1000;

export async function syncBoxScore(
  db: Db,
  provider: StatsProvider,
  gameId: number,
  now: Date = new Date(),
): Promise<BoxScoreSyncResult> {
  const [mapping] = await db
    .select({ ref: gameExternalIds.externalId })
    .from(gameExternalIds)
    .where(and(eq(gameExternalIds.provider, provider.id), eq(gameExternalIds.gameId, gameId)));
  if (!mapping) {
    throw new SyncError(`Game ${gameId} is not known to ${provider.id}.`);
  }

  const box = await provider.getBoxScore(mapping.ref);
  const isFinal = box.status === "final";
  const result: BoxScoreSyncResult = {
    status: box.status,
    lines: box.players.length,
    changed: 0,
    corrections: 0,
  };

  await db.transaction(async (tx) => {
    // Lock the game so two syncs of the same game cannot interleave.
    const [game] = await tx.select().from(games).where(eq(games.id, gameId)).for("update");
    if (!game) throw new SyncError(`Game ${gameId} does not exist.`);

    await tx
      .update(games)
      .set({
        boxScoreSyncedAt: now,
        ...(game.status !== box.status ? { status: box.status, updatedAt: now } : {}),
      })
      .where(eq(games.id, gameId));
    if (game.status !== box.status) await statsChanged(tx);
    if (box.players.length === 0) return;
    const recent = now.getTime() - game.startsAt.getTime() < STILL_ON_TEAM_MS;

    const teamIds = await teamIdsByRef(tx, provider.id);
    const mappedRows = await tx
      .select({ ref: playerExternalIds.externalId, id: playerExternalIds.playerId })
      .from(playerExternalIds)
      .where(
        and(
          eq(playerExternalIds.provider, provider.id),
          inArray(
            playerExternalIds.externalId,
            box.players.map((line) => line.playerRef),
          ),
        ),
      );
    const playerIds = new Map(mappedRows.map((row) => [row.ref, row.id]));

    const storedRows = await tx
      .select()
      .from(playerGameStats)
      .where(eq(playerGameStats.gameId, gameId));
    const stored = new Map(storedRows.map((row) => [row.playerId, row]));

    for (const line of box.players) {
      const teamId = requireTeam(teamIds, line.teamRef, provider.id);

      let playerId = playerIds.get(line.playerRef);
      if (playerId === undefined) {
        playerId = insertedId(
          await tx
            .insert(players)
            .values({ fullName: line.playerName, teamId: recent ? teamId : null })
            .returning({ id: players.id }),
        );
        await tx
          .insert(playerExternalIds)
          .values({ provider: provider.id, externalId: line.playerRef, playerId });
        playerIds.set(line.playerRef, playerId);
      }

      const next: StatLineSnapshot = {
        teamId,
        starter: line.starter,
        didNotPlay: line.didNotPlay,
        minutes: line.minutes,
        stats: line.stats,
      };
      const previous = stored.get(playerId);

      if (!previous) {
        await tx
          .insert(playerGameStats)
          .values({ gameId, playerId, ...next, isFinal, sourceProvider: provider.id });
        result.changed++;
        continue;
      }

      const contentChanged = !sameLine(previous, next);
      if (!contentChanged && previous.isFinal === isFinal) continue;

      await tx
        .update(playerGameStats)
        .set({ ...next, isFinal, sourceProvider: provider.id, updatedAt: new Date() })
        .where(and(eq(playerGameStats.gameId, gameId), eq(playerGameStats.playerId, playerId)));

      if (contentChanged) {
        result.changed++;
        if (previous.isFinal) {
          await tx.insert(statCorrections).values({
            gameId,
            playerId,
            previous: {
              teamId: previous.teamId,
              starter: previous.starter,
              didNotPlay: previous.didNotPlay,
              minutes: previous.minutes,
              stats: previous.stats,
            },
            current: next,
            sourceProvider: provider.id,
          });
          result.corrections++;
        }
      }
    }

    if (isFinal) {
      const listed = new Set(box.players.map((line) => playerIds.get(line.playerRef)));
      const gone = storedRows
        .filter((row) => !row.isFinal && !listed.has(row.playerId))
        .map((row) => row.playerId);
      if (gone.length > 0) {
        await tx
          .update(playerGameStats)
          .set({ isFinal: true, updatedAt: new Date() })
          .where(and(eq(playerGameStats.gameId, gameId), inArray(playerGameStats.playerId, gone)));
      }
    }
    // Scores moved: the pages showing them load them again.
    if (result.changed > 0) await statsChanged(tx);
  });

  return result;
}

export interface InjurySyncResult {
  /** Players on the provider's report. */
  listed: number;
  created: number;
  updated: number;
  /** Players who were on the report before and are not any more. */
  cleared: number;
  /** Listed players we could not tie to one of ours; nothing is stored for them. */
  unmatched: number;
}

/**
 * Makes `player_injuries` match the provider's injury report: adds and updates
 * the players on it, and removes the ones this provider reported before and
 * no longer does.
 *
 * A listed player the provider gives no id for is looked up by name on their
 * team. One who still cannot be identified (or is not in `players` yet) is
 * counted as unmatched and picked up by a later run, after a roster sync.
 */
export async function syncInjuries(db: Db, provider: StatsProvider): Promise<InjurySyncResult> {
  if (!provider.getInjuries) {
    throw new SyncError(`${provider.id} does not have an injury report.`);
  }
  const incoming = await provider.getInjuries();
  const result: InjurySyncResult = {
    listed: incoming.length,
    created: 0,
    updated: 0,
    cleared: 0,
    unmatched: 0,
  };

  await db.transaction(async (tx) => {
    const teamIds = await teamIdsByRef(tx, provider.id);
    const mappedRows = await tx
      .select({ ref: playerExternalIds.externalId, id: playerExternalIds.playerId })
      .from(playerExternalIds)
      .where(eq(playerExternalIds.provider, provider.id));
    const playerIds = new Map(mappedRows.map((row) => [row.ref, row.id]));

    const onReport = new Map<
      number,
      Omit<typeof playerInjuries.$inferSelect, "playerId" | "updatedAt">
    >();
    for (const injury of incoming) {
      let playerId = injury.playerRef === null ? undefined : playerIds.get(injury.playerRef);
      const teamId = teamIds.get(injury.teamRef);
      if (injury.playerRef === null && teamId !== undefined) {
        const sameName = await tx
          .select({ id: players.id })
          .from(players)
          .where(and(eq(players.teamId, teamId), eq(players.fullName, injury.playerName)));
        if (sameName.length === 1) playerId = sameName[0]?.id;
      }
      if (playerId === undefined) {
        result.unmatched++;
        continue;
      }
      onReport.set(playerId, {
        status: injury.status,
        rawStatus: injury.rawStatus,
        comment: injury.comment,
        expectedReturn: injury.expectedReturn,
        reportedAt: injury.updatedAt === null ? null : new Date(injury.updatedAt),
        sourceProvider: provider.id,
      });
    }

    const storedRows = await tx.select().from(playerInjuries);
    const stored = new Map(storedRows.map((row) => [row.playerId, row]));

    for (const [playerId, next] of onReport) {
      const current = stored.get(playerId);
      if (!current) {
        await tx.insert(playerInjuries).values({ playerId, ...next });
        result.created++;
        continue;
      }
      const changed = changes(current, next);
      if (changed) {
        await tx
          .update(playerInjuries)
          .set({ ...changed, updatedAt: new Date() })
          .where(eq(playerInjuries.playerId, playerId));
        result.updated++;
      }
    }

    const recovered = storedRows
      .filter((row) => row.sourceProvider === provider.id && !onReport.has(row.playerId))
      .map((row) => row.playerId);
    if (recovered.length > 0) {
      await tx.delete(playerInjuries).where(inArray(playerInjuries.playerId, recovered));
    }
    result.cleared = recovered.length;
  });

  return result;
}
