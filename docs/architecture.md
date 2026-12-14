# Architecture

## Goals that shape the design

- **Always open source, easy to self-host.** The whole product is one
  container plus a Postgres database, with nothing tied to a single cloud.
- **The public API is the product, not an afterthought.** The web app uses the
  same endpoints anyone else can, and the docs are generated from the code so
  they cannot drift.
- **Scoring is fully customizable.** Rules are data, and the math lives in one
  shared, heavily tested package.
- **Web first, phones later.** The web app must work well on mobile browsers;
  native apps come after.

## What is decided

| Area            | Choice                                   | Why                                                                              |
| --------------- | ---------------------------------------- | -------------------------------------------------------------------------------- |
| Language        | TypeScript, strict, everywhere           | One language for API, web, scoring and the later React Native apps.              |
| Repo            | pnpm workspace monorepo                  | Shared packages without publishing; one lockfile.                                |
| API             | [Hono](https://hono.dev) on Node         | Small, fast, standard `Request`/`Response`, runs anywhere.                       |
| API contract    | zod schemas via `@hono/zod-openapi`      | One schema validates requests, types handlers and produces the OpenAPI document. |
| Database        | Postgres                                 | Concurrent writes (drafts, waivers), strong constraints, every host offers it.   |
| DB access       | Drizzle ORM and drizzle-kit migrations   | Typed SQL, plain SQL migration files checked into the repo.                      |
| NBA data        | Provider adapters behind one interface   | Every source is unofficial, paid or restricted, so the source must be swappable. |
| Data refresh    | Scheduler inside the API process         | Nothing extra to run. Revisit when there is more than one instance.              |
| Accounts        | [Better Auth](https://better-auth.com)   | Maintained sign-in code that keeps users and sessions in our own Postgres.       |
| Email           | SMTP through Nodemailer                  | Every mail provider speaks it, so no self-hoster is tied to one company.         |
| Web             | React and Vite, single-page app          | Largest contributor pool; skills and code carry to React Native.                 |
| Web routing     | React Router, declarative mode           | Plain client-side routes; nothing to configure on the server.                    |
| Web data        | TanStack Query over a small fetch client | Caching and refetching without a state library; types shared with the API.       |
| Lint and format | Biome                                    | One fast tool, one config.                                                       |
| Tests           | Vitest                                   | Same runner for every package.                                                   |
| Packaging       | One Docker image                         | The API serves the built web app, so there is one thing to run.                  |
| CI              | GitHub Actions                           | Free for public repos.                                                           |
| Hosting         | One small server, Caddy in front         | A fixed small price, and the same setup a self-hoster runs. See hosting.md.      |
| License         | AGPL-3.0                                 | Hosted forks must stay open.                                                     |
| First sport     | NBA                                      | Scoring and data model stay sport-agnostic where that is cheap.                  |

## How the pieces fit

```
browser ──▶ app container ──▶ Postgres
            ├─ /api/*   Hono routes (apps/api)
            └─ /*       static web build (apps/web)
```

- In development the web app runs on Vite's dev server and proxies `/api` to
  the API, so the browser always makes same-origin requests. No CORS setup.
- `packages/scoring` exports TypeScript source directly. Vite compiles it into
  the web bundle and tsdown compiles it into the API bundle, so shared packages
  need no build step of their own.
- The API applies pending migrations on startup, then starts listening.
  Self-hosters upgrade by pulling a new image.

## Accounts and leagues

- **Sign-in is email and password, with a session cookie.** Better Auth
  serves everything under `/api/auth` and owns the `users`, `sessions`,
  `accounts` and `verifications` tables (`apps/api/src/auth.ts`). Passwords
  are stored hashed. Its own endpoint reference is at `/api/auth/reference`.
- **A display name is 1 to 60 characters**, with spaces tidied, whether set
  at sign-up or changed later; `auth.ts` enforces it for both. It is what
  other people in a league see.
- **Changing a password needs the current one** and signs the account out
  everywhere except the browser that made the change.
- **Email goes out over SMTP** (Nodemailer, `apps/api/src/email/`), so any
  mail provider or a self-hoster's own server works. It is used for the
  account (confirming an address, resetting a forgotten password) and for
  word of a league (see "Notices").
- **Confirming an address is asked for, not required.** A new account is
  signed in at once and can create or join leagues; a banner reminds it to
  open the emailed link (good for 24 hours) and can send another. Friends
  following an invite link should not have to detour through their inbox.
- **A reset link works for one hour and once.** Using it signs the account out
  everywhere and counts as confirming the address, since the link went to its
  inbox. Asking for one answers the same whether or not the address has an
  account, and does not wait for the mail server, so neither the answer nor
  its timing tells who is registered.
- **A script signs in with an API token** (`apps/api/src/tokens.ts`). A
  person makes one on their account page, names it, and chooses whether it
  can only read or can also write. Sent as `Authorization: Bearer tmm_...`,
  it makes the request its owner's, in every league they are in. One can
  instead be made for a single league: it is then refused every path but
  that league's (`/leagues/{id}` and below, in any of the league's seasons)
  and `GET /me`, by the path alone, before any route runs. There are no
  tokens for one kind of thing yet. A read-only token is
  refused every request but a GET. The token is 32 random bytes, shown once;
  the database keeps its SHA-256 and its last four characters. An account
  keeps ten, and revoking one signs out whatever uses it at once.
- **A token cannot look after tokens.** Listing, making and revoking them
  takes a browser session, so a token that leaks cannot make itself a
  successor or end the others. Nor does it reach anything under
  `/api/auth`: changing a password or an email stays with the person.
- **One token makes 120 requests a minute**, counted in the server's memory,
  and gets a 429 with `Retry-After` beyond that. It is there to stop a
  script that has run away, not to meter anyone: a restart forgets the
  count, and browser sessions are not counted at all.
- **Sign-up can be by invitation** (`SIGNUPS=invite`; the default is open).
  Then a new account needs the invite code of a league that has not ended,
  which the web app sends along when someone signs up from an invite link.
  The first account on an empty installation needs none, so whoever sets a
  server up can get in. It closes the front door of a private installation
  without a list of allowed people to keep: anyone a league invites can come,
  and nobody else. `/api/v1/instance` says which it is, so the front page
  does not offer a form that would be refused.
- **Changing the email address takes the password**, as changing the
  password does: with the address goes the way to reset the password, so an
  open session is not enough. Better Auth does not ask for it, so
  `auth.ts` checks it before the request reaches Better Auth. A confirmed
  address then changes when the link sent to the new one is opened, and
  stays confirmed. One that was never confirmed (every address, with no
  mail server) changes at once. An address another account has is not
  taken, and the answer does not say so.
- **A league can change hands.** The commissioner makes any other member
  the commissioner and becomes a member like the rest; the settings page
  does it. Past seasons keep the commissioner they had.
- **A team can change owners at any time**, schedule or draft or not, which
  is what a league needs when someone stops playing. The commissioner puts
  out a link for the team (`fantasy_teams.handover_code`); whoever opens it
  signed in, with no team in the league, has the team as it stands, and its
  old owner is out. The link works once, a new one replaces it, and only the
  commissioner sees it. The commissioner's own team does not go by a link:
  the league is handed over first. Where sign-up is by invitation, the link
  invites its new owner like a league's invite link does.
- **Emails hold nothing a user typed**, so an account cannot be used to send
  someone else its own words under our name: no names of people, teams or
  leagues, only NBA players' names, which come from the data source. One
  address gets at most five account emails an hour, counted in memory;
  notices have limits of their own.
- **Without a mail server there is no email.** A production server with no
  `SMTP_HOST` verifies nothing and cannot reset passwords, and the web app
  hides both (`GET /api/v1/instance` says which). In development, emails are
  printed to the API's log instead, so the links can be followed.
- **Nothing to configure for a fresh install.** The secret that signs sessions
  is generated on first start and kept in the database (`instance_secrets`),
  unless `AUTH_SECRET` is set.
- **Requests that change something must come from the app's own address.**
  A browser sends an `Origin` header with them; if it is not `APP_URL` or one
  of `TRUSTED_ORIGINS`, the API answers 403. That is what stops another site
  from acting as a signed-in visitor. A self-hosted copy opened at any address
  other than `http://localhost:PORT` must set `APP_URL`. Requests without an
  `Origin` header (scripts, curl) are let through; they carry no browser's
  cookies.
- **Sign-in attempts are rate limited per client address** in production. The
  address is the connection's, or the `X-Forwarded-For` one when
  `TRUSTED_PROXIES` names the reverse proxy in front.
- **A league is private to its members.** To everyone else its id answers
  404, the same as one that does not exist. The rules of who may do what live
  in `apps/api/src/leagues/service.ts`; the routes only translate HTTP.
- **Joining is by invite link.** The link holds a random code. Anyone with it
  can see the league's name and size and, while there is room, join. The
  commissioner can replace the code, which turns old links off.
- **One team per person per league**, and team names are unique within a
  league regardless of case. Changes to a league's teams take a row lock on
  the league, so two people cannot take the last spot.
- **A league's scoring rules are stored with it** as the JSON object
  `packages/scoring` consumes. See [Scoring](#scoring).
- **The web app and the API share response types**
  (`apps/api/src/contract.ts`), so a changed response fails the web app's
  typecheck. The OpenAPI document stays the contract for everyone else.

## Rosters

- **A player is on at most one team in a league.** The `roster_players` table
  has one row per league and player, so the database refuses a second owner
  even if two requests race. The rules live in
  `apps/api/src/leagues/rosters.ts`.
- **Free agents are first come, first served**, unless the league's waivers
  say a player has to be claimed (see Waivers). A member adds any player
  nobody has and drops their own, at any time.
- **Commissioner mode keeps those powers out of the way**
  (`apps/web/src/commissioner.tsx`). A commissioner can change any team:
  its players and keepers, its lineup, its draft picks and auto-pick, and
  can remove a team or what someone else wrote in the feed. Shown always,
  those buttons sit where the commissioner's own would be and get pressed
  by mistake. So until the commissioner turns the mode on, every page is
  the one any member sees, with one line offering it ("Manage this team").
  While it is on a bar across the top of every page of the league says so
  and turns it off. It is kept for the league and the browser tab. Running
  the league itself (settings, the schedule, the draft's clock, reviewing
  trades, a player's positions) is not behind it: those have places of
  their own. The API is unchanged: the mode decides which controls are
  shown, and the server still decides what a commissioner may do.
- **The commissioner can add to and drop from any team**, which is how a
  league that drafted elsewhere gets its rosters in. Those moves are marked.
- **Every add and drop is kept** in `roster_moves`, with the team's name as it
  was, and members see them in the league's feed (see Feed). Nothing in that
  table is changed or deleted afterwards.
- **A league sets how many players a team may hold** (13 unless changed). It
  cannot be set below what the fullest team already has.
- **A team that leaves or is removed frees its players.**
- **Positions are guard, forward and center, and a player can have two.**
  Whatever a provider calls a position is folded into G, F and C when read
  (`toPositions`), so a provider with finer labels needs no change to stored
  data. A player listed at two ("G-F", "F-C") fits a slot of either, and
  where players are placed for him (a week's close, an automatic draft pick)
  he goes wherever lets the most players in (`seat`).
- **We correct the provider's positions with a list of our own.** The labels
  are the provider's, and balldontlie and ESPN both call some centers
  forwards and most wings one thing only. `ingest/positionlist.ts` names the
  players we say otherwise about, and it ships with the app, so every
  installation and every league starts from it and it is changed by pull
  request. `applyCorrections` writes it to `players.corrected_position`, by
  name, when the server starts and after players are synced; the provider's
  own label stays in `players.position`, so a player taken off the list goes
  back to it. Names are matched without capitals, accents or punctuation,
  which also makes the list work for either provider.
- **A league's commissioner can change a player's positions too**, over the
  provider's and over ours. That is a row in `league_player_positions` for that
  league alone, written like a provider's label, and every query that reads
  a position for a league reads all three through `eligibility.ts`. It applies from
  then on: games already locked stay in their slots, and a week that was due
  closes first, with the positions it was played under. A new season takes
  the corrections along.
- **A player's fantasy points are worked out when asked for**, from his stat
  lines in regular-season games of the current season. One query sums his
  stats and counts the games that earned each bonus, and `scoreTotals` turns
  that into points. It takes tens of milliseconds for a full season, so
  nothing is cached.

## Draft

- **A league has at most one draft**, in the `drafts` row: set up, active,
  paused or done. The commissioner sets it up and runs it. The rules are in
  `apps/api/src/leagues/draft.ts`.
- **From the moment it is set up until its last pick, players reach rosters
  only through it**: adds and drops are refused. In a league without keepers
  it starts from empty rosters, and setting one up over rosters that hold
  players needs the commissioner to say so, which releases them all.
- **Keepers.** A league says how many players a team may keep (`keepers`: 0
  for a fresh draft, the roster size for a dynasty league). Until the draft
  starts, a team's owner or the commissioner marks whom it keeps
  (`roster_players.keeper`). When the draft starts, every other player is
  released; a team that marked nobody keeps its best by projection, up to the
  limit.
- **A team stops picking when its roster is full.** Picks keep their numbers
  and the full team's are passed over (`picksToCome` in
  `leagues/draftpicks.ts`), so each keeper costs a team its last pick. The
  same rule covers traded picks: a pick keeps its place in the order and is
  made by the team that owns it now, using that team's room, so a team can
  hold more or fewer picks than rounds.
- **Snake or linear, in a drawn order.** The order is random and the
  commissioner can rearrange or redraw it until the draft starts. A team that
  joins before the start goes to the end of it. Once the draft is active or
  paused, teams can neither join nor leave.
- **One time limit for every pick**, from 30 seconds to 24 hours, so the same
  draft works live in an evening or slowly over a week.
- **No timer runs on the server.** The draft stores the deadline of the pick
  being waited for. The next request that touches the league makes every pick
  that is overdue, each stamped with its own deadline, exactly as a week is
  closed (`leagues/drafting.ts`, called from `closeDueWeeks`). The draft page
  asks again every two seconds while a draft is active, so in practice a pick
  is made within moments of its deadline; with nobody looking, it is made
  whenever someone next does, and the result is the same.
- **A pick names the pick it is for.** The client sends the number of the
  pick it believes is up, so a click that arrives after the time ran out is
  refused instead of spending the team's next pick.
- **Players are ranked by a projection**: fantasy points per game under the
  league's rules over this regular season and the two before it, where a game
  counts three times, twice or once by how recent its season is. Weighting
  games and not seasons lets a season count for as much as was played of it,
  so a few games in October do not outweigh a whole year, and a draft held
  before a season starts goes by the two before. Bonuses are counted game by
  game in every season. A player with fewer than ten games in all ranks after
  everyone with more. It is worked out when asked for, like season points,
  and only for the lists the draft uses (`projection` is null elsewhere),
  because it reads three seasons of games and not one.
- **A rookie is ranked by where he went in the NBA draft.** He has no earlier
  season, so what rookies picked where he was have scored stands in for one.
  That is read off a straight line through the first seasons of the players
  drafted for the two seasons before this one: their points per game under
  the league's rules against the logarithm of the pick, every rookie with
  five games or more counting once (`rookieCurve` in `leagues/draftpicks.ts`).
  On the 2024 and 2025 classes under the default rules it gives the first
  pick 30 a game, the tenth 18.5 and the thirtieth 13, and is off by about
  six a game for any one player. The number counts as ten games of his
  current season next to the ones he has played, so it is the whole
  projection before his first game and fades as he plays. A player picked a
  year earlier who has not played since counts as a rookie too. Draft year
  and pick are on `players`, from the data source; balldontlie gives them
  and ESPN does not, so with ESPN a rookie is ranked as before, after
  everyone. So is a rookie nobody drafted, and everyone's when there are
  fewer than twelve rookie seasons to go by.
- **An automatic pick** takes the first player on the team's queue who is
  still free. With none, it takes the best player left by that ranking. While
  the team cannot yet fill its lineup, the best player who fits an empty slot
  goes first. The choice is pure code in `leagues/draftpicks.ts`.
- **Queues are private.** Only the team's owner reads or changes its queue;
  the commissioner cannot. A drafted player leaves every queue.
- **Auto-pick is a switch per team**, set by its owner or the commissioner.
  Such a team picks the moment it is up.
- **The commissioner can pick for any team, pause, and take back the latest
  pick while paused.** A paused draft that is removed is undone: the players
  it gave out are free again, keepers stay, and the players released when it
  started stay free. Removing a finished draft only removes the record, and
  so does a team leaving afterwards, since the record would have holes.
- **A drafted player is on the team from the time of the pick**, so a lineup
  cannot use a game that began before it.
- **The board is the draft as a grid**: a column for each team in the order
  of the first round, a row for each round, so a snake draft reads left to
  right and then back. A pick stays in the column of the team whose place in
  the order it is, and says which team has it when it was traded; a place a
  team has no pick in (its roster is full by then) says so. The API gives
  every pick still to come (`upcoming`) for this, not only the next few.
  While the draft runs the page is either the queue and the players or the
  board, with the last three picks above the players; once it is over the
  board is the page.
- **A pick shows before the server has answered.** The page works out what
  the draft will be (`afterPick` in `DraftPage.tsx`: the player taken, the
  next team up) and shows that until the answer replaces it, or puts the
  draft back if the pick was refused. Lists of players and queues are cut
  by the picks the page knows of, so a player goes the moment his pick is
  known and not when the list has been read again.
- **A slow draft sends word.** When a pick's clock starts in a draft that
  gives ten minutes or more for one, the owner of the team is emailed (see
  "Notices"), unless their own request is what put them there.
- **Not built yet:** a keeper costing the round he was drafted in; auction
  drafts.
  A rookie's number says nothing of how much he will play: a high pick on a
  deep team is ranked too high.

## Seasons

- **Every season is a league of its own.** `leagues.season` is the NBA
  season by the year it ends in, and `previous_league_id` links a league to
  the same league a season earlier. Nothing else is keyed by season, so a
  schedule, standings, a bracket and a draft belong to one season because
  they belong to one league row. This is the model Sleeper uses, and it means
  a league id in a link or in the public API names one season.
- **The commissioner starts the next season** (`startNextSeason` in
  `leagues/service.ts`) once the schedule's last week has closed and no draft
  is under way. It makes a new league with the same settings, a team for
  every team with the same owner (`fantasy_teams.previous_team_id`), and the
  invite code, so links people already have lead to the season that can be
  joined. With keepers, every roster goes along whole and is cut down when
  the new season's draft starts; without, rosters start empty.
- **The old league becomes history** (`ended_at`). Every change to a league
  goes through a lock in `leagues/access.ts`, which refuses one that has
  ended, and its weeks stop closing. It can still be read by everyone who was
  in it, and deleted by its commissioner. Deleting the season in play opens
  the one before it again, which is how starting a season is undone.
- **A league's `seasons`** are the ones the person asking has a team in, so
  someone who joined this year is not shown last year's.
- **How a season ended** is worked out by `leagues/finish.ts`: the playoffs
  place the teams that were in them (the final's winner and loser, the game
  for third place, then whoever went out later before whoever went out
  sooner) and the regular season's table places the rest. A draft's order
  can be set from it (`by: "last_season"`): the reverse of last season's
  places, with a team that is new after the others.
- **A league's history** (`leagues/history.ts`, `GET .../history`) is every
  season of the chain with its places, what each person has done over all
  of them (titles, regular season games and points; the season being played
  counts as it stands) and the most a team scored in a week. It is worked
  out when asked for, from the frozen scores. Anyone in a season can read
  it, earlier seasons included, though the league's `seasons` still link
  only to the ones they had a team in.
- **Not built yet:** more records than the best week (streaks, the closest
  game, a player's best night), and a team's history against another.

## Trades

- **Two teams, players and draft picks.** One team's owner offers
  (`leagues/trades.ts`), the other's accepts or declines, and the offer can
  be withdrawn until then. Both sides must give something. Only owners trade:
  the commissioner cannot do it for someone else's team. An offer is private
  to its two teams; once accepted, the whole league sees it.
- **Review is a league setting** (`leagues.trade_review`). "none": an
  accepted trade happens at once. "commissioner": it waits until the
  commissioner approves or rejects it. "league": it waits
  `trade_review_hours` and goes through unless half of the teams that are
  not in it, rounded up, vote against it first. A trade keeps the review it
  was accepted under if the setting changes later.
- **No timer here either.** A trade the league reviews is carried out by the
  next request that touches the league, stamped with the moment its review
  ended (`closeDueWeeks` calls `tradesDue` in `leagues/trading.ts`), in
  order with the weeks that closed in between.
- **A trade is checked again when it is carried out.** Rosters may have
  changed since it was offered or accepted. If a team no longer has what the
  trade says, or would end up over the roster size, the trade ends as "void"
  with the reason. A team that would be over names the players it drops as
  part of the trade: the proposer when offering, the other team when
  accepting.
- **What is agreed is held.** A player or pick in a trade that is accepted
  and waiting cannot be dropped or put into a second accepted trade. Offers
  are not held: the same player can be offered to several teams, and when one
  trade goes through the others with him in it end as void.
- **A traded player is his new team's from the moment of the trade**
  (`acquired_at`), so it cannot use a game that began before it, and he is no
  longer marked as a keeper. Lineup games already locked stay with the team
  that locked them.
- **Picks are rounds of a season's draft, named by the team they started
  with.** `draft_pick_owners` holds only picks that have changed hands. This
  season's can be traded until the draft starts, and next season's at any
  time (`FUTURE_PICK_SEASONS`); when the next season starts, its traded
  picks move to the new league and its new team ids. In the draft a traded
  pick keeps its place in the order and the team that owns it makes it.
- **Trades stop for a draft.** Starting one ends every open trade, and none
  can be offered or accepted until it is over. Starting the next season ends
  the old season's open trades too.
- **A deadline is a league setting** (`leagues.trade_deadline`, a day in
  US Eastern time, or none). Through the end of that day trades are offered
  and accepted; after it both are refused, and an offer left open can only
  be declined or withdrawn. A trade agreed on in time still goes through its
  review. The day belongs to its season: the next one starts without.
- **A counter-offer is an offer that declines another** (`trades.counter_to`).
  The team an offer was made to answers with one of its own to the team
  that made it, in the same transaction: if the new offer is refused, the
  old one stands. The web app starts it from the offer it answers.
- **Not built yet:** offers that expire,
  picks more than one season ahead, and trades among three teams. The team
  an offer is made to is emailed (see "Notices"); nothing else about a
  trade is.

## Waivers

- **Three league settings** (`leagues.waivers`, `free_agents`, `waiver_days`,
  plus `faab_budget`). `waivers` is "none" (first come, first served, as
  before), "rolling" (a priority order) or "faab" (blind bids out of a
  season's budget). New leagues start as "rolling"; leagues made before
  waivers existed stay "none".
- **Who is on waivers.** A player a team drops, also as part of a trade or a
  claim, is on waivers for `waiver_days` days and comes off at the first
  daily run after that (`waiver_players.clears_at`). Everyone a draft leaves
  over is on waivers for the same time from the moment the draft ends; that
  is worked out from `drafts.finished_at` and has no rows. With 0 days
  nobody is held.
- **Other free agents are a setting too.** "open": a player who is not on
  waivers is added at once by the first team to ask. "claims": every free
  agent has to be claimed. The player list says which it is for each player
  (`claimRunsAt`), and `rosters.add` refuses a player who has to be claimed.
- **Claims are settled once a day**, at an hour of US Eastern time the
  league chooses (`leagues.waiver_hour`, 8 in the morning unless it says
  otherwise). When the hour changes, claims that wait are settled at the new
  one, and a player on waivers still comes off at the run he was put there
  until. A claim waits for the first run
  after it was made, and for the player to come off waivers. By priority,
  the team at the front of the order gets the claim it ranks highest that
  can still win, and goes to the back. By bids, the highest bid goes first,
  equal bids go by the same order, a team's own equal bids by its ranking,
  and the winner pays its bid and goes to the back (`nextClaim` and
  `settleClaims` in `leagues/waiving.ts`). A bid of 0 is allowed.
- **A claim is checked when it is settled**, not only when it is made: the
  player may be gone, the team may have spent its money on an earlier claim
  at the same run, its roster may be full, or the player it said it would
  drop may have left. A claim that loses says why to its own team.
- **Claims are a team's own business.** Only the owner makes them (the
  commissioner cannot for someone else) and only that team sees them, before
  and after. A claim that wins is in the league's moves, with the bid. The
  waiver order and what each team has left to bid with are for everyone.
- **No timer here either.** The next request that touches the league settles
  every run that was due, each stamped with its own moment, in order with
  the trades that were due and the weeks that closed in between
  (`closeDueWeeks`). A claimed player is his team's from the run on
  (`acquired_at`), so it cannot use a game that began before it.
- **The order.** A team that joins goes to the back. When a draft ends the
  order is the reverse of the draft's first round. The next season keeps the
  order and fills every budget again.
- **The commissioner can still put any free player on someone else's team**,
  waivers or not, as with every other roster rule. A claim for that player
  then loses.
- **Waivers stop for a draft.** Setting one up ends the claims that were
  waiting, and none can be made until it is over. Turning waivers off ends
  them too and takes everyone off waivers.
- **The commissioner can set the order and a budget by hand**
  (`waivers.setOrder`, `setBudget`), after the claims that were due have
  been settled as things stood. A budget is at most the league's. The web
  app keeps both behind commissioner mode.
- **Not built yet:** bids in trades, and a line in the feed when the
  commissioner changes the order or a budget. A team whose
  claims a run settled is emailed whom it got and whom it did not (see
  "Notices").

## Live updates

- **A page is told that something changed, not what.** While a league's page
  is on screen it holds a stream open (`GET /api/v1/leagues/{id}/events`,
  server-sent events), and the server says "the league changed", "its feed
  changed" or "stats changed". The page then loads again what it shows,
  through the same routes as always. So what someone may see is decided in
  one place, nothing private travels on the stream, and there is no second
  copy of the data to keep in step.
- **Server-sent events, not WebSockets.** Updates only go one way, a browser
  reopens a broken stream by itself, and it is plain HTTP with the session
  cookie, so there is no second way to sign in. The catch is that over
  HTTP/1.1 a browser allows six connections to one server, so a page lets go
  of its stream while it is hidden. A proxy in front must not hold responses
  back to batch or compress them.
- **A page that was away is behind, and says so to itself.** Nothing that
  was sent while a page held no stream is kept for it, so once a stream is
  open again after one was lost, or after the page was hidden, the page
  loads the whole league again. A phone can put a page to sleep without
  telling it: timers stop and the connection dies, and the stream still
  looks open. So the page also asks the clock, whenever it is shown,
  focused or back online, how long its stream has said nothing, and opens a
  new one if that is longer than the server ever stays quiet.
- **A signal is a Postgres NOTIFY sent inside the transaction that makes the
  change** (`live/signal.ts`). It goes out when the transaction commits and
  never when it is rolled back, and equal signals from one transaction are
  folded into one. The server listens on one connection and passes what it
  hears to the streams it has open (`live/hub.ts`), so a change made by any
  process on the same database reaches them.
- **Taking the league's lock is what sends it.** Every change to a league
  goes through `lockAsMember` or `settle`, so new code is live without
  doing anything. A lock taken for nothing sends a signal too, which costs
  a reload and nothing else. The writes that take neither (joining, which
  has a lock of its own, and everything in the feed) send theirs by hand.
- **What only some teams may know is told to those teams only.** An offer
  between two teams, a waiver claim and a draft queue are taken `quietly`
  and signal their own teams: a stream that ticked whenever someone put in
  a claim would give away the one thing blind bids hide. What was due and
  got settled on the way is the whole league's business and is told to it.
- **Stats are one signal for everyone**, sent when a sync wrote a game or a
  stat line. The hub waits a moment and tells every stream once, however
  many games a poll updated. Scores move as often as the provider is asked.
- **Nothing waits on a timer.** A pick whose clock ran out is made by the
  next request, so the draft room asks for the draft as the clock runs out
  and everyone is told of the pick it caused. While its stream is not
  working the draft room asks every two seconds, as it did before there was
  one. The sweep (see "Notices") makes the same pick within a minute when
  nobody asks, and the open pages hear of that the same way.
- **A stream ends after 15 minutes** and the page opens the next, which is
  when it is checked again that the person is signed in and has a team. It
  pings every 20 seconds; a page that has heard nothing for 50 opens a new
  one, and loads everything again after any gap. One account holds 10.
- **Not built yet:** saying who else is in the draft room, a mark on a page
  that is not live, and notifications on a phone for someone who has no
  page open (email is in "Notices").

## Notices

Word to someone who is not looking. So far it is email, about three things:
it is your pick, your team got a trade offer, your waiver claims were
settled.

- **A notice is a row, written by what it is about** (`notices`,
  `apps/api/src/notices/notices.ts`). Making a pick, offering a trade and
  settling a run each write theirs in the same transaction, so a notice
  exists exactly when the thing happened and never for one that was rolled
  back. Each has a key naming what it is about, and a second with the same
  key is not written: a pick is told of once however often a draft is
  paused and started again.
- **Sending is a separate step** (`notices/delivery.ts`). A worker takes
  the next waiting notice with a row lock that other workers skip, sends
  it, and marks it done in the same transaction. Two processes on one
  database never send the same one. A process that dies between the mail
  server's yes and the commit sends it again when it is back: twice,
  rarely, rather than not at all. A NOTIFY wakes the worker as a notice is
  committed, and it looks again every minute for the ones that failed.
- **A failed send is tried again** after 1, 5, 15 and 60 minutes, and then
  given up. Every notice also has a time after which it is no longer worth
  telling (a pick's deadline, three days for an offer, a day after a waiver
  run) and is dropped then, so a mail server that was down for a day, or a
  league caught up after months, does not send old news.
- **Who gets one.** Only an address its owner has confirmed, so word of a
  league never goes to a stranger's inbox. Each of the three can be turned
  off on the account page (`email_settings`; no row means all are on). One
  league sends one person the same kind of news at most every fifteen
  minutes, and one person gets at most ten notices an hour, so offering and
  withdrawing trades cannot fill someone's inbox. What was not sent keeps
  its reason (`notices.outcome`) for thirty days.
- **An email says where, not what.** It links to the league's draft, trades
  or waivers and names no league, team or person, by the rule above. The
  waiver email names the NBA players the team got and missed.
- **On the clock is for slow drafts**: those that give ten minutes or more
  for a pick. Under that a draft is played with everyone in the room and
  the email would come after the pick. It is sent when a pick's clock
  starts, and not to the person whose own request started it (they made the
  pick before, or started the draft): they are there.
- **The sweep settles what is due with nobody there**
  (`leagues/sweep.ts`). Everything with a deadline is still settled by the
  next request to its league, as of the moment it was due. That is no use to
  the person waiting to hear that the team before them ran out of time, so
  once a minute the server finds the leagues with a week to close, a pick
  whose clock ran out, a trade whose review ended or a waiver run with
  claims, and settles each as a request would. It decides nothing itself:
  late, twice or from two processes, the result is the same.
- **Without a mail server** notices are still written and are dropped
  unsent, and the account page does not offer the choices. In development
  they are printed to the API's log like every other email.
- **Two more kinds** tell of what others did: `trade_news`, to the team
  that made an offer when it is declined or accepted, and to both teams
  when a trade they agreed on goes through or is stopped (`close` in
  `leagues/trading.ts` decides who is told; an offer withdrawn, or ended by
  a counter-offer, is told to nobody), and `comment`, to whoever wrote a
  post when someone else comments under it.
- **Not built yet:** notifications on a phone, word of a comment under a
  move or of an answer to a comment, and a link in the email that turns it
  off without signing in.

## Lineups and weeks

- **A week is Monday to Sunday** by game day in US Eastern time, and is named
  by its Monday. It closes at noon Eastern on the Monday after, so Sunday
  night's games can still be dealt with the next morning
  (`apps/api/src/leagues/weeks.ts`).
- **One game per lineup slot counts each week.** A league sets how many guard,
  forward, center and utility slots a lineup has (2, 2, 1 and 2 unless
  changed); utility takes any position. The lineup cannot be larger than the
  roster.
- **Nobody sets starters beforehand.** After a player's game is over, his
  manager may lock that game into an empty slot the player fits, and chooses
  which. The chance lasts until the player's next game tips off or the week
  closes. This is the "lockout" style; the rules are in
  `apps/api/src/leagues/lineups.ts`.
- **A lock is final**, a player can be locked once a week, and only a game he
  was on the team for counts: he must have been added before it tipped off.
  Dropping him afterwards does not take the game back.
- **The commissioner can lock for any team**, as with rosters.
- **When a week closes, empty slots are filled** with the last game of the
  week of players nobody locked, choosing the combination worth the most
  (`fillOpenSlots`). A game the player sat out, or one worth nothing, fills
  no slot.
- **Nothing runs at the moment a week closes.** The next request that reads
  or changes the league's lineups or rosters closes what is due first, under
  the league's row lock (`leagues/closing.ts`). Because roster changes go
  through the same step, the fill always sees the rosters as they were at the
  close.
- **"Has his next game started" goes by the scheduled tip-off**, not by the
  game's status, so it does not depend on the data refresh being on time.
  Whether a game is over does go by its status.
- **An open week's score is worked out when asked for**, from the locked
  games' stat lines and the league's current scoring rules.
- **A closed week's score is final.** The close writes down what every locked
  game is worth (`lineup_locks.points`), and from then on that is the score:
  a later stat correction or rule change does not reach it. Because the close
  happens on the league's first request after noon on Monday, a correction
  that arrives before that request is still counted. A change to the scoring
  rules closes what is due first, under the old rules.
- **Not built yet:** the "free" style in which a team keeps a starting lineup
  and only starters' games can be locked.

## Matchups and standings

- **The commissioner makes the schedule** once the teams are in: a first week
  (this one or later) and a number of weeks, up to 30. Teams are paired as a
  round robin in a random order, which repeats with the sides swapped when
  the season is longer than one round (`apps/api/src/leagues/schedule.ts`).
  With an odd number of teams one has a bye each week.
- **A league with a schedule is closed**: nobody can join or leave, and no
  team can be removed, since any of those would break the pairings. The
  commissioner can discard the schedule until its first week closes, change
  the teams and make a new one. After that the schedule stays.
- **A matchup stores no score.** It is two teams and a week; each side's
  score is its lineup's points for that week, live while the week is open
  and frozen once it has closed. "Home" only decides which side a team is
  listed on.
- **Equal scores are a tie** in the regular season. Standings count wins,
  losses and ties from closed regular season weeks and sort by the share of
  games won with a tie as half a win, then by points scored, then by name so
  the order never wavers (`leagues/standings.ts`). A league can put head to
  head before points (`leagues.tiebreaker`): each of the teams that are
  level is given its record in the games among just those teams, and they
  are compared on that first. The playoff seeds are made by the same table,
  with the tiebreaker the league has when the regular season ends. A team that has not played
  yet sits between a win and a loss. A bye week counts for nothing.
- **The table also has the points each team left on the table** (see the
  feed's wrap-up for what that is), added up over the same weeks as its
  points. It ranks nothing. Weeks closed before it was written down are not
  in the sum, and the column is not shown until one week is.
- **Not built yet:** changing a schedule once the season is under way, and
  handing a team to a new owner, which is what a league will need when
  someone quits mid-season.

## The forecast

While a week is being played, every matchup shows each side's chance of
winning it and the score each is on course for. The rules are in
`apps/api/src/leagues/simulation.ts` (the playing out, no database) and
`leagues/forecast.ts` (what goes into it).

- **The rest of the week is played out 2,000 times.** In this game a score
  is not a sum of averages. A player with three games left can turn two of
  them down, and a bench player's good night can take a slot from a
  starter's bad one, and what both are worth depends on choices nobody has
  made yet. Playing the week through is the only way to count them. On a
  full-size league of real players it comes to about 380 points for a team
  whose seven best players' last games of the week are worth 260, and whose
  best possible week, with every result known beforehand, is worth 400.
- **A game to come is drawn from the player's last 30 games**, scored under
  the league's rules, so a league's bonuses are in it. Nothing is fitted to
  them: one of the thirty is picked.
- **A game in progress goes on from where it is.** The player's line so
  far, plus one of his thirty games for the share of the game still to play
  by the game clock: 20 points at the half on a usual night of 30 makes 35.
  The league's weights count the fractions; a bonus goes by the line rounded
  to whole numbers. A player who has not been on the floor yet may still
  come on, less likely the later it gets. A data source that does not say
  the period is replaced by the time since the tip-off.
- **The lineup says the same of each player on the floor**: what he has so
  far and what his game is heading for, which is the average of those thirty
  endings (`leagues/pace.ts`, which the forecast and the lineup share).
- **A game can be followed while it is played.** The lineup, and the
  reader's own lineup on the league's front page, list the players whose
  games are on under "Playing now": the game's score and clock, the
  player's line as a box score has it (minutes, points, rebounds, assists,
  steals, blocks, turnovers), what it is worth so far and what it is
  heading for. A player who has not been in the game is listed with the
  game and says so, and so does one picked up after the tip-off, whose
  game does not count. It is as fresh as the live poll (`LIVE_POLL_SECONDS`,
  thirty by default), and the page loads it again by itself: when the
  server says stats changed, or, on a page no stream reaches, every thirty
  seconds for as long as one of the team's games is on. The clock is
  shown in the data source's words, with the period put before a bare time.
- **He may sit it out.** A player on the injury report goes by what it says
  (out is no chance until the day he is expected back, questionable is even;
  the numbers are our reading of the words, in `forecast.ts`). Anyone else
  goes by how many of his team's last eight games he played in, the newest
  counting most, and never more than 19 in 20.
- **Each team is managed the same careful way.** A finished game is decided
  on at the last moment the rules allow, the player's next tip-off, knowing
  every result that is in. It is locked when the lineup to expect with it is
  at least the one to expect without it, where a player still waiting is
  worth what he would be with a slot to himself. That is a shortcut, since
  the best possible play cannot be worked out, but it gets within a few
  points in a hundred of knowing every result beforehand. Empty slots are
  filled at the close as the rules fill them.
- **A chance is every week of one team set against every week of the
  other**, level scores counting half to each. That is fair because a team's
  week does not depend on its opponent's in here: nobody plays for variance
  when behind.
- **Nothing runs on a timer.** A team's week is played
  out when the forecast is asked for, in about fifteen milliseconds, and the
  server remembers the latest few hundred by what went into them. The draws
  are seeded by what went in as well, so the same week gives the same
  numbers after a restart, and a page loaded twice does not show two
  different chances.
- **What it does not know:** that players' nights go together (teammates,
  a blowout, which also ends a starter's night early); that a roster may
  change before the week is out; and whether a manager will in fact be
  careful.
- **It is held against how weeks end.** The forecast itself is still not
  stored, with one exception: when a week closes, what it says of each
  matchup of the week that has just begun is written on the matchup (the
  home side's chance and both scores), before a game of that week is
  played. The record (`forecastRecord`) compares those with the frozen
  scores: how often the favorite won, the same in bands of how sure it was,
  and how far the scores ended from it. A close that comes more than an
  hour late writes nothing, so a week nobody saw begin is left out rather
  than judged by a forecast made with games already played. The note is
  made in a savepoint and a failure of it never stops a close.
- **It does not tell a manager what to do.** The forecast decides for every
  team whether a game is worth locking, and it would be easy to show that
  on the lineup page. That is left out on purpose: when to lock is the game.
  The wrap-up says afterwards what the best lineup would have been, and
  that is as far as it goes. Chances of making the playoffs are not
  forecast either, for now.

## Playoffs

- **Chosen with the schedule**: how many teams make them (none, or two up to
  the whole league, at most 16) and whether later rounds are reseeded. The
  `schedules` row holds both.
- **Single elimination, a week a round**, straight after the regular season.
  When the field is not a power of two the top seeds rest in the first round.
  The bracket math is in `apps/api/src/leagues/bracket.ts` and knows teams
  only by seed.
- **Seeds are the standings when the last regular season week closes**, and
  are written to `playoff_seeds` then. Nothing later changes them.
- **A round is made when the week before it closes**, as part of the close
  (`leagues/playoffs.ts`), because that is when its teams are known. Until
  then the schedule shows the round with no matchups.
- **Fixed or reseeded.** A fixed bracket keeps every team on the path it
  started on (1 plays 4, 2 plays 3, winners meet). Reseeded, the best seed
  left plays the worst seed left each round. The two differ only from five
  teams up.
- **A playoff matchup always has a winner.** Equal scores go to the team with
  the best single game, and if that is equal too, to the better seed.
- **The semifinal losers play for third** in the week of the final. With
  fewer than four teams there is no such game.
- **The standings stay the regular season's.** Playoff games do not count in
  them.
- **Not built yet:** two-week rounds and a consolation bracket. Teams that
  went out in the same round are placed by the regular season's table
  (`leagues/finish.ts`), not by a game.

## Feed

- **Each league has a feed** of what happened in it, newest first, which its
  members read, react to and comment on. Six kinds of thing are in it: a
  post a member writes, a roster move (an add, a drop, or a claim with the
  drop that made room and the bid), a trade, a matchup's result, a round
  of the draft, and a week's wrap-up.
- **The feed is written down, not worked out.** Whatever makes a thing happen
  adds a row to `feed_items` in the same transaction, through the helpers in
  `leagues/feeditems.ts`. A row holds no text of its own except for a post:
  it points at the trade, the matchup, the draft round or the week, and
  roster moves point back at it (`roster_moves.feed_item_id`). Reading the feed
  (`leagues/feed.ts`) looks the subject up as it is now, so a trade's item
  says where the trade stands today.
- **One item per thing, which moves.** A trade gets its item when the second
  team accepts and not before: an offer is the two teams' own business, and
  one that is declined or withdrawn never shows. When the trade ends (carried
  out, stopped by the commissioner, voted down, or fallen through) the same
  item goes back to the top with whatever was said under it. A draft round
  is one item that moves up with each pick. A week's matchups each get an
  item when the week closes, stamped with the moment it closed; the final's
  names the champion.
- **A week's wrap-up** goes in above its results when the week closes, which
  is noon Eastern on Monday and the first moment its scores are final. It
  names four teams: the best week and the worst (the highest and lowest
  scores), and the best and worst managed. How a team was managed is the
  points it left on the table: what it scored against the most it could
  have, which is the best lineup there was among the games its players had
  that week, picked with the week already over. A team could have had any
  one game from each player on its roster at the close, if he was on the
  team for it, and the game it did lock from a player who has left since.
  The worst managed team also gets the player it got the least out of: the
  game of his that never made the lineup, or the better one he had the week
  it locked another.
- **What could have been is written down at the close** (`team_weeks`, by
  `weighWeek` in `leagues/wrapup.ts`), because rosters change afterwards.
  The four teams are worked out when the feed is read, from that and the
  frozen scores. A line is left out when nobody stood out, a team that could
  have scored nothing is not counted as managed, and a week in which no
  lineup had a game in it gets no wrap-up. It judges with hindsight, so luck
  is in it: a manager who took a good game is marked down when the player
  has a better one later. Weeks closed before wrap-ups existed have none.
- **Two more lines need nothing written down:** the game of the week, which
  is the best single game in anyone's lineup (a better one nobody locked
  does not count), and the closest matchup, in a week that had two or more.
- **What the feed leaves out.** Players that change teams in a trade are in
  the trade's item, not listed again as moves. Why a trade fell through is
  for its two teams only; the feed just says that it did. Claims that lost
  stay private, as before.
- **Comments are flat**: up to 1,000 characters, 500 to an
  item. The feed shows the latest three under each item and the item alone
  has them all. Whoever wrote a comment can remove it, and so can the
  commissioner. There is no league setting to turn any of this off.
- **A reaction is any one emoji**, on an item or on a comment, once per
  person. The check (`leagues/emoji.ts`) asks whether the text is a single
  emoji as Unicode defines one, not whether it is on a list, so emoji newer
  than the server pass. An item or a comment takes 20 different emoji.
  Everyone sees who reacted with what.
- **A post** is up to 2,000 characters of plain text. Its writer or the
  commissioner can remove it, with its comments. Nothing else in the feed
  can be removed, since the rest is a record of what happened.
- **A reply is still a flat comment.** A comment may say which other comment
  under the same item it answers (`reply_to_id`); it stays in the one list,
  in the order written, and says "to Ana". If the answered comment is
  removed the reply stays and answers nothing.
- **A mention is read, not stored.** "@" and a member's name, in any case,
  is a mention (`leagues/mentions.ts`); the API gives where each stands in
  the body. The text is matched against the league's members each time it
  is read, so a changed name stops matching. Only people's names count, not
  team names.
- **One comment is one email at most** to a person: that it answers theirs,
  else that it is under their post, else that it names them. All three are
  the `comment` kind of notice and one setting. Changing a post or comment
  tells only those it names now and did not before.
- **Only the writer changes their words.** A post or a comment can be
  changed by whoever wrote it and by nobody else: the commissioner can take
  words away but not put others in someone's mouth. A changed one keeps its
  place and its time and carries `editedAt`, which the page shows as
  "(edited)". The earlier wording is not kept.
- **Order and paging.** Items sort by `at`, then by id. The column keeps
  milliseconds and no more, so the cursor a page hands out
  (`"<milliseconds>-<id>"`) says exactly where the next one starts.
- **Writing to the feed takes no league lock**, since nothing there changes a
  roster. An ended season's feed can be read and no longer written to. The
  next season starts with an empty one.
- **Leagues from before the feed** got theirs filled in by the migration,
  from the moves, trades, closed weeks and draft picks they already had.
- **Not built yet:** editing, replies to a comment, mentions, pictures, an
  email or a notification when someone comments, and league events beyond
  these (keepers, a change of settings, a new commissioner).

## Scoring

- **Rules are two things**: `weights`, the fantasy points for one of each
  stat, and `bonuses`, extra points for a game that reaches a mark.
  `packages/scoring` holds the schema and the math, and both apps use it.
- **Some categories are worked out, not stored.** Free throws missed is free
  throws attempted less free throws made. A derived category is a difference
  of two stored ones and nothing else (`NBA_DERIVED_FROM`), so it can be
  scored from summed stats and repeated in SQL, and games stored before it
  existed need no backfill. A stat line never carries one.
- **Flagrant and technical fouls are not scored**, because no box score we
  can get has them. balldontlie's only source for them is its play-by-play,
  which the plan a server uses does not include (it answers 401).
- **A bonus is a name, a point value, a list of tests and how many of them a
  game must pass.** A test is "at least N of a stat" or "at most N of a
  stat". That one shape covers a 40-point game (one test), a double-double
  (10 or more in any 2 of five stats), a 5x5 (5 or more in all five), a
  20-and-10 game, and five or more free throws without a miss (two tests,
  both needed). Points can be negative, to take points away.
- **Staying under a mark is only for a game he played in.** An empty stat
  line passes every "at most" test, so nothing scores the line of a player
  who sat out: the callers of `scoreStatLine` and `earnsBonus` leave it out,
  and the season query filters it. One who played a minute does pass, which
  is why the settings screen says to pair "at most" with a test to reach.
- **A game collects every bonus it earns.** A triple-double also gets the
  double-double bonus, as on the larger fantasy sites; a commissioner sets the
  values knowing they add up.
- **A bonus is judged on one game**, never on a week or a season.
- **Not possible yet:** tests for shooting percentages and for minutes
  played. Adding a kind of test means a new shape next to `atLeast` and
  `atMost` and the same test in the season query in `leagues/players.ts`.
- **Totals are exact.** Weights and bonus values have at most two decimal
  places and are summed as whole hundredths.
- **A league can have 20 bonuses**, each with up to 10 tests and a name of its
  own.

## NBA data

Nobody offers NBA data that is free, official and licensed for a public
fantasy app. The full comparison is in
[the provider research](../reports/NBA%20data%20provider%20options.md). What
follows from it:

- **All provider access goes through `StatsProvider`**
  (`apps/api/src/providers/types.ts`). An adapter fetches, validates and
  returns plain data; it never touches the database. Provider ids ("refs")
  stay inside the ingestion layer; everything else uses tmmaculate's own ids.
- **Adapters fail loudly.** A missing column or an unparseable stat raises an
  `invalid_response` error. A stat is never silently scored as zero.
- **ESPN's undocumented API is the development provider.** It is free, needs
  no key, and has live box scores and injuries. It is also unofficial: ESPN
  can change or block it at any time, and its terms of use do not permit
  automated access. Self-hosters who use it do so on their own responsibility.
  It refuses rented servers: the first tmmaculate server, at DigitalOcean,
  got HTTP 403 for every request (December 2026) while a developer's machine
  got answers.
- **balldontlie is the provider for a server** (`STATS_PROVIDER=balldontlie`).
  Its terms allow free fantasy apps and keeping the data. Each operator needs
  a key of their own (`BALLDONTLIE_API_KEY`): its ALL-STAR plan ($9.99 a
  month, 60 requests a minute, as of December 2026) has active players,
  per-game stat lines and injuries, which is what a league needs. The free
  plan has teams and games only.
- **What balldontlie does not say, the adapter does not make up.** It has no
  birth dates and no starters. It does not say why a player has no minutes,
  so a line with none is a player who did not play. A game does not carry
  its season type, so the play-in is asked for separately on April days, and
  a season's first and last day are the calendar's (October 1 to June 30),
  not the provider's.
- **Scores while games are on come from the same stat lines.** balldontlie's
  documentation says they are "realtime for in-progress games", on ALL-STAR,
  so the live job asks for each game's lines as it does for ESPN. Its GOAT
  plan ($39.99) has a "live box scores" endpoint that returns the whole day
  in one request; the adapter does not need it. How far behind the
  broadcast the lines run has not been measured.
- **Changing provider on a database that has data makes every player twice.**
  Teams are matched by name; players are not matched at all yet. Choose
  before the first sync, or start from an empty database.
- **The NBA's own endpoints are not used.** Their terms prohibit fantasy use
  and they block cloud servers. The app will not ship proxy or
  block-evasion support for any provider.
- **The public API serves fantasy data, not raw stats.** Leagues, rosters,
  matchups and fantasy points are ours to publish. Bulk box scores are not,
  under every licensed provider's terms.

### How NBA data is stored

- **Our own ids everywhere.** `teams`, `players` and `games` have ids we
  assign. Each provider's id for the same thing lives in a mapping table
  (`team_external_ids` and so on), so adding or switching a provider adds
  rows and never rewrites ids.
- **One stat line per player per game** in `player_game_stats`, holding the
  current truth. The counting stats are a JSON object in the shape
  `packages/scoring` consumes, so a new category needs no migration.
- **Corrections are logged, live updates are not.** A line changes freely
  while its game is live. Once it has been stored from a final box score, any
  later change is also written to `stat_corrections` with the values before
  and after.
- **Syncs are repeatable and all-or-nothing** (`apps/api/src/ingest/sync.ts`).
  Each fetches first and applies the result in one transaction; a rerun with
  nothing new writes nothing.
- **Fantasy points are never stored with the stats.** They are computed from
  a stat line and a league's rules, so changing rules or receiving a
  correction cannot leave stale points behind.
- **Every game is tagged with its season and stage**: preseason, regular,
  cup final, play-in or playoffs. All of them are stored with their box
  scores, and what counts for fantasy is decided when scoring, not when
  loading. The cup final is its own stage because it is the one cup game the
  league does not count as a regular season game. All-Star games and
  preseason games against clubs from outside the league are not stored.
- **Injuries are the current report only** (`player_injuries`): one row per
  listed player, removed when the provider stops listing them. No history.

Not built yet: a second provider's players are not matched to existing ones
(teams are, by name), and a stat line that a provider later removes stays
stored as it last was. When the game ends such a line is marked final with
the rest, so that the live poll does not wait for it.

### How NBA data is kept current

Set `STATS_PROVIDER` to `balldontlie` or `espn` and the API process does the
syncing itself (`apps/api/src/ingest/index.ts`). The figures below are
ESPN's; balldontlie is asked no faster than its plan allows
(`BALLDONTLIE_REQUESTS_PER_MINUTE`, 60 unless changed), so a first load of
three seasons takes it over an hour. The default is `none`, so a fresh install
contacts no provider until its operator chooses one.

| Job         | Runs                    | What it does                                                  |
| ----------- | ----------------------- | ------------------------------------------------------------- |
| reference   | daily                   | Teams and every roster.                                       |
| schedule    | every 6 hours           | Games from yesterday to two weeks ahead.                      |
| live        | every 30 seconds        | Scores and box scores of games in progress or about to start. |
| corrections | hourly, per game as due | Finished games again for 8 days, to pick up stat corrections. |
| injuries    | every 15 minutes        | The league-wide injury report.                                |
| catch-up    | every 15 seconds        | Whatever the jobs above do not reach. Usually nothing.        |

- **A new install backfills itself.** The catch-up job loads the season's
  whole schedule from the first day of preseason, then the box score of every
  finished game that has none, newest first. It makes at most 20 requests per
  run so the live job still gets its turn, and it records how far the schedule
  has got in `season_schedules`, so a restart carries on. From an empty
  database in December that is about 700 requests and ten minutes.
- **Then it loads the seasons before.** `HISTORY_SEASONS` (2 unless
  changed) says how many: their schedules, latest season first, and the box
  scores of their regular season games, which the draft's projections are
  worked out from. Each earlier season is about 1,500 requests, made once.
  Set it to 0 to keep only the current season.
- **It also repairs gaps.** If the server was off while games were played,
  catch-up notices the games still marked as scheduled, refreshes those days
  and fetches the box scores. Once nothing is missing it makes one request a
  day, to learn which season it is.
- **The live job is silent when nothing is on.** It asks the database which
  games are live, about to tip off, or finished without a final box score. If
  there are none it makes no requests. During games it costs one scoreboard
  request per game day and one box score request per game, each poll.
- **Jobs run one at a time**, in the order they come due, so two never write
  the same rows at once. On a first start that is the order of the table
  above.
- **A restart does not repeat the slow jobs.** The reference and schedule jobs
  record their last success in `job_runs` and wait out the rest of their
  interval after a restart.
- **Failures back off.** A failed job retries after a minute, doubling up to
  half an hour. A provider that is blocking us (403, 429) is left alone for
  half an hour at once. One game's box score failing does not hold up the
  other games; in catch-up, a game or day that keeps failing is retried less
  and less often, down to once a day.
- **One instance only.** Nothing coordinates schedulers across processes.
  Running two would double the requests, though the syncs themselves stay
  correct because each is one transaction. Moving the jobs to a Postgres-backed
  queue is the fix when it is needed. (The sweep and the sending of notices
  are safe in several processes already; see "Notices".)

`pnpm --filter @tmmaculate/api sync` still runs the same syncs by hand, for a
one-off repair or to load a few days without starting the server.

## The look

The web app is set like a newspaper's sports page, a direction called Box
Score while it was being chosen. It is what gives the app a face of its own
next to the dashboards of the big fantasy sites.

- **Paper, ink and one red.** Five colors, each a light and a dark value:
  paper, ink, a muted ink, a rule, and the red. Rules do the work of boxes:
  a heavy one opens a section, a hairline closes a row. The red marks what
  leads (the higher score, the tab being read) and what can be pressed.
- **Three typefaces**, all under the Open Font License and shipped with the
  app (`@fontsource`), so no page asks another site for anything: Barlow
  Condensed in capitals for names, headings and scores, Barlow for
  sentences, and IBM Plex Mono for every number, date and table heading.
- **Light and dark.** The app follows the device. The account page can fix
  it to one or the other; that choice is kept in the browser
  (`localStorage`), not in the account, since a phone and a desk can differ.
  `index.html` applies it before the app loads so the page never flashes.
- **The masthead** is on every page: the name, the date, and who is reading.
  On a league's pages it carries the league's tabs. The tabs are drawn by
  `LeagueLive`, which wraps every league page, and put into the masthead
  through a portal: drawn there, they ask for the league in the same render
  as the page under them, and the two share one request.
- **The league's front page leads with the reader's own matchup**: a
  headline written from the scores ("Glass Cleaners up 21.2 with two to
  lock"), the two scores between rules, then the reader's lineup. The
  headline is a few templates (`headline` in `matchups.tsx`), not written
  by anyone. The league's name stays the page's title for screen readers
  and is set small above it. On a wide screen the page is a broadsheet: the
  week in the main column, the standings and the rest beside it.
- **A matchup is a box score**: the scores, the week day by day like a
  line score, and both lineups slot by slot.
- **The browser's title** is the page's heading, then its league, then
  "tmmaculate": "Schedule · Friday Night Hoops · tmmaculate". It is read off
  the page as drawn (`useTitle` in `App.tsx`), so no page sets it.
- **The foot of every page** says the app is open source and links to its
  code and to the API's description. Nothing else in the app said where
  either is.
- **A drop-down lists names, not sentences.** What the chosen option means
  is written under the field (`Choice` in `ui.tsx`). A phone cuts a long
  line off in a closed drop-down, and then the choice cannot be read.

- **On a phone it installs like an app.** A manifest
  (`apps/web/public/manifest.webmanifest`), an icon drawn from the same
  rules (`icon.svg`, with PNGs made from it; `favicon.svg` is the same
  mark filling the square, for a browser's tab), and the browser's own bars
  colored as the paper. There is no service worker: everything the app
  shows is live, so there is nothing worth showing offline, and a cache of
  the app's files would only be one more thing to go stale. Browsers no
  longer ask for one before offering to install. A phone that has it
  installed gets a new version the way a browser tab does, on the next load.

All of it is one stylesheet (`apps/web/src/styles.css`) of plain classes, with
no CSS framework and no build step beyond Vite's.

## What is not decided yet

Each of these is deliberately left open until a feature needs it.

- **Opening the public instance to everyone.** It runs on balldontlie, since
  ESPN refuses the server, with sign-up by invitation. Decide
  before opening it up, once balldontlie has answered whether its cheaper tier
  updates during games and ESPN's stability has been watched for a while.
- **Notifications on a phone.** Notices are rows with one way out, email.
  Web push would be a second: a service worker, somewhere to keep each
  device's subscription, and a choice per person of which way they hear.
- **A component system.** The look is decided (see "The look") and lives in
  one stylesheet of plain classes. Whether the pages should share components
  beyond the few in `ui.tsx` is left until the stylesheet starts to hurt.
- **API docs UI.** The OpenAPI document is served today; a browsable reference
  is not.
