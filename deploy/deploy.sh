#!/usr/bin/env bash
# Builds and deploys to billard.celox.io. Usage: deploy/deploy.sh [setup]
#   setup: first time only — user, systemd unit and nginx vHost (the wildcard certificate covers the name). Setup can be
#          run again after a partial failure: the port check is skipped while billard itself runs.
# Deploys only a clean tree on main that equals origin/main. Every remote command is printed before it runs.
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=root@69.62.121.168
DIR=/opt/billard
URL=https://billard.celox.io/
# Never touch nginx while certbot runs: its checkpoint and restore can leave nginx failed with an orphan master.
CERTBOT_GUARD="if pgrep -x certbot >/dev/null; then echo 'certbot is running, try again later' >&2; exit 1; fi"

remote() { echo "+ ssh $HOST $*" >&2; ssh "$HOST" "$@"; }
copy() { echo "+ scp $1 $HOST:$2" >&2; scp "$1" "$HOST:$2"; }

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree not clean: deploy only what is committed." >&2
  exit 1
fi
git fetch --quiet origin main
if [[ "$(git rev-parse --abbrev-ref HEAD)" != main ]]; then
  echo "Not on main: deploy only main." >&2
  exit 1
fi
if [[ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
  echo "main differs from origin/main: push or pull first." >&2
  exit 1
fi
npm test
npm run typecheck
npm run build
npm run build:server
node site/build.mjs site/dist

if [[ "${1:-}" == "setup" ]]; then
  remote "$CERTBOT_GUARD"
  # The port must be free: another service on 4279 would answer for billard.celox.io. When billard itself runs (setup
  # again after a partial failure), the listener is ours.
  remote "if ! systemctl is-active -q billard && ss -tlnp | grep -q ':4279 '; then echo 'port 4279 is taken' >&2; exit 1; fi"
  remote "id billard >/dev/null 2>&1 || useradd --system --home $DIR --shell /usr/sbin/nologin billard; mkdir -p $DIR"
  copy deploy/billard.service /etc/systemd/system/billard.service
  copy deploy/billard.celox.io.conf /etc/nginx/sites-available/billard.celox.io
  # Linked and tested at once: a broken vHost must not wait in sites-enabled for the next reload (certbot's renew hook).
  remote "$CERTBOT_GUARD; ln -sf /etc/nginx/sites-available/billard.celox.io /etc/nginx/sites-enabled/billard.celox.io && { nginx -t || { rm -f /etc/nginx/sites-enabled/billard.celox.io; exit 1; }; }"
  copy deploy/billard-backup.service /etc/systemd/system/billard-backup.service
  copy deploy/billard-backup.timer /etc/systemd/system/billard-backup.timer
  copy deploy/billard-backup.sh /usr/local/sbin/billard-backup.sh
  # enable --now: enabling alone does not start a timer, and the first night's backup would silently not happen
  remote "chmod 755 /usr/local/sbin/billard-backup.sh && systemctl daemon-reload && systemctl enable billard && systemctl enable --now billard-backup.timer"
fi

# Runtime dependencies first, into a staging directory: the running server keeps its node_modules until the swap.
remote "rm -rf $DIR/.next && mkdir -p $DIR/.next"
echo "+ rsync -az package.json package-lock.json $HOST:$DIR/.next/" >&2
rsync -az package.json package-lock.json "$HOST:$DIR/.next/"
# better-sqlite3 is native: its install script is skipped with the others, then run for it alone (prebuilt binary)
remote "cd $DIR/.next && npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null && npm rebuild better-sqlite3 >/dev/null"

# Only what runs, in an order that never lets a new page meet the old server (it would refuse the new version):
# 1. the bundles, without --delete: a page or tab still on the previous release loads its chunks, and the new ones
#    wait unused (deploy/prune-assets.sh removes what is older than that at the end);
# 2. the server, its staged dependencies swapped in, restart, wait until it answers;
# 3. only then the rest of dist/ (index.html, sw.js, manifest, ...): the new pages arrive when the new server runs.
# --delete-after --delay-updates: nothing disappears and nothing is half-written while files arrive.
# rsync creates only the last directory of the target: on the first deploy dist/ does not exist yet.
remote "mkdir -p $DIR/dist/assets"
echo "+ rsync -az --delay-updates dist/assets/ $HOST:$DIR/dist/assets/" >&2
rsync -az --delay-updates dist/assets/ "$HOST:$DIR/dist/assets/"
LIST=$(mktemp)
trap 'rm -f "$LIST"' EXIT
(cd dist/assets && find . -type f | sed 's|^\./||' | LC_ALL=C sort) > "$LIST"
copy "$LIST" "$DIR/assets.new"
# The health check asks the new server for one of the new bundles: index.html is not there yet on a first deploy.
PROBE=$(head -n 1 "$LIST")
echo "+ rsync -az --delete-after --delay-updates dist-server $HOST:$DIR/" >&2
rsync -az --delete-after --delay-updates dist-server "$HOST:$DIR/"

# Swap in the staged dependencies, lock the files down, restart and wait for the server to answer.
remote "cd $DIR && mv .next/package.json .next/package-lock.json . && rm -rf node_modules.old && { [ ! -d node_modules ] || mv node_modules node_modules.old; } && mv .next/node_modules node_modules && rm -rf .next node_modules.old"
remote "chown -R root:billard $DIR && chmod -R u=rwX,g=rX,o= $DIR"
remote "systemctl restart billard; for i in \$(seq 1 20); do if curl -fsS -o /dev/null 'http://127.0.0.1:4279/assets/$PROBE'; then echo 'billard answers'; exit 0; fi; sleep 0.5; done; echo 'billard does not answer after 10 s' >&2; journalctl -u billard -n 30 --no-pager; exit 1"

# The new server answers: now the pages that speak its version, then lock them down too and prune the old bundles.
echo "+ rsync -az --delete-after --delay-updates --exclude=/assets/ dist/ $HOST:$DIR/dist/" >&2
rsync -az --delete-after --delay-updates --exclude=/assets/ dist/ "$HOST:$DIR/dist/"
remote "chown -R root:billard $DIR/dist && chmod -R u=rwX,g=rX,o= $DIR/dist"
remote "bash -s -- $DIR" < deploy/prune-assets.sh

# Deploy bilingual landing page (site/dist -> /opt/billard/site/)
remote "mkdir -p $DIR/site/site $DIR/site/en $DIR/download"
echo "+ rsync -az --delay-updates site/dist/site/ $HOST:$DIR/site/site/" >&2
rsync -az --delay-updates site/dist/site/ "$HOST:$DIR/site/site/"
echo "+ rsync -az --delete-after --delay-updates --exclude=/site/ site/dist/ $HOST:$DIR/site/" >&2
rsync -az --delete-after --delay-updates --exclude=/site/ site/dist/ "$HOST:$DIR/site/"
remote "chmod o+x $DIR && chown -R root:billard $DIR/site $DIR/download && chmod -R u=rwX,g=rX,o=rX $DIR/site $DIR/download"

if [[ "${1:-}" == "setup" || "${1:-}" == "nginx" ]]; then
  copy deploy/billard.celox.io.conf /etc/nginx/sites-available/billard.celox.io
  remote "mkdir -p /etc/nginx/snippets; [ -f /etc/nginx/snippets/billard-download-latest.conf ] || touch /etc/nginx/snippets/billard-download-latest.conf"
  remote "$CERTBOT_GUARD; nginx -t && systemctl reload nginx"
fi
curl -fsS -o /dev/null -w "$URL %{http_code}\n" "$URL"
curl -fsS -o /dev/null -w "${URL}en/ %{http_code}\n" "${URL}en/"
curl -fsS -o /dev/null -w "${URL}play/ %{http_code}\n" "${URL}play/"

# Android: the app bundles the game offline, so a new major/minor version must ship it too (tools/android-due.mjs).
# A patch alone does not. ANDROID_RELEASE=1 forces a release, ANDROID_RELEASE=0 skips it.
ANDROID=$(node tools/android-due.mjs)
echo "android: $ANDROID"
if [[ "$ANDROID" == due* ]]; then
  WEB_V=$(node -p 'require("./package.json").version')
  tools/release-android.sh "$WEB_V" || { echo "android: release FAILED – the web is live, run tools/release-android.sh $WEB_V by hand" >&2; exit 1; }
  git add android/app/version.properties site/release/latest.json
  git commit -q -m "Android release $WEB_V" && git push -q || { echo "android: released, but committing the version bump failed – commit android/app/version.properties and site/release/latest.json" >&2; exit 1; }
  echo "android: $WEB_V live and committed"
fi
