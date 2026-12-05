# Roadmap

Rough order, not dates. Each milestone should leave the app usable for
something real.

## 0. Foundation (done)

Monorepo, strict TypeScript, lint, tests, CI, Docker image, compose file,
database migrations, generated OpenAPI document.

## 1. Accounts and leagues

- Choose and add authentication.
- Create a league, invite people, join a league, name a team.
- League settings model (sport, team count, roster slots, scoring rules).

## 2. NBA data

- Done: provider research, the `StatsProvider` interface and an ESPN adapter
  (teams, rosters, games, box scores, injuries).
- Tables for teams, players and games with our own ids, and a mapping from
  each provider's ids to them.
- Ingest teams, players and the schedule.
- Ingest box scores, first after games finish, then live by polling.
- Detect and record stat corrections after games end.
- balldontlie adapter.

## 3. Scoring

- Per-league custom rules for points leagues, built on `packages/scoring`.
- Bonuses and thresholds (double-doubles, 40-point games).
- Weekly head-to-head matchups and standings.
- Category and rotisserie formats.

## 4. Rosters

- Positions and lineup slots, lineup locks at tip-off.
- Add and drop, waivers (rolling priority and FAAB), trades.

## 5. Draft

- Live snake draft with a pick clock and autodraft.
- Auction draft, keeper and dynasty options.

## 6. Public API

- Personal API tokens and rate limits.
- Browsable API reference.
- Versioning and deprecation policy; webhooks.

## 7. Launch

- Pick a host and add the deploy job ([hosting.md](hosting.md)).
- Backups, monitoring, error reporting.
- Installable web app (PWA) and notifications.

## Later

- iPhone and Android apps (React Native).
- More sports.
