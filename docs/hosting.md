# Hosting

No host is chosen yet. Everything is built so that choosing one is a small,
reversible step.

## What exists today

- A `Dockerfile` that builds one image containing the API and the web app.
- `compose.yaml`, which runs that image with Postgres. This is also the
  self-hosting path.
- CI builds the image on every pull request and every push to `main`, starts
  it with a database and checks that it answers.

The image is not published anywhere yet. When a host is chosen, the `image`
job in `.github/workflows/ci.yml` gains two steps on pushes to `main`: push the
image to a registry (GitHub Container Registry is free for public repos), then
tell the host to run it. The host's credentials go in repository secrets.

## What the app needs from a host

- Run one long-lived container (live drafts will hold connections open, so
  scale-to-zero platforms are a poor fit).
- A Postgres database, with backups. The server keeps one connection open
  to hear its own NOTIFYs (see Live updates in
  [architecture.md](architecture.md)), so it needs a direct connection. A
  pooler that hands out a connection per transaction cannot do that, and a
  database that goes to sleep when idle will not while the server runs.
- A proxy that passes responses on as they are written, and ideally speaks
  HTTP/2 to browsers, for the event streams.
- HTTPS and a domain.

## Options

Prices were checked in December 2026 and change often. Verify before choosing.

| Option                                 | Rough monthly cost | Good                                                                           | Bad                                                                                                                                                            |
| -------------------------------------- | ------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fly.io**                             | $2 to $6           | Deploys from CI with one token. HTTPS and domains handled. No server to patch. | No free tier. Their managed Postgres starts around $38, so the database would be a free tier elsewhere or a second small machine you look after.               |
| **One small VPS** (Hetzner or similar) | $6 to $7           | Runs the same `compose.yaml` self-hosters use. Predictable price.              | You patch and back up the server. Hetzner's cheapest plans rose to about 6 EUR in June 2026 and were often unavailable to order through at least October 2026. |
| **Cloudflare Workers**                 | $0 to $5           | Cheapest, and very good at live connections.                                   | Means rewriting for Cloudflare's runtime and database, which gives up "one container anyone can run".                                                          |

Sources: [Fly.io plans](https://fly.io/plans),
[Fly.io PaaS pricing comparison](https://fly.io/learn/paas-pricing-compared/),
[Hetzner price adjustment](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/),
[Hetzner plan availability](https://www.bitdoze.com/hetzner-cloud-cost-optimized-plans/),
[Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

## Recommendation when the time comes

Start on Fly.io for the least operational work, and move to a VPS if the bill
or the database setup becomes annoying. Because the deliverable is a plain
image, moving is a change to one CI job, not to the app.
