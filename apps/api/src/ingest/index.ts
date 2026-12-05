import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { jobRuns } from "../db/schema.ts";
import type { StatsProvider } from "../providers/types.ts";
import { type LastRunStore, startScheduler } from "./scheduler.ts";
import {
  type BoxScoreFailure,
  createLivePoll,
  sweepCorrections,
  syncReference,
  syncSchedule,
} from "./tasks.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface IngestionOptions {
  db: Db;
  provider: StatsProvider;
  livePollMs: number;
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
 * - the schedule from yesterday to a week ahead, every six hours
 * - scores and box scores of games in progress, every `livePollMs`
 * - finished games again for about a week, to catch stat corrections
 *
 * Only notable events are logged, so quiet polls stay quiet.
 */
export function startIngestion({ db, provider, livePollMs, log = console.log }: IngestionOptions) {
  const pollLiveGames = createLivePoll(db, provider);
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
    ],
  });
}
