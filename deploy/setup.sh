#!/usr/bin/env bash
# Turns a new Ubuntu or Debian server into a running tmmaculate. Run it as
# root, once; running it again later only refreshes the files it installed
# and keeps your settings and data. docs/deploy.md has the whole story.
#
#   curl -fsSL https://raw.githubusercontent.com/Melon-Collie/tmmaculate/main/deploy/setup.sh | bash
#
# To start out on a domain whose DNS already points here:
#
#   curl -fsSL .../deploy/setup.sh | DOMAIN=fantasy.example.com bash
set -euo pipefail

SOURCE="${TMMACULATE_SOURCE:-https://raw.githubusercontent.com/Melon-Collie/tmmaculate/main/deploy}"
DIR="${TMMACULATE_DIR:-/opt/tmmaculate}"
DOMAIN="${DOMAIN:-}"

say() { printf '\n==> %s\n' "$*"; }

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this as root (or with sudo)." >&2
  exit 1
fi
if ! command -v apt-get > /dev/null; then
  echo "This script is for Ubuntu and Debian. On another system, install Docker and follow docs/deploy.md by hand." >&2
  exit 1
fi
export DEBIAN_FRONTEND=noninteractive

say "Installing what the server needs"
apt-get -o DPkg::Lock::Timeout=300 update -qq
apt-get -o DPkg::Lock::Timeout=300 install -y -qq ca-certificates curl openssl ufw unattended-upgrades > /dev/null
if ! command -v docker > /dev/null || ! docker compose version > /dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh > /dev/null
fi
systemctl enable --now docker > /dev/null

say "Turning on security updates and the firewall"
# Security fixes install themselves; the firewall lets in SSH and the web only.
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
ufw allow OpenSSH > /dev/null 2>&1 || ufw allow 22/tcp > /dev/null
ufw allow 80/tcp > /dev/null
ufw allow 443 > /dev/null
ufw --force enable > /dev/null

# A small server runs out of memory when the image is unpacked next to a
# running app. Some swap gets it through.
if [ "$(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo)" -lt 1900 ] && [ "$(swapon --noheadings | wc -l)" -eq 0 ]; then
  say "Adding 1 GB of swap"
  fallocate -l 1G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile > /dev/null
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

say "Installing tmmaculate in $DIR"
mkdir -p "$DIR/backups"
chmod 700 "$DIR" "$DIR/backups"
for file in compose.yaml Caddyfile tmmaculate; do
  curl -fsSL "$SOURCE/$file" -o "$DIR/$file.new"
  mv "$DIR/$file.new" "$DIR/$file"
done
chmod 755 "$DIR/tmmaculate"
ln -sf "$DIR/tmmaculate" /usr/local/bin/tmmaculate

if [ ! -f "$DIR/.env" ]; then
  # The address this server is reached at, for the time before a domain.
  ADDRESS="${PUBLIC_IP:-$(ip -4 route get 1.1.1.1 2> /dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1)}')}"
  if [ -n "$DOMAIN" ]; then
    SITE_ADDRESS="$DOMAIN"
    APP_URL="https://$DOMAIN"
  else
    SITE_ADDRESS=":80"
    APP_URL="http://$ADDRESS"
    case "$ADDRESS" in
      10.* | 192.168.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].* | "")
        # Some providers give the machine a private address and pass the
        # public one on to it. Sign-in only works from the address in APP_URL.
        ADDRESS_NOTE="This server's own address ($ADDRESS) is not one the internet can reach.
Set APP_URL in $DIR/.env to http:// and its public address, then:   tmmaculate restart"
        ;;
    esac
  fi
  # The password is in it, so nobody but root may read it.
  touch "$DIR/.env"
  chmod 600 "$DIR/.env"
  cat > "$DIR/.env" <<EOF
# Settings of this tmmaculate server. After changing any: tmmaculate restart

# The database's password. Made up by the setup script; nothing else needs it.
POSTGRES_PASSWORD=$(openssl rand -hex 24)

# Where the app is served. \`tmmaculate domain NAME\` sets both of these.
SITE_ADDRESS=$SITE_ADDRESS
APP_URL=$APP_URL

# Who can make an account. "invite": the first person to sign up, and after
# that only people who come from a league's invite link. "open": anyone.
SIGNUPS=invite

# Where NBA data comes from. Until this is set there are no players.
#   balldontlie  a paid service whose terms allow fantasy apps. Put your own
#                key from balldontlie.io below; its ALL-STAR plan has what a
#                league needs
#   espn         ESPN's unofficial API: free, and it refuses many rented servers
#   none         loads nothing
STATS_PROVIDER=none
# BALLDONTLIE_API_KEY=

# Email, for confirming addresses, resetting forgotten passwords and telling
# people it is their pick. Without it nobody can reset a password. These are the settings for Resend; the
# password is an API key from resend.com, and the address must be at a domain
# you have verified there.
# SMTP_HOST=smtp.resend.com
# SMTP_PORT=465
# SMTP_USER=resend
# SMTP_PASSWORD=
# EMAIL_FROM=tmmaculate <no-reply@example.com>
EOF
fi

say "Starting tmmaculate"
STARTED=yes
docker compose --project-directory "$DIR" pull --quiet || STARTED=no
if [ "$STARTED" = yes ]; then
  docker compose --project-directory "$DIR" up --detach --remove-orphans --wait || STARTED=no
fi

# After the start above, so the first update cannot run into it.
say "Scheduling updates and backups"
cat > /etc/systemd/system/tmmaculate-update.service <<EOF
[Unit]
Description=Switch tmmaculate to the newest version
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=$DIR/tmmaculate update
EOF
cat > /etc/systemd/system/tmmaculate-update.timer <<'EOF'
[Unit]
Description=Look for a new version of tmmaculate every few minutes

[Timer]
OnCalendar=*:0/5
RandomizedDelaySec=30

[Install]
WantedBy=timers.target
EOF
cat > /etc/systemd/system/tmmaculate-backup.service <<EOF
[Unit]
Description=Save a copy of the tmmaculate database
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=$DIR/tmmaculate backup
EOF
cat > /etc/systemd/system/tmmaculate-backup.timer <<'EOF'
[Unit]
Description=Save the tmmaculate database every night

[Timer]
# Half past four in the morning, US Eastern, when no game is on.
OnCalendar=*-*-* 09:30:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now tmmaculate-update.timer tmmaculate-backup.timer > /dev/null

RUNNING_AT="$(grep -E '^APP_URL=' "$DIR/.env" | cut -d= -f2-)"
if [ "$STARTED" = no ]; then
  cat >&2 <<EOF

tmmaculate is installed but did not start; what went wrong is above.

If the image could not be fetched ("denied" or "unauthorized"), its package
is not public yet: see "Before the first server" in docs/deploy.md. Nothing
needs doing here afterwards. This server tries again every five minutes and
starts by itself, at $RUNNING_AT

Anything else:   tmmaculate status   and   tmmaculate logs app
EOF
  exit 1
fi
cat <<EOF

tmmaculate is running at $RUNNING_AT

  1. Open it and create your account. The first account needs no invite;
     everyone after that signs up from a league's invite link.
  2. When your domain's DNS points at this server:   tmmaculate domain NAME
  3. For NBA players and scores, and for email, fill in their lines in
     $DIR/.env, then:   tmmaculate restart
${ADDRESS_NOTE:+
$ADDRESS_NOTE
}
Run \`tmmaculate\` to see what else it can do. The database is saved every
night into $DIR/backups; turn on your provider's own backups as well, so a
copy exists somewhere other than this disk.
EOF
