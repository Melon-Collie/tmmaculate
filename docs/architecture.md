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

| Area            | Choice                                 | Why                                                                              |
| --------------- | -------------------------------------- | -------------------------------------------------------------------------------- |
| Language        | TypeScript, strict, everywhere         | One language for API, web, scoring and the later React Native apps.              |
| Repo            | pnpm workspace monorepo                | Shared packages without publishing; one lockfile.                                |
| API             | [Hono](https://hono.dev) on Node       | Small, fast, standard `Request`/`Response`, runs anywhere.                       |
| API contract    | zod schemas via `@hono/zod-openapi`    | One schema validates requests, types handlers and produces the OpenAPI document. |
| Database        | Postgres                               | Concurrent writes (drafts, waivers), strong constraints, every host offers it.   |
| DB access       | Drizzle ORM and drizzle-kit migrations | Typed SQL, plain SQL migration files checked into the repo.                      |
| Web             | React and Vite, single-page app        | Largest contributor pool; skills and code carry to React Native.                 |
| Lint and format | Biome                                  | One fast tool, one config.                                                       |
| Tests           | Vitest                                 | Same runner for every package.                                                   |
| Packaging       | One Docker image                       | The API serves the built web app, so there is one thing to run.                  |
| CI              | GitHub Actions                         | Free for public repos.                                                           |
| License         | AGPL-3.0                               | Hosted forks must stay open.                                                     |
| First sport     | NBA                                    | Scoring and data model stay sport-agnostic where that is cheap.                  |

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

## What is not decided yet

Each of these is deliberately left open until a feature needs it.

- **Host** for the public instance. See [hosting.md](hosting.md).
- **NBA data provider.** Needs research into cost, live-score latency and
  whether the terms allow a public, self-hostable app.
- **Authentication.** Library, session model, and how API tokens work.
- **Realtime transport** for live drafts and scoring (WebSockets or
  server-sent events).
- **Background jobs** (stat ingestion, waivers, lineup locks): in-process
  scheduler or a Postgres-backed queue.
- **Web app libraries**: router, data fetching, styling and component system.
- **API docs UI.** The OpenAPI document is served today; a browsable reference
  is not.
