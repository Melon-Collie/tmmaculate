# Hosting

tmmaculate runs on one small rented server (a VPS): the app, its database and
the web server in front of them, started by one compose file.
[deploy.md](deploy.md) is the step by step; this page is why.

## How it is put together

- A `Dockerfile` builds one image containing the API and the web app. CI
  builds it on every pull request, starts it with a database, then starts it
  again the way a server runs it (`deploy/compose.yaml`, behind Caddy) and
  checks that it answers, backs up and restores.
- On a push to `main`, CI publishes the image to GitHub's container registry
  (free for public repositories) for Intel and ARM servers, as `latest` and
  under the commit's id.
- **Servers fetch; nobody pushes to them.** A timer on the server looks for a
  newer image every five minutes and switches to it. So GitHub holds no key
  to any server, a server needs no open port but the web's and SSH, and
  every self-hoster's server updates the same way ours does.
- [Caddy](https://caddyserver.com) is the web server: it gets and renews the
  HTTPS certificate with no configuration beyond the domain's name, speaks
  HTTP/2 and HTTP/3, and passes event streams on as they are written.
- Postgres runs on the same machine, in the same compose file, reachable by
  the app only. The server script saves it every night; the provider's
  backups cover losing the machine.
- Secrets (the database password, the mail provider's key) are in one file
  on the server, `/opt/tmmaculate/.env`, and nowhere else.

`compose.yaml` at the top of the repository is the other one: for trying
tmmaculate on your own computer and for development.

## What the app needs from a host

- Run one long-lived container (open pages hold a connection each, so
  scale-to-zero platforms are a poor fit).
- A Postgres database, with backups. The server keeps one connection open
  to hear its own NOTIFYs (see Live updates in
  [architecture.md](architecture.md)), so it needs a direct connection. A
  pooler that hands out a connection per transaction cannot do that, and a
  database that goes to sleep when idle will not while the server runs.
- A proxy that passes responses on as they are written, and ideally speaks
  HTTP/2 to browsers, for the event streams.
- HTTPS and a domain.

## Why one server

Once a database is counted it costs no more than the alternatives, the price
does not move with use, and it is the same thing a self-hoster runs, so the
path the project recommends is the path it uses. The price is looking after a machine; `deploy/setup.sh` automates the
parts that can be (security updates, firewall, backups, new versions). What
was weighed:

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

## When one server stops being enough

Because the deliverable is a plain image and the database a plain Postgres,
moving is small: a managed Postgres takes a new `DATABASE_URL` (it must allow
a direct connection, see above), and a platform that runs containers takes
the image. Two things assume one app process today and would need work for
more: the scheduler that refreshes NBA data, and the count of emails per
address. Live updates already work across processes.
