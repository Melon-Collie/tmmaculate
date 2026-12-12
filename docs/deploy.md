# Putting tmmaculate on a server

This is how to run tmmaculate for real people: one small rented server that
holds the app, its database and the web server in front of them. It costs
about what the server does, usually $5 to $7 a month, plus a domain name.

What you end up with:

- The app at `https://your-domain`, with a certificate that renews itself.
- New versions installed by themselves, a few minutes after they reach `main`.
- The database saved every night, and the operating system's security fixes
  installed as they come out.
- Sign-up by invitation: you make the first account, and after that only
  people who open a league's invite link can make one.

[hosting.md](hosting.md) says why it is built this way.

## Before the first server

Servers fetch the app as an image that CI publishes from `main`, at
`ghcr.io/melon-collie/tmmaculate`. GitHub makes a new package private, and a
server cannot fetch a private one. So, once, after the first push to `main`
that publishes it:

1. On GitHub, open your profile, then **Packages**, then **tmmaculate**.
2. **Package settings**, and at the bottom **Change visibility**: public.

Running your own fork? Your CI publishes `ghcr.io/YOUR-NAME/tmmaculate`. Make
that one public, and see "A fork" below.

## 1. Rent a server

Any provider's small server does (Hetzner, DigitalOcean, Vultr, Linode and so
on). Choose:

- **Ubuntu 24.04** (Debian 12 or newer works too).
- **1 GB of memory or more.** 2 GB is comfortable. The app uses about 100 MB
  and three seasons of NBA data about 50 MB of disk.
- Intel/AMD or ARM, whichever is cheaper. The image is built for both.
- Your SSH key, so you can log in. Turn on the provider's backups or
  snapshots while you are there: they are the copy that survives the server.

## 2. Set it up

Log in as root and run:

```bash
curl -fsSL https://raw.githubusercontent.com/Melon-Collie/tmmaculate/main/deploy/setup.sh | bash
```

If your domain's DNS record already points at the server, start on the
domain straight away:

```bash
curl -fsSL https://raw.githubusercontent.com/Melon-Collie/tmmaculate/main/deploy/setup.sh | DOMAIN=fantasy.example.com bash
```

It takes a few minutes. The script
([deploy/setup.sh](../deploy/setup.sh), short enough to read first):

- installs Docker, and turns on automatic security updates and a firewall
  that lets in SSH and the web only;
- adds 1 GB of swap if the server has less than 2 GB of memory;
- puts three files in `/opt/tmmaculate` (`compose.yaml`, `Caddyfile` and the
  `tmmaculate` command) and writes the settings file `.env` there, with a
  database password it makes up;
- schedules the updates and the nightly backup;
- starts everything and prints the address.

Running it again later is safe. It refreshes the three files and leaves your
settings and data alone.

At a provider whose servers have a private address of their own (AWS, Google
Cloud, Oracle), the script cannot know the public one and says so. Give it:
`... | PUBLIC_IP=203.0.113.7 bash`, or start on a domain.

## 3. Make your account

Open the address the script printed and create your account. **Do this right
away:** the first account needs no invitation, so it should be yours.

Without a domain the address is `http://` and the server's number. That is
fine for a look, but passwords travel unencrypted until step 4, so do that
before you invite anyone, and change your password afterwards if you made it
over `http://`.

## 4. Give it a domain

1. Buy a domain anywhere. In its DNS settings add an **A record** for the name
   you want (`fantasy.example.com`, or the bare domain) with the server's
   address. At Cloudflare, switch the record to "DNS only".
2. Wait until the name answers with the server's address
   (`dig +short fantasy.example.com`). Usually minutes.
3. On the server:

   ```bash
   tmmaculate domain fantasy.example.com
   ```

The web server fetches the certificate by itself within a minute, and from
then on the app is at `https://fantasy.example.com` only. Sign in again
there; accounts and leagues are untouched.

**The same site under `www`, or any other name.** The app lives at one
address. To have `www.example.com` send people on to it, add an A record for
that name too, wait until it answers, and run:

```bash
tmmaculate redirect www.example.com
```

It takes several names at once, and `tmmaculate redirect none` stops it. A
server set up before this existed needs the setup command from step 2 run
once more first; that fetches the new files and leaves your settings and
data alone.

## 5. Turn on NBA data

Until you do, the app has no players. Data comes from
[balldontlie](https://www.balldontlie.io), a paid service whose terms allow
fantasy apps. (ESPN's unofficial API, which development uses, refuses rented
servers.)

1. Create a balldontlie account and subscribe to its **ALL-STAR** plan for the
   NBA ($9.99 a month in December 2026). The free plan has no players or
   stats. Copy your API key from its dashboard.
2. On the server, open `/opt/tmmaculate/.env` and set:

   ```bash
   STATS_PROVIDER=balldontlie
   BALLDONTLIE_API_KEY=your key
   ```

3. `tmmaculate restart`.

Teams and players show within a couple of minutes. This season's games and
stats follow, and then the two seasons before, which the draft's rankings
are worked out from: a bit over an hour in all. To watch it:

```bash
docker logs tmmaculate-app-1 2>&1 | grep -E "NBA data|ingest" | tail -20
```

A line saying `Refused with HTTP 401` means the key is wrong or its plan
does not include what was asked for.

## 6. Turn on email

Without email nobody can reset a forgotten password, addresses are not
confirmed, and nobody is told that it is their pick, that they got a trade
offer or how their waiver claims went. Any provider's SMTP settings work; these are the steps for
[Resend](https://resend.com), whose free plan is more than a league needs.

1. Create a Resend account and add your domain under **Domains**. It shows a
   few DNS records. Add them where you added the A record, and wait for
   Resend to say the domain is verified.
2. Under **API Keys**, create a key that may only send.
3. On the server, open `/opt/tmmaculate/.env` (`nano /opt/tmmaculate/.env`),
   remove the `#` from the five email lines and fill in two of them:

   ```bash
   SMTP_HOST=smtp.resend.com
   SMTP_PORT=465
   SMTP_USER=resend
   SMTP_PASSWORD=the key from step 2
   EMAIL_FROM=tmmaculate <no-reply@fantasy.example.com>
   ```

   The address in `EMAIL_FROM` must be at the domain Resend verified.
4. `tmmaculate restart`, then `tmmaculate logs app`. It says what email is
   sent through, and complains right there if the key or host is wrong.

The key stays in that file on your server. It is never in the repository or
on GitHub.

## 7. Invite your league

Create a league and send its invite link. Whoever opens it can make an
account and gets a team. Someone who comes to the front page without a link
is told that accounts are by invitation.

To let anyone sign up, set `SIGNUPS=open` in `.env` and `tmmaculate restart`.

## Looking after it

Everything is one command on the server:

| Command                    | What it does                                            |
| -------------------------- | ------------------------------------------------------- |
| `tmmaculate status`        | What is running, and whether the app answers            |
| `tmmaculate logs [name]`   | Follow the logs of `app`, `db` or `caddy` (all without) |
| `tmmaculate update`        | Fetch the newest version now                            |
| `tmmaculate restart`       | Start again with the settings in `.env`                 |
| `tmmaculate domain NAME`   | Serve the app at `https://NAME` from now on             |
| `tmmaculate redirect NAME` | Send whoever opens `https://NAME` on to the app         |
| `tmmaculate backup`        | Save the database now                                   |
| `tmmaculate backups`       | List the saved copies                                   |
| `tmmaculate restore FILE`  | Replace the database with a saved copy                  |

**Updates.** Every five minutes the server looks for a newer image and
switches to it. A switch restarts the app, which takes a few seconds; open
pages reconnect by themselves, and a draft's clock is in the database, so it
does not lose time. The database's migrations run as the new version starts.
To stay on one version instead, set `IMAGE` in `.env` to an exact one (every
commit on `main` is published as `ghcr.io/melon-collie/tmmaculate:` followed
by the commit's full id) and `tmmaculate restart`. That is also how to go
back if a new version misbehaves, as long as it made no migration.

**Backups.** A copy of the database is written to `/opt/tmmaculate/backups`
every night at 09:30 UTC, and the newest 14 are kept. Those copies are on the
same disk as the database. The provider's backups (step 1) cover losing the
server; to keep copies yourself as well, fetch them from your own computer:

```bash
scp 'root@fantasy.example.com:/opt/tmmaculate/backups/*.dump' .
```

**Restoring.** `tmmaculate backups` lists the copies and
`tmmaculate restore /opt/tmmaculate/backups/FILE` puts one back, after
asking. Everything since that copy is gone, so take a `tmmaculate backup`
first if the current state is worth anything. A copy that cannot be read
changes nothing.

**Moving to another server.** Take a backup, copy it and `.env` to the new
server's `/opt/tmmaculate` (make the folder first), run the setup script
there, `tmmaculate restore` the copy, and point the DNS record at the new
address.

**Knowing when it is down.** Point any uptime monitor (UptimeRobot, Better
Stack, your provider's) at `https://your-domain/api/v1/health`. It answers
200 when the app and the database are both up.

**The operating system.** Security fixes install themselves. Some only take
effect after a restart, so `reboot` now and then, at an hour when no game is
on. Everything starts again by itself.

## A fork

The setup script and the compose file name this repository. For your own:

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR-NAME/tmmaculate/main/deploy/setup.sh |
  TMMACULATE_SOURCE=https://raw.githubusercontent.com/YOUR-NAME/tmmaculate/main/deploy bash
```

The compose file still asks for this repository's image. To run the one your
fork publishes, add `IMAGE=ghcr.io/your-name/tmmaculate:latest` (small
letters) to `/opt/tmmaculate/.env` and run `tmmaculate update`.

## Without the script

On another system, or to do it by hand: install Docker, copy
`deploy/compose.yaml` and `deploy/Caddyfile` into a folder, and write a
`.env` next to them with at least:

```bash
POSTGRES_PASSWORD=something long and random
SITE_ADDRESS=fantasy.example.com
APP_URL=https://fantasy.example.com
```

Then `docker compose up -d`. Ports 80 and 443 must be reachable. Updates,
backups and the firewall are then yours to arrange; `deploy/tmmaculate` shows
the commands the script's timers run.

## What this does not do yet

- Copies of the database somewhere off the server, other than the provider's
  own backups.
- Error reporting. Errors are in `tmmaculate logs app`.
- More than one server. One is enough for a long time.
