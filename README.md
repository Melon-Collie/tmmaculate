# tmmaculate

Open source fantasy sports: no ads, no gambling, a documented public API, and
scoring rules you can actually customize. NBA first, other sports later.

**Status: early.** You can create an account, start a league, invite people
by link, set its scoring rules and bonuses, add and drop NBA players, and lock
their games into your lineup each week. A commissioner can schedule a season
of weekly head-to-head matchups, with standings and playoffs, run a
snake or linear draft with a pick clock, queues, auto-pick and keepers, and
start the next season when one ends. Teams trade players and draft picks,
with the commissioner or a league vote reviewing trades if the league wants
that. Waivers go by a rolling priority order or by blind bids, as the league
sets them. Each league has a feed of its moves, trades, results and draft
picks, where members post, comment and react with emoji. Pages update by
themselves: a pick, a trade or a basket shows without a reload. The server can
load and keep current NBA teams, players, injuries, games and box scores. See
the [roadmap](docs/roadmap.md).

## Run it locally

You need Node 22 or newer, [pnpm](https://pnpm.io/installation) and Docker.

```bash
cp .env.example .env
pnpm install
pnpm db:up
pnpm dev
```

The web app is at http://localhost:5173 and the API at http://localhost:3000.
With no mail server set, `pnpm dev` prints the emails it would send (address
confirmation, password reset, word that it is your pick) to the API's log, links included.

The API's OpenAPI document is at http://localhost:3000/api/openapi.json, and
the reference for the sign-in endpoints at
http://localhost:3000/api/auth/reference.

| Command                              | What it does                                                |
| ------------------------------------ | ----------------------------------------------------------- |
| `pnpm dev`                           | API and web app with reload                                 |
| `pnpm check`                         | Lint, typecheck and unit tests                              |
| `pnpm test:int`                      | Integration tests against the Postgres in `.env`            |
| `pnpm format`                        | Fix formatting and lint issues                              |
| `pnpm build`                         | Production builds of the API and web app                    |
| `pnpm db:generate`                   | Write a migration after editing `apps/api/src/db/schema.ts` |
| `pnpm --filter @tmmaculate/api sync` | Load NBA teams, players, games and box scores by hand       |

NBA data is off by default. Set `STATS_PROVIDER` in `.env` and the API
loads the season so far and the two seasons before it (`HISTORY_SEASONS`),
then keeps teams, rosters, injuries, the schedule and
box scores current while it runs. There are two sources. `espn` is ESPN's
unofficial API: free, no key, fine on your own computer, and refused from
most rented servers. `balldontlie` is a paid service whose terms allow
fantasy apps; it needs your own key (`BALLDONTLIE_API_KEY`) and is the one
for a server. Read ["NBA data"](docs/architecture.md#nba-data) before you
turn either on.

## Self-host it

**On a server, for your league:** rent a small Ubuntu server and run one
command. You get HTTPS, nightly backups and new versions installed by
themselves. [docs/deploy.md](docs/deploy.md) has the steps.

```bash
curl -fsSL https://raw.githubusercontent.com/Melon-Collie/tmmaculate/main/deploy/setup.sh | bash
```

**On your own computer, to try it:** one container serves the web app and
the API; it needs a Postgres database. From a clone:

```bash
POSTGRES_PASSWORD=change-me docker compose up -d --build
```

Then open http://localhost:3000. Database migrations are applied on startup.
Add `STATS_PROVIDER=espn` to load NBA data (or `balldontlie` and your key).

If people reach it at any other address, set `APP_URL` to that address
(`APP_URL=https://fantasy.example.com`), or signing in will be refused. Behind
a reverse proxy, also set `TRUSTED_PROXIES` to the proxy's address so sign-in
rate limits count each visitor separately. `SIGNUPS=invite` lets only people
a league invited make an account.

To let people reset a forgotten password and confirm their address, give it a
mail server. Any provider's SMTP settings work:

```bash
SMTP_HOST=smtp.example.com
SMTP_USER=...
SMTP_PASSWORD=...
EMAIL_FROM="tmmaculate <no-reply@example.com>"
```

Without those it sends no email: nobody can reset a password, or hears
that it is their pick in a slow draft.
`.env.example` lists every setting.

## Layout

```
apps/api          HTTP API (Hono, Postgres via Drizzle). Serves the web build in production.
apps/web          Web app (React, Vite).
packages/scoring  Fantasy scoring rules and math, shared by the API and the web app.
deploy/           Running it on a server: compose file, setup script, the `tmmaculate` command.
docs/             Architecture, deployment, hosting, roadmap.
```

More detail: [architecture](docs/architecture.md),
[deployment](docs/deploy.md), [hosting](docs/hosting.md),
[contributing](CONTRIBUTING.md).

## License

[AGPL-3.0](LICENSE). If you run a modified copy as a service, you must publish
your changes.
