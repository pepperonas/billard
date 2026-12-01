#!/bin/bash
# Nightly backup of the accounts' database (players and achievements).
# sqlite3 .backup rather than cp: the database runs in WAL mode, a plain copy can catch half a write.
set -euo pipefail
SRC=/var/lib/billard/billard.db
DST=/var/backups/billard
KEEP=30
mkdir -p "$DST"
chmod 700 "$DST"
[ -f "$SRC" ] || { echo "no database at $SRC"; exit 0; }
STAMP=$(date +%F)
sqlite3 "$SRC" ".backup '$DST/billard-$STAMP.db'"
sqlite3 "$DST/billard-$STAMP.db" "PRAGMA integrity_check;" | grep -q '^ok$' \
  || { echo "integrity check failed"; rm -f "$DST/billard-$STAMP.db"; exit 1; }
gzip -f "$DST/billard-$STAMP.db"
ls -1t "$DST"/billard-*.db.gz 2>/dev/null | tail -n +$((KEEP+1)) | xargs -r rm -f
echo "saved: $DST/billard-$STAMP.db.gz"
