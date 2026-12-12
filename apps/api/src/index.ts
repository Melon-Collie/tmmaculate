import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createAuth, resolveAuthSecret } from "./auth.ts";
import { createDb } from "./db/client.ts";
import { chooseMailer, createOutbox } from "./email/index.ts";
import { loadEnv } from "./env.ts";
import { applyCorrections } from "./ingest/corrections.ts";
import { startIngestion } from "./ingest/index.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { createTradeService } from "./leagues/trades.ts";
import { createWaiverService } from "./leagues/waivers.ts";
import { createHub, createLiveService, feedHub } from "./live/index.ts";
import { startNotices } from "./notices/index.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { createProvider } from "./providers/index.ts";
import { createTokenService } from "./tokens.ts";

const env = loadEnv();
const database = createDb(env.DATABASE_URL);

await database.migrate(MIGRATIONS_DIR);

// This version's list of corrected positions may not be the last one's.
const corrected = await applyCorrections(database.db);
if (corrected > 0) console.log(`Positions: ${corrected} players changed to match the list`);

const mailer = chooseMailer(env);
const outbox = mailer ? createOutbox(mailer) : null;

const auth = createAuth({
  db: database.db,
  secret: await resolveAuthSecret(database.db, env.AUTH_SECRET),
  appUrl: env.APP_URL,
  trustedOrigins: env.TRUSTED_ORIGINS,
  trustedProxies: env.TRUSTED_PROXIES,
  sendEmail: outbox?.queue,
  signups: env.SIGNUPS,
});

// Pages hear of changes through this. It is fed by Postgres NOTIFY, so a
// change made by any process on the same database reaches the pages open here.
const hub = createHub();
const liveWorks = await feedHub(database, hub);

const app = createApp({
  pingDb: database.ping,
  staticDir: env.STATIC_DIR,
  authHandler: auth.handler,
  getUser: auth.getUser,
  trustedOrigins: [env.APP_URL, ...env.TRUSTED_ORIGINS],
  emailEnabled: mailer !== null,
  signUpNeedsInvite: auth.needsInvite,
  leagues: createLeagueService(database.db),
  rosters: createRosterService(database.db),
  lineups: createLineupService(database.db),
  matchups: createMatchupService(database.db),
  draft: createDraftService(database.db),
  trades: createTradeService(database.db),
  waivers: createWaiverService(database.db),
  feed: createFeedService(database.db),
  tokens: createTokenService(database.db),
  emails: createEmailSettingsService(database.db),
  live: createLiveService(database.db, hub),
});

const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  console.log(`tmmaculate API listening on http://localhost:${port}`);
  console.log(`Sign-in works from ${[env.APP_URL, ...env.TRUSTED_ORIGINS].join(" and ")}`);
});

const ingestion =
  env.STATS_PROVIDER === "none"
    ? null
    : startIngestion({
        db: database.db,
        provider: createProvider(env.STATS_PROVIDER, env),
        livePollMs: env.LIVE_POLL_SECONDS * 1000,
        pastSeasons: env.HISTORY_SEASONS,
      });
console.log(
  ingestion
    ? `NBA data: syncing from ${env.STATS_PROVIDER}`
    : "NBA data: off (set STATS_PROVIDER to turn it on)",
);

// Settles what is due with nobody there, and sends word of it.
const notices = await startNotices({ database, mailer, appUrl: env.APP_URL });

console.log(
  liveWorks
    ? "Live updates: on"
    : "Live updates: NOT WORKING. The database does not deliver NOTIFY on this connection (is DATABASE_URL a pooler?). Pages will only change when reloaded.",
);

if (mailer) {
  console.log(`Email: ${mailer.description}`);
  // A wrong host or password should show now, not when someone needs a reset.
  mailer.check?.().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Email: the mail server is not usable: ${reason}`);
  });
} else {
  console.log(
    "Email: off (set SMTP_HOST to turn it on). Addresses are not verified and passwords cannot be reset.",
  );
}

async function shutdown() {
  // Open streams would keep the server from closing.
  hub.close();
  server.close();
  await outbox?.idle();
  await notices.stop();
  await ingestion?.stop();
  await database.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
