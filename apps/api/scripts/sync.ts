// Loads NBA data into the database by hand, from the provider STATS_PROVIDER
// names (ESPN when it names none): teams, rosters, the
// injury report, the games on each requested day, and the box score of every
// game that has started. Safe to run repeatedly; a run with nothing new writes
// nothing.
//
// The server does all of this by itself when STATS_PROVIDER is set, including
// backfilling the season. This is for a one-off repair, or to load a few days
// without starting the server.
//
//   pnpm --filter @tmmaculate/api sync                          yesterday and today (US Eastern)
//   pnpm --filter @tmmaculate/api sync 2026-12-04               one day
//   pnpm --filter @tmmaculate/api sync 2026-12-01 2026-12-04    a range, inclusive
//   ... --skip-rosters                                          skip the 30 roster requests and injuries
//
// Requests are spaced out, so a long range takes a while.
import { createDb } from "../src/db/client.ts";
import { loadEnv } from "../src/env.ts";
import { applyCorrections } from "../src/ingest/corrections.ts";
import {
  syncBoxScore,
  syncGames,
  syncInjuries,
  syncRosters,
  syncTeams,
} from "../src/ingest/sync.ts";
import { MIGRATIONS_DIR } from "../src/paths.ts";
import { createProvider } from "../src/providers/index.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const easternDay = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(date);

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY_MS) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

const args = process.argv.slice(2);
const skipRosters = args.includes("--skip-rosters");
const dayArgs = args.filter((arg) => !arg.startsWith("--"));
if (dayArgs.length > 2 || dayArgs.some((arg) => !DAY.test(arg))) {
  console.error("Usage: sync [YYYY-MM-DD [YYYY-MM-DD]] [--skip-rosters]");
  process.exit(2);
}
const from = dayArgs[0] ?? easternDay(new Date(Date.now() - DAY_MS));
const to = dayArgs[1] ?? dayArgs[0] ?? easternDay(new Date());
const days = daysBetween(from, to);
if (days.length === 0) {
  console.error(`Nothing to sync: ${from} is after ${to}.`);
  process.exit(2);
}

const env = loadEnv();
// The provider the server is set to use; ESPN when it is set to none.
const provider = createProvider(env.STATS_PROVIDER === "none" ? "espn" : env.STATS_PROVIDER, env);
const database = createDb(env.DATABASE_URL);

try {
  await database.migrate(MIGRATIONS_DIR);
  const { db } = database;

  const teams = await syncTeams(db, provider);
  console.log(`teams     ${teams.created} new, ${teams.updated} updated`);

  if (!skipRosters) {
    const rosters = await syncRosters(db, provider);
    console.log(
      `players   ${rosters.created} new, ${rosters.updated} updated, ${rosters.released} released`,
    );
    console.log(`positions ${await applyCorrections(db)} changed to match our list`);
    const injuries = await syncInjuries(db, provider);
    console.log(
      `injuries  ${injuries.listed} listed (${injuries.created} new, ${injuries.updated} updated, ` +
        `${injuries.cleared} cleared, ${injuries.unmatched} unmatched)`,
    );
  }

  for (const day of days) {
    const games = await syncGames(db, provider, day);
    let lines = 0;
    let changed = 0;
    let corrections = 0;
    for (const game of games.games) {
      if (game.status !== "live" && game.status !== "final") continue;
      const box = await syncBoxScore(db, provider, game.id);
      lines += box.lines;
      changed += box.changed;
      corrections += box.corrections;
    }
    console.log(
      `${day}  ${games.games.length} games (${games.created} new, ${games.updated} updated, ` +
        `${games.skipped} skipped), ` +
        `${lines} stat lines (${changed} changed, ${corrections} corrections)`,
    );
  }
} finally {
  await database.close();
}
