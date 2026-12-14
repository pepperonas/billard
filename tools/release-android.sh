#!/usr/bin/env bash
# Builds, verifies, and publishes the signed Android APK (`io.celox.billard`) to https://billard.celox.io/download/.
# Usage:
#   tools/release-android.sh --dry-run [version]   Build, verify, write build/release/<v>/ + site/release/latest.json (no upload)
#   tools/release-android.sh [version]             Same + atomic upload to /opt/billard/download/ and nginx /download redirect
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DRY=0
if [[ "${1:-}" == "--dry-run" ]]; then DRY=1; shift; fi
V="${1:-$(node -p 'require("./package.json").version')}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "release: invalid version '$V'" >&2; exit 2; }

HOST=${HOST:-root@69.62.121.168}
DL=/opt/billard/download
SNIPPET=/etc/nginx/snippets/billard-download-latest.conf
EXPECTED_CERT_SHA256=b763cc69918c6cbd4eaf50de8048c206cae75d9d49b6ded473f4537a491df074
EXPECTED_DN="CN=Martin Pfeffer, O=celox.io, L=Munich, C=DE"
PROPS=android/app/version.properties

die() { echo "release: $*" >&2; exit 1; }
[[ -f keystore.properties ]] || die "keystore.properties missing in project root"

SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_HOME="$SDK"
BT="$(ls -1 "$SDK/build-tools" 2>/dev/null | sort -V | tail -n 1)"
[[ -n "$BT" ]] || die "no Android SDK build-tools found under $SDK/build-tools"
APKSIGNER="$SDK/build-tools/$BT/apksigner"
AAPT2="$SDK/build-tools/$BT/aapt2"

cur_name="$(sed -n 's/^versionName=//p' "$PROPS")"
cur_code="$(sed -n 's/^versionCode=//p' "$PROPS")"
if [[ "$cur_name" != "$V" ]]; then
  next_code=$((cur_code + 1))
  printf 'versionCode=%s\nversionName=%s\n' "$next_code" "$V" > "$PROPS"
  code="$next_code"
else
  code="$cur_code"
fi
echo "release: building offline 3D game bundle for Android assets"
npm run build >/dev/null
rm -rf android/app/src/main/assets/game
mkdir -p android/app/src/main/assets/game
rsync -a --exclude='og.jpg' --exclude='sw.js' dist/ android/app/src/main/assets/game/

echo "release: building io.celox.billard v$V (versionCode $code)"
(cd android && ./gradlew :app:assembleRelease)
APK=android/app/build/outputs/apk/release/app-release.apk
[[ -f "$APK" ]] || die "APK not found at $APK"

# Verify signature & certificate pinning
"$APKSIGNER" verify "$APK" >/dev/null || die "apksigner verify failed"
cert_out="$("$APKSIGNER" verify --print-certs "$APK")"
dn="$(echo "$cert_out" | sed -n 's/^Signer #1 certificate DN: //p' | head -n 1)"
cert="$(echo "$cert_out" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | head -n 1)"
[[ "$dn" == "$EXPECTED_DN" ]] || die "unexpected signing DN '$dn'"
[[ "$cert" == "$EXPECTED_CERT_SHA256" ]] || die "unexpected signing cert '$cert'"

badging="$("$AAPT2" dump badging "$APK")"
grep -q "^package: name='io.celox.billard' versionCode='$code' versionName='$V'" <<<"$badging" || die "badging package/version mismatch"
min_sdk="$(sed -n "s/^sdkVersion:'\([0-9]*\)'.*/\1/p" <<<"$badging" | head -n 1)"
[[ -n "$min_sdk" ]] || min_sdk=28
grep -q "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'" <<<"$badging" || die "REQUEST_INSTALL_PACKAGES missing"

OUT="build/release/$V"
rm -rf "$OUT" && mkdir -p "$OUT"
NAME="billard-$V.apk"
cp "$APK" "$OUT/$NAME"
sha="$(shasum -a 256 "$OUT/$NAME" | cut -d' ' -f1)"
size="$(wc -c < "$OUT/$NAME" | tr -d ' ')"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

node -e '
const [v, code, sha, size, minSdk, cert, now, outPath] = process.argv.slice(1)
const manifest = {
  versionCode: Number(code),
  versionName: v,
  url: `https://billard.celox.io/download/billard-${v}.apk`,
  sha256: sha,
  size: Number(size),
  minSdk: Number(minSdk),
  signingCertSha256: cert,
  publishedAt: now,
  notes: {
    de: `Billard v${v} – 8-Ball & Snooker mit 3D-Physik, Touch- & Controller-Unterstützung und automatischen Updates.`,
    en: `Billard v${v} – 8-Ball & Snooker with 3D physics, touch & controller support, and built-in self-updates.`,
  },
}
require("fs").writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n")
' "$V" "$code" "$sha" "$size" "$min_sdk" "$cert" "$now" "$OUT/latest.json"

mkdir -p site/release
cp "$OUT/latest.json" site/release/latest.json
cat > "$OUT/billard-download-latest.conf" <<EOF
location = /download {
    return 302 https://billard.celox.io/download/$NAME;
}
location = /download/ {
    return 302 https://billard.celox.io/download/$NAME;
}
EOF
echo "release: verified $OUT/$NAME ($size bytes, sha256 $sha)"

if [[ $DRY == 1 ]]; then
  echo "release: dry-run complete (no upload)."
  exit 0
fi

if ssh "$HOST" 'pgrep -x certbot >/dev/null'; then die "certbot is running, try again later"; fi
ssh "$HOST" "mkdir -p $DL /etc/nginx/snippets"
scp -q "$OUT/$NAME" "$HOST:$DL/.$NAME.part"
ssh "$HOST" "set -e; cd $DL; echo '$sha  .$NAME.part' | sha256sum -c --quiet; mv -f .$NAME.part $NAME"
scp -q "$OUT/latest.json" "$HOST:$DL/.latest.json.part"
ssh "$HOST" "set -e; cd $DL; mv -f .latest.json.part latest.json; chmod o+x /opt/billard && chown -R root:billard $DL && chmod -R u=rwX,g=rX,o=rX $DL"
scp -q "$OUT/billard-download-latest.conf" "$HOST:/etc/nginx/snippets/.billard-download-latest.conf.new"
ssh "$HOST" "set -e; mv -f /etc/nginx/snippets/.billard-download-latest.conf.new $SNIPPET && nginx -t && systemctl reload nginx"
# Prune APKs beyond newest 5
ssh "$HOST" "cd $DL && ls -1t billard-*.apk 2>/dev/null | tail -n +6 | xargs -r rm -f --"
# The landing page names the APK version: rebuild and upload it with the new latest.json.
deploy/push-site.sh "$HOST"
echo "release: live at https://billard.celox.io/download/$NAME"
