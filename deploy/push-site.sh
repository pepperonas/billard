#!/usr/bin/env bash
# Builds the bilingual landing page (site/dist) and uploads it to /opt/billard/site/. It shows the Android version from
# site/release/latest.json, so deploy.sh and tools/release-android.sh both run it: after an app release the page
# must name the new APK. Usage: deploy/push-site.sh [host]
set -euo pipefail
cd "$(dirname "$0")/.."
HOST=${1:-${HOST:-root@69.62.121.168}}
DIR=/opt/billard
remote() { echo "+ ssh $HOST $*" >&2; ssh "$HOST" "$@"; }

node site/build.mjs site/dist
remote "mkdir -p $DIR/site/site $DIR/site/en $DIR/download"
echo "+ rsync -az --delay-updates site/dist/site/ $HOST:$DIR/site/site/" >&2
rsync -az --delay-updates site/dist/site/ "$HOST:$DIR/site/site/"
echo "+ rsync -az --delete-after --delay-updates --exclude=/site/ site/dist/ $HOST:$DIR/site/" >&2
rsync -az --delete-after --delay-updates --exclude=/site/ site/dist/ "$HOST:$DIR/site/"
remote "chmod o+x $DIR && chown -R root:billard $DIR/site $DIR/download && chmod -R u=rwX,g=rX,o=rX $DIR/site $DIR/download"
