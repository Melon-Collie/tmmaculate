import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { jobRuns } from "../db/schema.ts";
import type { StatsProvider } from "../providers/types.ts";
import { type LastRunStore, startScheduler } from "./scheduler.ts";
import { syncInjuries } from "./sync.ts";
import {
  type BoxScoreFailure,
  createCatchUp,
  createLivePoll,
  sweepCorrections,
  syncReference,
  syncSchedule,
} from "./tasks.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** "2026-27" for the season that ends in 2027. */
const seasonLabel = (year: number) => `${year - 1}-${String(year % 100).padStart(2, "0")}`;

export interface IngestionOptions {
  db: Db;
  provider: StatsProvider;
  livePollMs: number;
  /** How many seasons before the current one to load and keep. */
  pastSeasons: number;
  log?: (message: string) => void;
}

function lastRunsIn(db: Db): LastRunStore {
  return {
    async load(name) {
      const [row] = await db.select().from(jobRuns).where(eq(jobRuns.name, name));
      return row?.lastSuccessAt ?? null;
    },
    async save(name, at) {
      await db
        .insert(jobRuns)
        .values({ name, lastSuccessAt: at })
        .onConflictDoUpdate({ target: jobRuns.name, set: { lastSuccessAt: at } });
    },
  };
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Keeps NBA data current for as long as the process runs:
 *
 * - teams and rosters, daily
 * - the schedule from yesterday to two weeks ahead, every six hours
 * - scores and box scores of games in progress, every `livePollMs`
 * - finished games again for about a week, to catch stat corrections
 * - the injury report, every fifteen minutes, if the provider has one
 * - the rest of the season: its whole schedule and every earlier box score,
 *   a few requests at a time until there is nothing left to fetch
 * - the same for the regular seasons before it, as many as `pastSeasons`,
 *   which players' averages over several seasons are worked out from
 *
 * Only notable events are logged, so quiet polls stay quiet.
 */
export function startIngestion({
  db,
  provider,
  livePollMs,
  pastSeasons,
  log = console.log,
}: IngestionOptions) {
  const pollLiveGames = createLivePoll(db, provider);
  const catchUp = createCatchUp(db, provider, { pastSeasons });
  /** The seasons whose schedule is being loaded, by the year they end in. */
  const loadingSchedule = new Set<number>();
  let backfilled = 0;
  const tag = `[ingest:${provider.id}]`;

  const logFailures = (failures: BoxScoreFailure[]) => {
    for (const { gameId, error } of failures) {
      log(`${tag} box score for game ${gameId} failed: ${message(error)}`);
    }
  };

  return startScheduler({
    lastRuns: lastRunsIn(db),
    onError: (job, error, retryInMs) => {
      log(
        `${tag} ${job.name} failed, retrying in ${Math.round(retryInMs / 1000)}s: ${message(error)}`,
      );
    },
    jobs: [
      {
        name: `${provider.id}:reference`,
        everyMs: 24 * HOUR,
        persist: true,
        async run() {
          const { teams, players } = await syncReference(db, provider);
          log(
            `${tag} teams: ${teams.created} new, ${teams.updated} updated; ` +
              `players: ${players.created} new, ${players.updated} updated, ${players.released} released`,
          );
        },
      },
      {
        name: `${provider.id}:schedule`,
        everyMs: 6 * HOUR,
        persist: true,
        async run() {
          const result = await syncSchedule(db, provider, new Date());
          log(
            `${tag} schedule: ${result.games} games over ${result.days} days ` +
              `(${result.created} new, ${result.updated} updated)`,
          );
        },
      },
      ...(provider.getInjuries
        ? [
            {
              name: `${provider.id}:injuries`,
              everyMs: 15 * MINUTE,
              async run() {
                const result = await syncInjuries(db, provider);
                if (result.created + result.updated + result.cleared > 0) {
                  log(
                    `${tag} injuries: ${result.listed} listed ` +
                      `(${result.created} new, ${result.updated} updated, ${result.cleared} cleared)`,
                  );
                }
              },
            },
          ]
        : []),
      {
        name: `${provider.id}:live`,
        everyMs: livePollMs,
        async run() {
          const result = await pollLiveGames(new Date());
          logFailures(result.failures);
          if (result.corrections > 0) {
            log(`${tag} live: ${result.corrections} stat corrections recorded`);
          }
        },
      },
      {
        name: `${provider.id}:corrections`,
        everyMs: HOUR,
        async run() {
          const result = await sweepCorrections(db, provider, new Date());
          logFailures(result.failures);
          if (result.checked > 0) {
            log(
              `${tag} rechecked ${result.checked} finished games: ${result.corrections} stat corrections`,
            );
          }
        },
      },
      {
        // Last, so that on a first start it begins after everything above.
        name: `${provider.id}:catch-up`,
        everyMs: 15 * SECOND,
        async run() {
          const result = await catchUp(new Date());
          logFailures(result.failures);
          const schedules = [
            { season: result.season, days: result.scheduleDays, done: result.scheduleComplete },
            ...result.earlier.map((one) => ({
              season: one.season,
              days: one.scheduleDays,
              done: one.scheduleComplete,
            })),
          ];
          for (const { season, days, done } of schedules) {
            if (days > 0 && !loadingSchedule.has(season.year)) {
              loadingSchedule.add(season.year);
              log(
                `${tag} loading the ${seasonLabel(season.year)} schedule, ` +
                  `${season.startDay} to ${season.endDay}`,
              );
            }
            if (done && loadingSchedule.delete(season.year)) {
              log(`${tag} the ${seasonLabel(season.year)} schedule is loaded`);
            }
          }
          const allLoaded =
            result.scheduleComplete &&
            result.earlier.length >= pastSeasons &&
            result.earlier.every((one) => one.scheduleComplete);
          if (result.staleDays > 0) {
            log(`${tag} refreshed ${result.staleDays} past days with games that never started`);
          }
          backfilled += result.boxScores;
          if (backfilled > 0 && allLoaded && result.boxScoresLeft === 0) {
            log(`${tag} backfilled ${backfilled} earlier box scores`);
            backfilled = 0;
          }
        },
      },
    ],
  });
}
