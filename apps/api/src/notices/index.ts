import type { createDb } from "../db/client.ts";
import type { Mailer } from "../email/mailer.ts";
import { startScheduler } from "../ingest/scheduler.ts";
import { settleDueLeagues } from "../leagues/sweep.ts";
import { createDelivery } from "./delivery.ts";
import { NOTICE_CHANNEL } from "./notices.ts";

export * from "./delivery.ts";
export * from "./notices.ts";

const MINUTE = 60 * 1000;

export interface NoticeOptions {
  database: Pick<ReturnType<typeof createDb>, "db" | "listen">;
  mailer: Mailer | null;
  appUrl: string;
  log?: (line: string) => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * What happens with nobody there. Every minute the leagues with something
 * due are settled (leagues/sweep.ts), and the notices that wait are sent:
 * at once when one is written, and again every minute for the ones that
 * failed or were written while nothing was listening.
 */
export async function startNotices({ database, mailer, appUrl, log = console.log }: NoticeOptions) {
  const { db } = database;
  const delivery = createDelivery({ db, mailer, appUrl, logError: log });

  // One run at a time; a notice written during a run is picked up by one more.
  let running: Promise<void> | null = null;
  let again = false;
  function deliver(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await delivery.deliverDue();
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  try {
    await database.listen(NOTICE_CHANNEL, () => {
      deliver().catch((error: unknown) => log(`Notices: sending failed: ${message(error)}`));
    });
  } catch (error) {
    // The timer below still sends them, up to a minute late.
    log(`Notices: cannot listen for new ones: ${message(error)}`);
  }

  const scheduler = startScheduler({
    onError: (job, error, retryInMs) => {
      log(
        `Notices: ${job.name} failed, retrying in ${Math.round(retryInMs / 1000)}s: ${message(error)}`,
      );
    },
    jobs: [
      {
        name: "settling what is due",
        everyMs: MINUTE,
        async run() {
          await settleDueLeagues(db, new Date(), (leagueId, error) =>
            log(`Notices: league ${leagueId} could not be settled: ${message(error)}`),
          );
        },
      },
      { name: "sending", everyMs: MINUTE, run: deliver },
      { name: "tidying", everyMs: 24 * 60 * MINUTE, run: () => delivery.prune() },
    ],
  });

  return {
    async stop() {
      await scheduler.stop();
      await running;
    },
  };
}
