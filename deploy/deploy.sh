#!/usr/bin/env bash
# Builds and deploys to billard.celox.io. Usage: deploy/deploy.sh [setup]
#   setup: first time only — user, systemd unit and nginx vHost (the wildcard certificate covers the name).
# Every remote command is printed before it runs.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=root@69.62.121.168
DIR=/opt/billard
URL=https://billard.celox.io/

remote() { echo "+ ssh $HOST $*" >&2; ssh "$HOST" "$@"; }
copy() { echo "+ scp $1 $HOST:$2" >&2; scp "$1" "$HOST:$2"; }

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree not clean: deploy only what is committed." >&2
  exit 1
fi
npm test
npm run typecheck
npm run build
npm run build:server

if [[ "${1:-}" == "setup" ]]; then
  # The port must be free: another service on 4279 would answer for billard.celox.io.
  remote "if ss -tlnp | grep -q ':4279 '; then echo 'port 4279 is taken' >&2; exit 1; fi"
  remote "id billard >/dev/null 2>&1 || useradd --system --home $DIR --shell /usr/sbin/nologin billard; mkdir -p $DIR"
  copy deploy/billard.service /etc/systemd/system/billard.service
  copy deploy/billard.celox.io.conf /etc/nginx/sites-available/billard.celox.io
  remote "ln -sf /etc/nginx/sites-available/billard.celox.io /etc/nginx/sites-enabled/billard.celox.io && systemctl daemon-reload && systemctl enable billard"
fi

# Only what runs: the built game, the built server and the runtime dependencies.
echo "+ rsync -az --delete dist dist-server package.json package-lock.json $HOST:$DIR/" >&2
rsync -az --delete dist dist-server package.json package-lock.json "$HOST:$DIR/"
remote "cd $DIR && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null && chown -R root:billard $DIR && chmod -R u=rwX,g=rX,o= $DIR && systemctl restart billard && sleep 1 && systemctl is-active billard"
if [[ "${1:-}" == "setup" ]]; then
  # Never touch nginx while certbot is running: it can leave nginx failed with an orphan master.
  remote "if pgrep -x certbot >/dev/null; then echo 'certbot is running, reload nginx later' >&2; exit 1; fi; nginx -t && systemctl reload nginx"
fi
curl -fsS -o /dev/null -w "$URL %{http_code}\n" "$URL"
