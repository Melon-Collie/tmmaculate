# Roadmap

Rough order, not dates. Each milestone should leave the app usable for
something real.

## 0. Foundation (done)

Monorepo, strict TypeScript, lint, tests, CI, Docker image, compose file,
database migrations, generated OpenAPI document.

## 1. Accounts and leagues (done, basic)

- Done: accounts with email and password (Better Auth).
- Done: create a league, invite people by link, join and name a team, rename
  or leave, and commissioner settings (name, size, scoring rules).
- Done: plain, mobile-friendly screens for all of it.
- Done: email over SMTP, to confirm an address and to reset a forgotten
  password.
- Done: an account page to change your display name and your password.
- Done: a visual design ("Box Score": the app set like a newspaper's sports
  page), in light and dark, with a league's sections as tabs on every page.

- Done: commissioner mode. The commissioner's powers over other teams are
  put away until asked for, so the app is the same for them as for anyone.

- Done: handing a league to another commissioner, and a team to a new
  owner by a link, at any point in the season.

- Done: changing the email address of an account, with the password.

## 2. NBA data (done, on ESPN and balldontlie)

- Done: provider research, the `StatsProvider` interface and an ESPN adapter.
- Done: a balldontlie adapter, for servers, which ESPN refuses. Each
  operator brings a key.
- Done: tables with our own ids and provider-id mappings, and a log of stat
  corrections.
- Done: the server keeps the data current by itself (`STATS_PROVIDER`):
  rosters, schedule and injuries on timers, games in progress every 30
  seconds, and finished games again for a week to pick up corrections.
- Done: a new install backfills the season so far and the two regular
  seasons before it, and gaps left by downtime are repaired.
- Done: games are tagged by season and stage (preseason, regular, cup final,
  play-in, playoffs).

Left for when they are needed:

- Matching one provider's players to another's, so an installation can
  change provider without starting over.
- Measuring, on a game night, how far behind the broadcast balldontlie's
  stat lines run.

## 3. Scoring

- Done: per-league custom rules for points leagues, built on
  `packages/scoring`.
- Done: bonuses a commissioner builds (double-doubles, 40-point games, 5x5 or
  anything made of "at least N of a stat" and "at most N of a stat").
- Done: free throws missed as a category, worked out from the stored ones.
- Done: weekly head-to-head matchups on a round-robin schedule the
  commissioner makes, results frozen when the week closes, and standings
  (wins, losses, ties, points for and against).
- Done: playoffs after the regular season. Single elimination, a week a
  round, for as many teams as the commissioner picks, with a fixed or a
  reseeded bracket and a game for third place.
- Bonus tests for shooting percentages and for minutes played.
- Flagrant and technical fouls. They need play-by-play, which takes a higher
  balldontlie plan and one more request for every game.
- Done: head to head as the standings tiebreaker, where a league wants it.
- Divisions.
- Two-week playoff rounds and a consolation bracket.
- Changing a schedule once the season has started.
- Category and rotisserie formats.

## 4. Rosters (started)

- Done: a player list per league with each player's fantasy points under the
  league's rules, searchable and filtered by position (G, F, C).
- Done: a player listed at two positions (a "G-F" wing, an "F-C" big) fits a
  lineup slot of either.
- Done: a commissioner can correct a player's positions for the league, for
  the centers a data source calls forwards.
- Done: a list of corrected positions that ships with the app and every
  league starts from (`apps/api/src/ingest/positionlist.ts`). It has
  balldontlie's forwards, guards and centers gone through once.
- Done: a page for each player, reached from his name wherever it is shown:
  who has him, his NBA team's next games, each game of a season with its
  stats and fantasy points, and his regular seasons added up.
- Done: add a free agent, drop a player, a roster size the commissioner sets,
  commissioner edits to any team, and a history of moves.
- Done: lineups in the "lockout" style. A league sets its slots (guards,
  forwards, centers, utility); after a player's game his manager can lock it
  into a slot until his next game tips off; empty slots are filled when the
  week closes. Each team has a score for the week.
- Left: the "free" lock style, where a team keeps a starting lineup and only
  starters' games can be locked, as a league setting.
- Done: a forecast of the week being played. Each side's chance of winning
  its matchup and the score it is on course for, from playing the rest of
  the week out: every game each player has left and the bench count, not
  only the starters' last games. A game in progress counts from what the
  player has done in it so far.
- Done: the lineup says of a player on the floor what he has so far and what
  his game is heading for.
- Done: following a game while it is played: the score and the clock, and
  each player's line, on the lineup and on the league's front page.
- Done: checking the forecast against how weeks really ended. What it says
  of each matchup when a week begins is written down, and the schedule page
  says how often its favorite has won and how far the scores ended from it.
- Not planned: telling a manager which game to lock. When to lock is the
  game, and the app stays out of it. Playoff chances are not planned for
  now either.
- Done: trades of players and draft picks between two teams, reviewed by
  nobody, the commissioner or a league vote, as each league sets it.
- Done: waivers, as each league sets them: none, a rolling priority order
  or blind bids out of a season's budget, with dropped and undrafted players
  held for a number of days and other free agents either added at once or
  claimed. Claims are settled once a day.
- Done: an email when a waiver run settles your claims, saying whom you got.
- Done: the hour of the daily run is the league's to choose.
- Done: the commissioner setting the waiver order or a team's budget by hand.
- Done: an email when your team gets a trade offer, and when a trade of
  yours is answered, goes through or is stopped.
- Done: a trade deadline, a day the league sets.
- Done: counter-offers, which decline the offer they answer.

## 5. Draft (started)

- Done: a snake or linear draft the commissioner sets up and runs, with a
  time limit per pick from 30 seconds to 24 hours, private queues, auto-pick,
  pausing, and taking a pick back.
- Done: players ranked for the draft on three seasons under the league's
  rules, recent games counting more, so a draft before opening night works.
- Done: keepers, from none to the whole roster (dynasty). Each costs the
  team its last pick.
- Done: the draft board, every pick in a grid of teams and rounds, during
  the draft and after it. A pick shows the moment it is made.
- Done: a rookie is ranked by where he went in the NBA draft, going by what
  the last two classes scored as rookies, until he has games of his own.
- Done: an email when you are on the clock, in a draft that gives ten
  minutes or more for a pick.
- Done: traded picks. The team that owns a pick makes it, in the place of
  the team it started with.
- Left: a keeper costing the round he was drafted in, auction drafts.

## 5a. Seasons (started)

- Done: the commissioner starts the next season, a new league with the same
  settings, teams and owners; the old one stays as read-only history.
- Done: picks of next season's draft can be traded ahead of time and follow
  the league into it.
- Done: a draft order from last season's finish, worst first.
- Done: the league's history: each season's places and champion, everyone's
  record over all of them, and the best week anyone has had.

## 5b. League feed (started)

- Done: a feed per league of roster moves, trades, matchup results and draft
  rounds, with posts any member can write.
- Done: comments on anything in the feed, and reactions with any emoji on
  items and on comments. The commissioner can remove a comment or a post.
- Done: a wrap-up of every week when it closes: the best and the worst week,
  and the best and worst managed team, by the points each left on the table.
- Done: the wrap-up also has the game of the week and the closest matchup,
  and the standings add up the points each team has left on the table.
- Done: whoever wrote a post or a comment can change it, and it says that it
  was changed.
- Done: a comment can answer another, and "@" with a member's name mentions
  them in a post or a comment.
- Left: pictures.
- Done: an email when someone comments on your post, answers your comment
  or mentions you.
- Left: word of a comment on your move, or of an answer to your comment.

## 5c. Live updates (started)

- Done: every page of a league updates by itself when something in it
  changes: the draft room, rosters, trades, waivers, the feed, and scores
  while games are on.
- Done: what is due is settled within a minute with nobody there (a pick
  whose time ran out, a waiver run, a week's close), and word of it goes
  out by email. Each kind can be turned off on the account page.
- Left: who else is in the draft room, and notifications on a phone (see
  Launch).

## 6. Public API

- Done: personal API tokens, made on the account page, read-only or
  read-and-write, with a limit on how fast one may ask.
- Done: a reference to read in the app (`/reference`), drawn from the
  server's own OpenAPI document, with how a script signs in and two
  examples.
- Done: a token can be made for one league only.
- Done: a guide to read in the app (`/guide`): signing in, what answers
  look like, and the usual things a script does, with examples.
- Versioning and deprecation policy; webhooks.

## 7. Launch (started)

- Done: one command turns a new server into a running installation with
  HTTPS, nightly backups and automatic updates ([deploy.md](deploy.md)). CI
  publishes the image the servers fetch.
- Done: sign-up by invitation, for running a private installation.
- Left: copies of the database off the server, error reporting.
- Left: opening sign-up to everyone, which waits on the NBA data source.
- Done: the web app installs on a phone's home screen, with its own icon.
- Left: notifications on a phone, which need a service worker and somewhere
  to keep each device's subscription. Email is done.

## Later

- iPhone and Android apps (React Native).
- More sports.
