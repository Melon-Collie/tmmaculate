import { ProviderError } from "../providers/types.ts";

export interface Job {
  name: string;
  /** How long to wait after a successful run before the next one. */
  everyMs: number;
  /**
   * Remember the last success across restarts, so that restarting the process
   * does not run the job again before it is due. Off for jobs that are cheap
   * and frequent.
   */
  persist?: boolean;
  run: () => Promise<void>;
}

export interface LastRunStore {
  load(name: string): Promise<Date | null>;
  save(name: string, at: Date): Promise<void>;
}

export interface SchedulerOptions {
  jobs: Job[];
  /** Required if any job has `persist` set. */
  lastRuns?: LastRunStore;
  onError?: (job: Job, error: unknown, retryInMs: number) => void;
  now?: () => number;
}

const FIRST_RETRY_MS = 60_000;
const MAX_RETRY_MS = 30 * 60_000;

/**
 * How long to wait after a failed run. Doubles with each consecutive failure.
 * A provider that is refusing us gets the longest wait straight away: retrying
 * sooner only makes a block last longer.
 */
export function retryDelay(error: unknown, consecutiveFailures: number): number {
  if (error instanceof ProviderError && error.kind === "blocked") return MAX_RETRY_MS;
  return Math.min(FIRST_RETRY_MS * 2 ** (consecutiveFailures - 1), MAX_RETRY_MS);
}

/**
 * Runs each job on its own repeating timer, inside this process. Only one job
 * runs at a time; a job that comes due while another is running waits its
 * turn, and jobs due at the same moment run in the order they are listed. The wait for a job's next run starts when its previous run ends.
 * Failures are reported and retried with backoff; they never stop the job or
 * the process.
 *
 * There is no coordination between processes. Running two copies of the app
 * against one database makes every request to the provider twice.
 */
export function startScheduler({
  jobs,
  lastRuns,
  onError = () => {},
  now = Date.now,
}: SchedulerOptions): { stop(): Promise<void> } {
  let stopped = false;
  const wakeSleepers = new Set<() => void>();

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        wakeSleepers.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      wakeSleepers.add(wake);
    });

  // Each run is chained onto the one before it, whichever job it belongs to.
  let lastRun: Promise<unknown> = Promise.resolve();
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const mine = lastRun.then(run);
    lastRun = mine.catch(() => {});
    return mine;
  }

  async function firstDelay(job: Job): Promise<number> {
    if (!job.persist || !lastRuns) return 0;
    try {
      const last = await lastRuns.load(job.name);
      return last ? Math.max(0, last.getTime() + job.everyMs - now()) : 0;
    } catch (error) {
      onError(job, error, 0);
      return 0;
    }
  }

  async function loop(job: Job, firstDelayMs: number) {
    let delay = firstDelayMs;
    let failures = 0;
    while (!stopped) {
      await sleep(delay);
      if (stopped) break;
      try {
        const ran = await inTurn(async () => {
          if (stopped) return false;
          await job.run();
          return true;
        });
        if (!ran) break;
        if (job.persist && lastRuns) await lastRuns.save(job.name, new Date(now()));
        failures = 0;
        delay = job.everyMs;
      } catch (error) {
        failures++;
        delay = retryDelay(error, failures);
        onError(job, error, delay);
      }
    }
  }

  // Every job's first delay is worked out before any job starts, so that jobs
  // due at the same moment (all of them, on a first start) run in the order
  // they are listed.
  const loops = Promise.all(jobs.map(firstDelay)).then((delays) =>
    Promise.all(jobs.map((job, i) => loop(job, delays[i] ?? 0))),
  );

  return {
    /** Stops scheduling and waits for any run in progress to finish. */
    async stop() {
      stopped = true;
      for (const wake of [...wakeSleepers]) wake();
      await loops;
    },
  };
}
