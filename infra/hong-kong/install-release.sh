#!/usr/bin/env bash
set -euo pipefail

# Atomic release installer for /srv/tokenrank on Ubuntu 24.04.
# Never touches /srv/shihanai, /etc/shihanai, or shihanai-api.service.

[[ "$(id -u)" == 0 ]] || { echo "Run as root" >&2; exit 1; }

RELEASE_TARBALL="${1:?Usage: install-release.sh <release-tarball.tgz>}"
RELEASE_ID="$(date +%Y%m%d-%H%M%S)"
RELEASE_DIR="/srv/tokenrank/releases/${RELEASE_ID}"

id -u tokenrank >/dev/null 2>&1 || useradd --system --home /srv/tokenrank --shell /usr/sbin/nologin tokenrank
install -d -o tokenrank -g tokenrank -m 0750 /srv/tokenrank/releases /var/lib/shihanai-tokenrank /var/log/shihanai-tokenrank /var/backups/shihanai-tokenrank
install -d -o root -g root -m 0750 /etc/tokenrank

mkdir -p "$RELEASE_DIR"
tar -xzf "$RELEASE_TARBALL" -C "$RELEASE_DIR"
chown -R tokenrank:tokenrank "$RELEASE_DIR"

if [[ ! -f /etc/tokenrank/tokenrank.env ]]; then
  cat >/etc/tokenrank/tokenrank.env <<'EOF'
HOST=127.0.0.1
PORT=3100
TOKENRANK_DB_PATH=/var/lib/shihanai-tokenrank/tokenrank.db
PUBLIC_BASE_URL=https://www.shihanai.com/tokenrank
PUBLIC_OPENAPI_KEY=shihanai-tokenrank-v1
EOF
  chmod 0640 /etc/tokenrank/tokenrank.env
  chgrp tokenrank /etc/tokenrank/tokenrank.env
fi

install -m 0644 "$RELEASE_DIR/infra/hong-kong/shihanai-tokenrank.service" /etc/systemd/system/shihanai-tokenrank.service
ln -sfn "$RELEASE_DIR" /srv/tokenrank/current
systemctl daemon-reload
systemctl enable shihanai-tokenrank
systemctl restart shihanai-tokenrank

for _ in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3100/tokenrank/api/health >/dev/null 2>&1; then
    echo "✓ shihanai-tokenrank healthy on 127.0.0.1:3100 (release $RELEASE_ID)"
    curl -fsS http://127.0.0.1:3100/tokenrank/api/health
    echo ""
    exit 0
  fi
  sleep 0.5
done

echo "✗ shihanai-tokenrank failed health check" >&2
journalctl -u shihanai-tokenrank -n 40 --no-pager >&2
exit 1
