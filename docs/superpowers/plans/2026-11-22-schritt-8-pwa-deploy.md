# Schritt 8: PWA, Handy-Leistung, Deploy, Doku — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The game installs as a PWA and plays offline against the computer, runs smoothly on a mid-range phone, and goes live on `https://billard.celox.io` with the online duel. README and CLAUDE.md describe the live state.

**Architecture:**
- The PWA part follows Netzroller (`/Users/martin/claude/world-of-tennis`):
  - `manifest.webmanifest` and icons in `client/public`;
  - a `sw.js` whose precache list and version are injected at build time by a Vite plugin (`tools/sw-precache.ts` there; read it and adapt it);
  - registration only in production builds.
- The deploy follows Netzroller's `deploy/` as well: one systemd unit runs `dist-server/index.js` on `127.0.0.1:4279`, an nginx vHost with the wildcard certificate sits in front, and `deploy/deploy.sh [setup]` deploys only a clean git state.
- Nothing is stored on disk, so there is no backup timer.

**Tech Stack:** Vite, a hand-written service worker, playwright-core, systemd, nginx 1.24 (VPS), Node 20 (VPS).

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md`, sections „Grafik … Qualitätsstufen“, „PWA“, „Deploy“ and step 8. Project rules: `CLAUDE.md`. Infra rules: `/Users/martin/CLAUDE.md` (the VPS section; read the nginx/certbot warnings).

## Global Constraints

- Spec: „PWA (offline gegen KI spielbar), Service-Worker-Cache versioniert.“
- Spec: „Die Grafik läuft am Desktop mit 60 fps und auf einem Mittelklasse-Handy flüssig“; „auf dem Handy ohne SSAO und Tiefenunschärfe, mit kleineren Schatten.“
- Spec anti-goal: „ein Download über ca. 15 MB beim ersten Laden.“
- Spec deploy:
  - systemd `billard` (user `billard`, `127.0.0.1:4279`, sandboxed, `MemoryMax=512M`), Node 20;
  - nginx vHost `billard.celox.io` with the wildcard certificate (no DNS entry, no certbot);
  - `/ws` with Upgrade and `proxy_read_timeout 3600s`;
  - hashed assets immutable for 1 year, HTML no-cache, the header snippet;
  - nginx 1.24 → `listen 443 ssl http2;`;
  - `deploy/deploy.sh [setup]` deploys only a clean git state;
  - private repo `pepperonas/billard`.
- Afterwards, entries go in the project index (`/Users/martin/claude/CLAUDE.md`) and the VPS table (`/Users/martin/CLAUDE.md`).
- VPS rules from `/Users/martin/CLAUDE.md`:
  - before a new service, check the port with `ss -tlnp | grep 4279`;
  - never touch nginx while certbot runs (`pgrep -x certbot`);
  - `nginx -t` before every reload.
- Runtime dependencies on the VPS: `npm ci --omit=dev` (the `ws` package is not bundled).
- **Every command that changes the VPS is an outward action. The controller asks the user before the first one** (Task 5, Step 3), and again before anything else irreversible.
- Real devices: no `adb` or device commands against a phone. An Android emulator only with an explicit `-s <emulator>` serial; stop if a real device shows up.
- `shared/sim` is not touched: `npm run e2e:determinism` stays `OK baa02a3630e9fe4c`.
- Every new pin is mutation-checked once, and every new e2e check gets a counter variant.

### Rulings the plan fixes
- **Name and texts:** the title is „Billard“, the PWA name „Billard – 8-Ball & Snooker“, the short name „Billard“, `theme_color #0d1a14`, `background_color #0d1a14`, display `fullscreen` with `standalone` as fallback via `display_override`, `orientation any`.
- **Precache:**
  - the app shell (HTML, JS, CSS, workers, manifest, icons);
  - the media of the `low` and `medium` levels;
  - `high`/`ultra` media are stored on first use (runtime cache, same version).
  - The precache total must stay ≤ 15 MB; report the number.
- **Update:**
  - a new service worker waits until the page is at rest (not mid-stroke, not online in a running game);
  - then a quiet toast „Neue Version – neu laden“ / „New version – reload“ shows;
  - it never reloads by itself.
- **Offline:**
  - vs-computer, training and two-player modes work offline;
  - the „Online“ mode is disabled with the hint „Online braucht eine Verbindung“ / „Online needs a connection“ while `navigator.onLine` is false;
  - a running online game that loses its connection keeps the step-7 behaviour.
- **Legal:**
  - a `datenschutz.html` (DE, with a short EN section) states what is processed: in online play the IP address and the typed name, in memory only, gone when the room closes; settings in the browser's `localStorage`; no cookies, no tracking, no external requests;
  - the imprint is a link to `https://celox.io/impressum`;
  - both are linked from the start menu's footer.
  - No analytics: billard.celox.io is NOT added to the Umami `sub_filter` rollout. Note this in the docs.
- **Indexing:**
  - the page is indexable (own product);
  - add `robots.txt` (allow all, a sitemap line) and `sitemap.xml` with the start URL;
  - a link-preview image `og.png` (1200×630), rendered from the game itself with `?view=film&hud=0`, plus `og:`/`twitter:` meta.
- **Phone targets** (Chromium emulation, 390×844, DPR 3, touch, 4× CPU throttle, automatic quality):
  - `medium` is chosen;
  - idle aiming has a median frame time ≤ 33.4 ms;
  - the break has a median ≤ 33.4 ms with p90 ≤ 50 ms;
  - the first load (cold cache) transfers ≤ 15 MB;
  - first frame within 6 s on „Fast 4G“ throttling (≈ 9 Mbit/s, 60 ms RTT).
- **Stutter check** (parked from step 7, ruling R8): the „does not block the page“ checks compare the longest main-thread gap with and without the worker.
  - On a fast machine, a cheap stroke made the synchronous gap only 28 ms, so the relative 1.5× rule became flaky.
  - New criterion: the worker run has no long task over 50 ms, and its longest gap is ≤ 34 ms (two frames).
  - The synchronous counter variant must show a long task over 50 ms, so give it a stroke that is expensive enough: a full-power break.

## Review Focus

1. **A stale service worker serves an old `index.html` against new hashed assets after a deploy.** This shows up as 404s on a module import and a black screen. Old assets must stay reachable during the transition, and a new version must never break a running page. Test: build A, install the service worker, build B with a changed asset, reload. The page works, and the toast appears.
2. **The first visit while offline, or with the service worker still installing.** The page must not hang. It shows the loading text and works once the network is back.
3. **The phone in portrait with a notch / safe areas.** No HUD element may be covered, and the install prompt or toast must not cover the cue ball area. The `viewport-fit=cover` safe-area insets apply.
4. **nginx headers.**
   - The CSP must allow what the game really loads: workers from `self`, `blob:` if used, and `wasm-unsafe-eval` only if WebAssembly is really used (check the build).
   - Duplicate headers from Node and nginx must be hidden on one side.
   - `/ws` must get the real client address (`X-Real-IP`).
5. **A restart of the service while players are online.** Rooms are lost: both clients must show the step-7 „room gone“ message, not hang. Check it live after the first deploy with a planned restart.

---

### Task 1: Robust stutter checks

**Files:**
- Modify: `server/rooms.ts`, `tests/server/rooms.test.ts` (Step 1b), `e2e/run.mjs` (the three „does not block the page“ checks: break, snooker nomination, 8-ball call), `CLAUDE.md` (the e2e line)

**Interfaces:** none new.

- [ ] **Step 1:** Rewrite the three checks to the new criterion from the rulings (no long task over 50 ms with the worker, longest gap ≤ 34 ms). The synchronous counter variant (existing `&sync`/fallback flag; find it) uses a full-power break, so its long task is certainly over 50 ms. Keep the measurements and messages in the same style.
- [ ] **Step 1b (server, carried from the security review of `fix/rooms-security`):** (a) `Rooms.tick` serves expiries round-robin: keep a rotating start index across ticks so rooms late in the map are not starved under `MAX_EXPIRIES_PER_TICK = 1`; test with 5 rooms whose clocks all ran out — each gets its auto move within 5 ticks. (b) Rewrite the stalling-forfeit test in `tests/server/rooms.test.ts` (~330-352) without overwriting `room.clock`: let the other seat play or sit out its own turns and assert `rules.turn` at each step, so the third miss forfeits in a state the server really produces.
- [ ] **Step 2:** Run `npm run e2e -- --only=block` three times in a row and `node e2e/run.mjs --counter --only=block` once. All must be green, and every counter must fail with its own message. Also run them while the machine is busy; note the load average.
- [ ] **Step 3:** Run the full `npm run e2e` and `--counter`, then update CLAUDE.md.
- [ ] **Step 4: Commit** `test(e2e): stutter checks by long tasks and frame gaps, not a ratio`

---

### Task 2: PWA — manifest, icons, service worker, offline, update toast

**Files:**
- Create:
  - `client/public/manifest.webmanifest`
  - `client/public/icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `icon-180.png` (apple-touch). Render them with Chromium from the SVG with a script `tools/icons.mjs`, never with ImageMagick.
  - `client/src/sw.ts`, or `client/public/sw.js` with placeholders (follow Netzroller)
  - `tools/sw-precache.ts` (adapted from Netzroller, with tests)
  - `client/src/app/pwa.ts` (registration, update toast, the offline flag for the menu)
- Modify: `vite.config.ts` (plugin, `manualChunks` for three if useful), `client/index.html` (title, manifest, icons, theme), `client/src/ui/menu.ts` (online disabled offline), `client/src/i18n.ts`, `e2e/run.mjs`
- Test: `tests/tools/sw-precache.test.ts`, `tests/client/pwa.test.ts`, e2e

**Interfaces:**
- Produces:
  - `precachePlan(all: string[], read: (f: string) => Buffer): { list: string[]; content: string }`
  - `injectPrecache(source: string, files: string[], content?: string): string` (Netzroller signatures)
  - `createPwa(o: { win: Window; quiet: () => boolean; onUpdate: () => void }): { offline(): boolean; dispose(): void }`

- [ ] **Step 1: Failing tests.**
  - **precachePlan:**
    - it lists the app shell and the low/medium media, and leaves out high/ultra media and `og.png`;
    - the version changes when any listed file or any unhashed file changes;
    - the precache total over a real `dist/` stays ≤ 15 MB (the test builds once or reads `dist/` if present).
  - **pwa:**
    - the update toast only appears once `quiet()` is true;
    - `offline()` follows the online/offline events.
- [ ] **Step 2:** Run the tests and see them FAIL. **Step 3:** Implement. The service worker must handle these cases:
  - navigation requests go network-first with a cache fallback, so the HTML stays fresh online;
  - hashed assets are served cache-first;
  - media is served cache-first with the runtime fill;
  - on activate, old caches are deleted only after the new one is complete;
  - nothing intercepts `/ws`.
- [ ] **Step 4: e2e checks** (each with a counter variant):
  - **Installable:** the manifest loads and is valid (name, icons 192/512, maskable, `start_url`); the service worker is active after the first load. Counter: manifest link removed.
  - **Offline:** load once, `context.setOffline(true)`, reload. The game starts, a vs-computer stroke plays, and the „Online“ menu entry is disabled with the hint. Counter: the service worker not registered (`&nosw=1`, debug only).
  - **Update (Review Focus 1):**
    1. build A, load it, wait for the service worker;
    2. build B into the served dir with one changed text;
    3. reload; the page works without a 404 and the toast appears, at rest only.

    Counter: the toast suppressed.
  - **Phone in portrait with safe areas:** emulate insets of 47 px top and 34 px bottom (CSS env via a style override, or a device descriptor). No HUD button lies under the insets. Counter: the safe-area padding removed.
- [ ] **Step 5:** Run `npm test`, `npm run typecheck`, `npm run build`, `npm run e2e`, `--counter`. Report the precache size and the size of the first load.
- [ ] **Step 6: Commit** `feat(client): installable PWA, offline against the computer, quiet update`

---

### Task 3: Phone performance

**Files:**
- Modify: `e2e/perf.mjs` (a `--mobile` preset: 390×844, DPR 3, touch, 4× CPU, automatic quality; `--net=fast4g` for the first-load measurement), `client/src/render/quality.ts` / `levels.ts` only where a measurement shows the need, `CLAUDE.md` (measured values)

**Interfaces:** none new unless a fix needs one. If so, describe it in the report.

- [ ] **Step 1:** Measure the baseline with `npm run perf -- --mobile` (pool and snooker, idle aiming and the break) and with `--net=fast4g` for the first frame and the transferred bytes. Record the numbers.
- [ ] **Step 2:** If a target from the rulings is missed, profile it and fix the biggest cost. Change one thing at a time and measure again after each, interleaved with the old build (`--compare`).
  - Allowed levers: shadow-map size, post passes per level, pixel ratio per level, texture size per level, the number of lights, the AutoQuality thresholds.
  - Not allowed: anything in `shared/`.
  - Spec rule: on phones, no SSAO and no depth of field. Verify that `medium` has neither.
- [ ] **Step 3:** If an Android emulator is available (`adb devices` lists `emulator-*` only), run one manual check of the built page in its Chrome through `adb -s <emulator-serial>`: load, aim, strike, frame-rate overlay. Report what you saw. If a real device is listed, do NOT run any device command, and report that. If no emulator is available, skip this step and say so.
- [ ] **Step 4:** Make the performance checks permanent. Add an e2e check „phone preset: median frame ≤ 33.4 ms while aiming at medium“. Its counter variant forces `q=ultra` with DPR 3, which must miss the target. If the measurement is too noisy for a hard gate under load, report that and keep the check as a measurement printed by `npm run perf` instead (decide with numbers).
- [ ] **Step 5:** Record the measured values in CLAUDE.md (phone section). Run `npm test`, `npm run e2e`, `--counter`.
- [ ] **Step 6: Commit** `perf(client): phone preset measured and within target`

---

### Task 4: Legal page, meta, OG image, deploy files

**Files:**
- Create:
  - `client/public/datenschutz.html` and a minimal `legal.css` (the game's dark style, no external fonts)
  - `client/public/robots.txt`, `client/public/sitemap.xml`
  - `tools/og.mjs` (renders `dist/og.png` 1200×630 from `?view=film&hud=0&q=high` with Chromium after the build; add it to `npm run build` or a `postbuild`)
  - `deploy/billard.service`, `deploy/billard.celox.io.conf`, `deploy/deploy.sh`
- Modify: `client/index.html` (description, og/twitter meta, canonical `https://billard.celox.io/`), `client/src/ui/menu.ts` (footer links „Datenschutz“, „Impressum“), `client/src/i18n.ts`, `server/index.ts` (serve `.txt`/`.xml`, keep 404 for unknown paths)
- Test: `tests/server/server.test.ts` (robots, sitemap and datenschutz served; content types), a deploy-file lint test `tests/deploy/deploy.test.ts`

**Interfaces:** none.

The deploy files, after Netzroller (read `/Users/martin/claude/world-of-tennis/deploy/{netzroller.service,tennis.celox.io.conf,deploy.sh}` and adapt them; drop the backup and the Google env):
- **`billard.service`:**
  - `User=billard`, `WorkingDirectory=/opt/billard`, `ExecStart=/usr/bin/node dist-server/index.js`;
  - env `NODE_ENV=production PORT=4279 HOST=127.0.0.1 ROOT=/opt/billard/dist TRUST_PROXY=1`;
  - the same hardening block as Netzroller, without `StateDirectory` (nothing is written);
  - `MemoryMax=512M`, `Restart=on-failure`.
- **`billard.celox.io.conf`:**
  - port 80 → 301 to https; 443 `listen 443 ssl http2;` with the wildcard cert paths from the Netzroller file;
  - `client_max_body_size 16k`;
  - HSTS, nosniff, `X-Frame-Options DENY`, referrer policy, COOP, a permissions policy;
  - a CSP built from what the build really needs. Check: `worker-src 'self'`; `blob:` only if used; `wasm-unsafe-eval` only if `dist/` contains `.wasm` or the code instantiates WebAssembly; `img-src 'self' data: blob:` as needed; `manifest-src 'self'`; `connect-src 'self'` (same-origin wss is covered by `'self'` in current browsers; verify it in Chromium).
  - `location = /ws` with Upgrade, `X-Real-IP $remote_addr`, 3600 s timeouts;
  - `location /` proxies to 4279 with `proxy_hide_header` for any header both Node and nginx set (check which ones `server/index.ts` sets).
- **`deploy.sh`:**
  - refuses a dirty tree;
  - runs `npm test`, typecheck, `npm run build`, `npm run build:server`;
  - `setup`: checks the port is free on the VPS (`ss -tlnp | grep -q ':4279 ' && exit 1`), then creates the user, copies the unit and the vHost, links them, `daemon-reload`, `enable`;
  - rsyncs `dist dist-server package.json package-lock.json` to `/opt/billard`;
  - runs `npm ci --omit=dev --ignore-scripts`, `chown root:billard`, `chmod u=rwX,g=rX,o=`, restart, `is-active`;
  - `setup` again: refuses while certbot runs, then `nginx -t && systemctl reload nginx`;
  - finally `curl` the live URL.
  - `deploy.sh` prints every remote command before it runs it.

- [ ] **Step 1: Failing tests.**
  - The server serves `/robots.txt` (text/plain), `/sitemap.xml` (application/xml) and `/datenschutz.html`.
  - The deploy lint test parses the unit and the vHost as text and checks:
    - port 4279 in both, `listen 443 ssl http2;`, no `http2 on;`;
    - `/ws` has `proxy_read_timeout 3600s` and `X-Real-IP`;
    - the CSP has no `unsafe-inline` or `unsafe-eval`;
    - the unit has `MemoryMax=512M`, `NoNewPrivileges=true`, `ProtectSystem=strict`;
    - `deploy.sh` has `set -euo pipefail`, the dirty-tree check, the certbot guard and `nginx -t`.
- [ ] **Step 2:** Run them and see them FAIL. **Step 3:** Implement. **Step 4:** Run them and see them PASS.
  - Check the CSP locally: run `npm run server`, put a local nginx-free check in front by sending the same CSP header from the Node server behind a debug flag `--csp`, load the page in Chromium, play one stroke and one online create, and expect no CSP violation in the console. Remove nothing else.
  - Render `og.png` and look at it.
  - Run `npm run e2e`.
- [ ] **Step 5: Commit** `feat: privacy page, link preview, deploy files for billard.celox.io`

---

### Task 5: Go live (controller-led, user confirmation required)

This task is run by the controller, not a subagent, because each step is an outward action on the VPS.

- [ ] **Step 1:** Merge everything into `main` and push (already the practice). Check that the GitHub repo `pepperonas/billard` is private (`gh repo view --json visibility`).
- [ ] **Step 2:** Read-only checks on the VPS:
  - `ss -tlnp | grep 4279` must be empty;
  - `node --version` must be ≥ 20;
  - the wildcard cert files exist;
  - `pgrep -x certbot` must be empty;
  - `nginx -t` must pass.

  Report the results.
- [ ] **Step 3: Ask the user** for approval to run `deploy/deploy.sh setup` (it creates the user, the unit and the vHost and reloads nginx). Stop until they answer.
- [ ] **Step 4:** After approval, run `deploy/deploy.sh setup` and verify live:
  - `curl -sI https://billard.celox.io/` returns 200 with HSTS, the CSP and `no-cache` on the HTML;
  - a hashed asset is `immutable`;
  - `curl -sI http://billard.celox.io/` returns 301;
  - the WebSocket handshake on `wss://billard.celox.io/ws` works (`node -e` with `ws`: create a room, get `room`);
  - `systemd-analyze security billard` gives a score; report it.
- [ ] **Step 5:** Run a live e2e with two Chromium contexts against the live URL: create, join, break, the same hash, one reload/resume. Make the online e2e checks runnable with `--base=https://billard.celox.io --only=online`; a small change, done in Task 4 or here. Also the PWA checks against live (installable, offline after the first load).
- [ ] **Step 6:** Review Focus 5: ask the user before a planned `systemctl restart billard` during a live test room. Both clients must show „room gone“.
- [ ] **Step 7: Docs.**
  - **README:**
    - status row 8 → fertig;
    - the live URL at the top, replacing „noch nicht ausgerollt“;
    - install as an app;
    - offline play;
    - the deploy section (how to deploy, what runs where, the privacy statement);
    - the screenshots refreshed from the live build if anything changed.
  - **CLAUDE.md:** the deploy commands, the unit, the vHost, the CSP rationale, the measured phone values, the PWA rules (bump nothing by hand: the version comes from the build).
  - **`/Users/martin/claude/CLAUDE.md`:** project index entry `pool` → live at billard.celox.io.
  - **`/Users/martin/CLAUDE.md`:** a VPS table row `billard.celox.io` (`/opt/billard`, Node, port 4279, no state, deploy command, no Umami by design).

  Commit and push the repo docs. The two CLAUDE.md files outside the repo are not in git: edit them in place.
- [ ] **Step 8:** Final message to the user: the live link, the measured numbers, and the rulings.
