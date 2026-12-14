# tmmaculate

Open source fantasy sports app (NBA first). pnpm monorepo, TypeScript
everywhere. Read `docs/architecture.md` for what is decided and what is not,
and `CONTRIBUTING.md` for conventions.

## Commands

- `pnpm check` runs lint, typecheck and unit tests. Run it before committing.
- `pnpm test:int` runs integration tests; needs Postgres at `DATABASE_URL`.
- `pnpm format` fixes formatting and lint issues.
- `pnpm build` builds the API (`apps/api/dist/index.mjs`) and web app.
- `pnpm dev` runs API (port 3000) and web (port 5173) with reload.
- `pnpm db:generate` writes a migration after editing `apps/api/src/db/schema.ts`.
- One package: `pnpm --filter @tmmaculate/api test`. One file:
  `pnpm --filter @tmmaculate/api exec vitest run src/app.test.ts`.

## Layout

- `apps/api`: Hono API. `src/app.ts` builds the app from injected dependencies
  (so tests need no database); `src/index.ts` wires the real ones.
- `apps/api/src/auth.ts`: accounts and sessions (Better Auth, under
  `/api/auth`). `src/leagues/` holds the rules and throws `LeagueError`:
  `access.ts` (who is a member or commissioner, and the league row lock),
  `service.ts` (leagues and teams), `rosters.ts` (players on teams),
  `lineups.ts` (locking games into a week's lineup), `weeks.ts` (week math),
  `closing.ts` (closing a week and freezing its scores), `positions.ts` (which
  player fits which slot), `eligibility.ts` (which positions a player has in
  a league: its commissioner's, or else the data source's), `schedule.ts` (round-robin pairings), `standings.ts`
  (the table), `bracket.ts` (playoff pairings and tiebreaks, by seed),
  `playoffs.ts` (seeding and making each round when a week closes),
  `matchups.ts` (the schedule, matchups and standings as the API gives them),
  `forecast.ts` (how the open week is likely to end: what a team's week
  looks like now), `simulation.ts` (playing the rest of it out; no database),
  `pace.ts` (what a game in progress is heading for; it imports nothing but
  the schema, so the forecast and the lineup both call it),
  `players.ts` (every NBA player as a league sees him, and one player's
  games), `draft.ts` (the draft's rules),
  `drafting.ts` (its clock: making the picks that are due),
  `draftpicks.ts` (whose turn a pick is and what an automatic pick takes),
  `seasons.ts` (which season a league is, and its other seasons),
  `finish.ts` (how a season ended: every team's place), `history.ts` (the
  league over all its seasons),
  `trades.ts` (offering, accepting and reviewing trades), `trading.ts`
  (what a trade needs to go through, and carrying one out), `waivers.ts`
  (making and changing claims), `waiving.ts` (settling them at a run),
  `waiverwire.ts` (the run clock and who is on waivers; it imports nothing
  but the schema and `weeks.ts`, so anything can call it), `feed.ts` (the
  league's feed: reading it, posts, comments and reactions), `feeditems.ts`
  (writing down what happens for the feed; it imports nothing but the
  schema), `wrapup.ts` (a week's wrap-up: the most each team could have
  scored, written down at the close, and the four teams it names),
  `emoji.ts` (what counts as one emoji), `mentions.ts` (finding the members
  a post or comment names; it imports nothing).
  Services take a `now` clock as their last argument so tests can move time.
  `src/routes/` only translates HTTP; shared route pieces are in
  `routes/shared.ts`. `src/contract.ts` has the response types the web app imports as
  `@tmmaculate/api/contract`; keep it free of runtime imports.
- `apps/api/src/tokens.ts`: API tokens, how a script signs in as a person.
  `app.ts` looks a token up once, before any route, and puts its owner in
  `tokenUser`; `routes/tokens.ts` is the account's own tokens.
- `apps/api/src/live`: live updates. `signal.ts` says that something changed
  (a Postgres NOTIFY from the transaction that changes it; it imports only
  the database's types), `hub.ts` passes signals on to the open streams, and
  `routes/live.ts` is the stream (server-sent events).
- `apps/api/src/notices`: word to someone who is not looking, by email.
  `notices.ts` writes one down in the transaction that makes the thing
  happen (it imports nothing but the schema), `delivery.ts` sends the ones
  that wait, `settings.ts` is which kinds a person wants, and `index.ts`
  runs it all on timers, with the sweep (`leagues/sweep.ts`) that settles
  what is due with nobody there.
- `apps/api/src/email`: SMTP sending (`mailer.ts`) and the texts of the emails
  (`messages.ts`). Code sends through the `Outbox`, which never waits or
  throws. With no `SMTP_HOST`, development prints emails to the API's log and
  production has no email at all.
- `apps/api/src/providers`: NBA data sources behind the `StatsProvider`
  interface. Tests use the synthetic fixtures in `fixtures/`; never commit
  real provider responses. `espn.ts` is ESPN's unofficial API (development;
  it refuses rented servers) and `balldontlie.ts` the paid one a server uses,
  written from its API description at `balldontlie.io/openapi/nba.yml`.
  `pnpm --filter @tmmaculate/api probe [balldontlie] [day]` runs an adapter
  against the real API (in a cloud session, prefix it with
  `NODE_USE_ENV_PROXY=1`).
- `apps/api/src/ingest`: copies provider data into our tables. `sync.ts` has
  the single syncs, `tasks.ts` decides what is due (live poll, corrections,
  backfill), `scheduler.ts` runs jobs on timers, and `index.ts` wires them up when `STATS_PROVIDER` is not `none`
  (the default, so `pnpm dev` contacts no provider unless `.env` says so).
  `positionlist.ts` is our own list of corrected positions and
  `corrections.ts` puts it on the players (at startup and after a sync).
  `pnpm --filter @tmmaculate/api sync [day [day]]` runs it against the
  provider and the database in `.env`, ESPN when the provider is `none` (same
  proxy prefix in a cloud session).
- `apps/web`: React and Vite single-page app. React Router (declarative) and
  TanStack Query; `src/api.ts` is the only place that calls `fetch`, and
  `src/pages/` has one file per screen. A player's name is shown with
  `PlayerName` (`src/players.tsx`), which links to his page. `src/feed.tsx`
  is the feed as both the league page and its own page show it. `src/playing.tsx`
  is the players whose games are on, as the lineup and the league page show them. `src/live.tsx` wraps every page
  of a league and loads again what the server says changed. It also draws
  the league's tabs (`src/tabs.tsx`), which land in the masthead.
  `src/styles.css` is the whole look ("Box Score", in `docs/architecture.md`):
  plain classes over five colors and three typefaces. `src/theme.ts` is the
  reader's choice of light or dark. `src/commissioner.tsx` is commissioner
  mode: the commissioner's powers over other teams, put away until asked for. `public/` has what makes the app
  installable on a phone: the manifest and the icons.
- `deploy/`: what a server runs (`docs/deploy.md`). `setup.sh` installs it on
  a new machine, `compose.yaml` is the app behind Caddy with its database,
  and `tmmaculate` is the command for looking after it (update, backup,
  restore, domain). Servers fetch the image CI publishes from `main`.
- `packages/scoring`: pure scoring rules and math, used by both apps. The
  season query in `apps/api/src/leagues/players.ts` repeats the bonus test in
  SQL; change the two together (an integration test compares them).
  Categories in `NBA_DERIVED_KEYS` (free throws missed) are worked out from
  the stored ones and never appear in a stat line.

## Things that will bite

- Workspace packages export `.ts` source. A new package needs no build step,
  but the API bundle must inline it (`deps.alwaysBundle` in
  `apps/api/tsdown.config.ts` already matches `@tmmaculate/*`).
- `apps/api/src/paths.ts` must stay directly in `src/`; it resolves paths
  relative to itself and the bundle lands in `dist/`, one level deep as well.
- pnpm rejects packages published in the last day and blocks install scripts
  not listed under `allowBuilds` in `pnpm-workspace.yaml`. Pick an older
  version instead of excluding a package from the policy.
- drizzle-kit can write a foreign key before the unique constraint it points
  at (`0002_rosters.sql` was reordered by hand). Read a generated migration
  and run `pnpm --filter @tmmaculate/api db:migrate` before committing it.
- A new database runs every migration in one transaction, and Postgres
  refuses to use an enum value in the transaction that added it. Data a
  migration writes by hand compares such a column as text (`0011_feed.sql`),
  and is worth one run against an empty database.
- Anything that changes a roster or the scoring rules, or reads a lineup, a
  matchup or the standings, must call `closeDueWeeks` (or `settle`) first;
  weeks close lazily, and the close must see rosters and rules as they were.
  The same call makes the draft picks that are due, so anything that reads
  rosters or who is free calls it too.
- A draft has no timer. `drafts.deadline` is when the pick being waited for
  is made, and `makeDuePicks` makes it on the next request. Once a draft has
  started and until it is `done`, rosters change only through `writePick`;
  before it starts, trades can still move players.
- A trade the league reviews has no timer either: `closeDueWeeks` carries it
  out as of `trades.review_ends_at`. Whatever takes players off a roster
  outside a trade must call `voidBrokenTrades` afterwards, and starting a
  draft calls `voidOpenTrades`.
- Waiver claims have no timer either: `closeDueWeeks` settles each run that
  was due, as of that run. Whatever takes a player off a roster calls
  `putOnWaivers`, and whatever puts one on calls `takeOffWaivers` (a draft
  pick does not: starting a draft calls `clearWaivers`). A claim made on
  the stroke of a run waits for the next one (`runAfter`). The hour of a
  run is the league's (`leagues.waiver_hour`), so the run functions take it.
- A trade ends through `close` in `trading.ts` (or `voidOpenTrades`), which
  also decides who is emailed about it. Ending one with an update of your
  own tells nobody, and leaves the feed behind.
- The feed is rows, not a query over what happened. Whatever records an add,
  a drop or a claim gives the move a `moveItem` (a claim and its drop share
  one; a trade's moves have none), accepting a trade calls `tradeAgreed`,
  ending one goes through `close` or `tradesEnded`, closing a week calls
  `weekClosed` and then `weekWrappedUp` (in that order: the wrap-up stands
  above the results by its id), and `writePick` needs the pick's `round`.
- A week's wrap-up is read from `team_weeks`, which only `weighWeek` writes,
  at the close, after `freezePoints`. It repeats what a lineup may hold (one
  game a player, only games he was on the team for); change that in
  `lineups.ts` or `closing.ts` and it has to follow.
- An email holds nothing a user typed: no name of a person, team or league.
  A new one says where to look and links there.
- A notice is told once by its `key`. A new kind needs a key that names the
  thing it is about, a time after which it is not worth telling, and a line
  in `emailOf` and in `email_settings`.
- The sweep settles every league that has something due, each minute. A new
  thing with a deadline that `closeDueWeeks` settles needs a line in
  `settleDueLeagues`, or it waits for a request as before.
- `makeDuePicks` sends word only when a pick's clock starts (it made a pick,
  or was given `from`). A new way to start a clock passes `from`, and `by`
  for the person who did it.
- Feed writes (posts, comments, reactions) take no league lock; they check
  `endedAt` themselves, so a new kind of feed write must too.
- Open pages hear of a change because `lockAsMember` and `settle` send the
  signal. A write that takes neither calls `leagueChanged` itself. A change
  the rest of the league must not notice (an offer, a claim, a queue) takes
  the lock `quietly`, uses `closeDueWeeksQuietly`, and calls `leagueChanged`
  with its `teams`. Never put what changed into a signal.
- `live.tsx` cannot count on a timer or on `visibilitychange` to notice a
  page that slept: a phone stops the one and may not send the other. What
  must hold after a sleep is checked against the clock (`heardAt`) when
  the page wakes.
- A web query for anything of a league has a key starting
  `["league", leagueId]`; that is how `live.tsx` finds what to load again.
  Tests get live updates only by putting `FakeStream` in (`live()`).
- A control that lets the commissioner change someone else's team, or
  remove what someone else wrote, is shown only in commissioner mode
  (`useActing` in `src/commissioner.tsx`), with `ActAsCommissioner` on the
  page as the way in. The API's `canEdit` says what the server allows, not
  what to show. Tests turn the mode on with `actAsCommissioner`.
- The league's tabs are in the masthead but are drawn inside `LeagueLive`
  and moved there by a portal (`TabsSlot`). Drawn from the layout they ask
  for the league a render before the page does, and it is fetched twice.
- A link in the tabs (Players, Schedule, Trades, Waivers, Draft) is on every
  league page. A page that adds a link with the same name breaks the tests
  that find one by it, and tells the reader the same thing twice.
- Colors come only from the variables at the top of `styles.css`, each a
  `light-dark()` pair. A color written anywhere else is wrong in one of the
  two. The key the theme is stored under is written twice: `theme.ts` and
  the script in `index.html` that runs before the app. The paper's two
  colors are also in both of those (for the browser's bars), in
  `public/manifest.webmanifest`, `public/icon.svg` and `public/favicon.svg`.
- `apps/web/public/` is served from the site's root as it is. The PNG icons
  there were drawn from `icon.svg` once, by hand, and `favicon.ico` from
  `favicon.svg` (the same mark without the margin a phone cuts off); change
  each with its drawing.
- The league page's `h1` is the league's name even when a headline about the
  week is the biggest thing on it (`h1.kicker`, with the headline an `h2`).
- The browser's title is read off the page's `h1` (`useTitle` in `App.tsx`),
  with the league's name after it. A page with no `h1`, or with two, has the
  wrong title.
- A drop-down option that needs explaining is a pair in `Choice`'s `options`:
  its name, and what it means, which is shown under the field. A sentence
  in the list itself is cut off on a phone.
- `SOURCE_URL` in `App.tsx` is the link to the code at the foot of every
  page. A changed copy run for others has to point it at its own code.
- A test helper that reads a response to its end (`res.text()`, a clone)
  hangs on the event stream; read that with `reading` from `testing.ts`.
- New leagues default to rolling waivers, where a dropped player cannot be
  added straight back. A test that moves players by dropping and adding
  them makes its league with `waivers: "none"`.
- A draft pick is made by `picksLeft(...).teamOf(pick)`, the team that owns
  it, not by the team whose turn `turnOfPick` says it is.
- `allPlayers` fills `projection` (three seasons, what the draft ranks by)
  only when asked with `{ projected: true }`; it reads three times the rows.
  Earlier seasons are loaded by the catch-up job (`HISTORY_SEASONS`).
- Every season is its own `leagues` row, linked by `previous_league_id`. One
  with `ended_at` set is history: `lockAsMember` refuses changes to it and
  its weeks no longer close. Take a league's lock through `access.ts`, never
  with a query of your own, or the change will reach past seasons.
- The draft page shows a pick before the server answers (`afterPick`) and
  hides every player in `draft.picks` from its lists. A list of players
  there that is not cut the same way shows a drafted player for a moment.
- A rookie's projection leans on `players.draft_year` and `draft_pick`,
  which the roster sync writes and only balldontlie gives (ESPN's rosters
  do not say). It also needs twelve first seasons of earlier classes among
  the games loaded, or it is null as before: a test or a development
  database without them ranks rookies last.
- A pick's number is its slot, not a count: a team whose roster is full is
  passed over (`picksToCome`), so numbers can have gaps. Use `picksLeft`.
- With no join, drizzle writes a column without its table, so a subquery in
  `sql` that compares two columns of the same name compares one with itself.
  Write such a subquery out with table names.
- `players.position` is only what the data source says. A query that reads
  a position for a league left-joins `leaguePlayerPositions` on
  `ownPositions(leagueId)` and selects `positionLabel` (`eligibility.ts`),
  or it misses our corrections (`players.corrected_position`) and the
  commissioner's.
- `ingest/positionlist.ts` finds players by name, as the provider spells it.
  A line whose name matches nobody does nothing and says nothing.
- `scoreStatLine` and `earnsBonus` must not be given the line of a player who
  did not play: an empty line passes every "at most" bonus test. Check
  `didNotPlay` first, as the callers in `leagues/` do.
- The forecast's draws are seeded by what goes into them, and the server
  remembers weeks played out by the same key. Anything a team's forecast
  should depend on has to be in its `SimTeam`, or the old numbers stay.
- The forecast is checked against results from what `rememberForecast`
  writes on the new week's matchups when the week before closes, and only
  if that close comes within the hour. Matchups made later (a schedule made
  mid-week) have none; playoff rounds do, since they are made at the close.
- `simulation.ts` plays a week by the lineup rules as it knows them (one
  game a slot, the window to lock, the fill at the close). Change those in
  `lineups.ts` or `closing.ts` and it has to follow.
- A candidate whose state is "live" always has `inPlay` (the game's score
  and clock) and has `live` (his own line) only once he has been on the
  floor in a game that counts for the team. The state is also "live" for a
  game past its tip-off that the data source has not yet called started;
  then `inPlay` has no period and no score.
- A closed week's score is the frozen `lineup_locks.points`, never rescored.
  Teams cannot join or leave a league that has a schedule.
- Integration test files share one database. They run one file at a time and
  each must truncate what it uses in `beforeEach`.
- A route finds who is asking with `createRequireUser`, or `c.get("tokenUser")`
  before `getUser` where signing in is optional. `getUser` alone knows only
  the session cookie, so a route that calls just that is closed to API
  tokens; the routes that look after tokens do so on purpose.
- A read-only API token is refused by the request's method. A route that
  changes something on a GET would let one write.
- A token made for one league is refused by the request's path
  (`reaches` in `tokens.ts`): only `/api/v1/leagues/{id}` and below, and
  `GET /api/v1/me`. A new route about a league that lives anywhere else is
  closed to such a token, and one outside that says something about a
  league must not be let through.
- Better Auth skips its origin and CSRF checks when `NODE_ENV` is `test`
  unless `disableOriginCheck: false` is set, which `auth.ts` does. Keep it.
- A request that changes something and carries an `Origin` header not in
  `APP_URL` or `TRUSTED_ORIGINS` gets 403. Tests send `TEST_ORIGIN` from
  `apps/api/src/testing.ts`.
- With `SIGNUPS=invite`, sign-up needs a league's invite code in the
  `x-invite-code` header, except for the first account. The check is a
  Better Auth hook in `auth.ts`, so it covers every way an account is made.
- Servers copy `deploy/` from `main` when `setup.sh` runs, but only the image
  updates by itself. A change to `deploy/compose.yaml` reaches a server when
  its owner runs `setup.sh` again, so the image must keep working with an
  older compose file: give a new setting a default in `env.ts`. Every line
  of the server's `.env` reaches the app (`env_file`), so a new setting needs
  no change to the compose file.
- A provider adapter's method is not one request: balldontlie's lists come
  in pages and some answers take a second question. Only `createGetJson`
  keeps a provider's rate; a budget counted around the methods (catch-up's)
  is a count of questions.
- The balldontlie fixtures and adapter were written from its API description
  before anyone had a key. Until it has run against the real API, a shape
  the description got wrong shows as `invalid_response` in the server's log.
- The `Dockerfile`'s last stage is built for ARM without emulation. It can
  only copy; a `RUN` there breaks the published image's build.
- `openapi-typescript` does not run on TypeScript 7; that is why the web app
  uses the hand-kept types in `contract.ts`.
- The API guide (`apps/web/src/pages/Guide.tsx`) is written by hand, with
  paths and request bodies in its examples. A route it shows that changes
  has to be changed there too; nothing checks it.
- Every API route goes through `createRoute` so it lands in the OpenAPI
  document; errors use the `ErrorSchema` shape in `apps/api/src/app.ts`.

## Cloud sessions (Claude Code on the web)

- Postgres 16 is installed but stopped. Start it with
  `pg_ctlcluster 16 main start`, then create the role and database once:
  `su postgres -c "psql -c \"create role tmmaculate login password 'tmmaculate'\" -c 'create database tmmaculate owner tmmaculate'"`.
  Then `cp .env.example .env`.
- Docker needs `dockerd` started by hand, Docker Hub rate-limits pulls (use
  `mirror.gcr.io/library/<image>`), and builds need the proxy CA from
  `/root/.ccr/README.md`. Prefer the local Postgres over compose here.
