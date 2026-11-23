# Feinschliff nach dem Start — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Fix what the user found in the live game:
- the camera hides the struck balls;
- spin and elevation cannot be reset;
- the elevation display is wrong;
- the clacks sound thin;
- the balls feel light;
- the cue ball seems to get a "boost";
- potted balls are not shown.

Also add the rule variant „Offiziell (WPA) / Kneipe“ for 8-ball.

**Architecture:** almost all of it is client presentation. `shared/sim` stays untouched (determinism `OK baa02a3630e9fe4c`), except for Task 8, and only if that investigation proves a physics bug. The rule variant lives in `shared/rules` and `shared/game`, so the AI, the server and online play follow it.

**Evidence:**
- Investigation of 2026-11-23, summarised in `/private/tmp/claude-501/-Users-martin-claude-pool/7dc80cbc-c18b-4eb1-acae-a8bd167462e0/scratchpad/findings.md` (camera, reset, degree display, sound, weight).
- `…/scratchpad/boost-findings.md` (the boost comes from the slow-motion ramp; physics is energy-safe; the tv lean adds to it).
- Every task brief quotes the numbers it needs, so implementers do not need to read these files.

## Global Constraints
- The DOM rule from step 5 holds: no `display`/`[hidden]` change while a stroke starts or runs; use `visibility`.
- UI texts in DE and EN.
- Every new e2e check has a counter variant that fails with its own message. Every new pin is mutation-checked once. Keep the CLAUDE.md counter total correct.
- No regression above 1 ms/frame (`npm run perf -- --interactive --compare`). The phone gate stays green.
- `npm test`, `npm run typecheck`, `npm run e2e` and `--counter` stay green.

## Review Focus
1. **The computer's turn and online replays use the same camera path.** Framing all moving balls must hold for them as well.
2. **Reduced motion and replay:** the camera rules must not reintroduce jumps under `prefers-reduced-motion`, and the replay from tv must still work.
3. **The rule variant must reach every place that judges a frame:** client, worker, AI search, server, and the `gameHash`. If the two online players or the server disagree on it, their hashes split.
4. **Spin and elevation state per player in hot-seat play:** the reset and the "restore after the computer" must not mix the two people's values.

---

### Task 1: Camera follows the struck balls
**Files:** `client/src/render/camera.ts`, `client/src/app/session.ts`, `client/src/game/controller.ts` (only if needed), tests, `e2e/run.mjs`.

Findings and the binding fixes:
- **A, the user's complaint.** The aim stroke pose frames only the cue start and the first object ball (`session.ts:~985`, `camera.ts:176-191`). A moving ball was off-screen in 26–73 % of moving frames, and on the computer's stroke in 72 % at 1440 and 96 % at 390.
  - New stroke framing: the pose fits every ball that moves during the stroke. Use their whole path: the playback knows every snapshot, so take the bounding box of all moving balls over the stroke, padded by R plus the safe-HUD margin.
  - Do not chase per frame. Pick the pose once at release and ease into it.
  - If the box is more than 60 % of the table, use the overview pose instead (the tv-like oblique view of the whole table).
- **B.** The stroke pose is set at playback start on a 1.5 s spring, so the contact happens while the camera still rises. Set it at release, with a spring about 4× faster.
- **C.** The next aim pose is applied in the same frame the hold ends (`session.ts:~327-336`), and on a phone the camera swings at up to 8 m/s.
  - Add a camera hold of 0.8 s after the last ball rests (separate from `SETTLE_AFTER`), then an eased return with a spring about 2× slower than today.
  - The computer's turn and the call/place top view start after that hold.
- **E.** In portrait the stroke pose sits 3–4 m high. Fit it with the portrait aspect, so the table fills the picture.
- **Zoom.** It multiplies the fitted stroke distance and breaks the fit at 0.5. User zoom applies to the aim pose only, not to the stroke pose.
- **tv lean (boost findings, item 4).** The look point must not move faster than 0.1 m/s once the fastest ball is below 0.3 m/s. Ease the lean out instead of following a stopping ball.

Tests:
- Unit tests for the stroke-pose fit (box → pose).
- e2e: aim mode at 1440 and 390, own stroke and computer stroke. Every moving ball is on screen in ≥ 95 % of its moving frames. The camera does not move during the first 0.8 s after the last ball rests.
- Counter: the debug flag `&oldcam=1` brings back the old stroke pose.
- Remove the debug flag only if the counter can be done another way; otherwise keep it debug-only.

- [ ] Write the tests, implement, verify, commit `fix(client): the stroke camera keeps every struck ball in view, holds, then returns`.

### Task 2: Slow motion without a fake boost
**Files:** `client/src/game/replay.ts`, its tests.

Facts:
- `PlayClock` runs at 0.35× in [t − 0.6, t + 0.3] s and eases back to 1× within 0.15 s (`replay.ts:61`, `:70-79`).
- A ball still rolling out at that moment appears up to 2.86× faster on screen while its simulated speed falls. This happened in 27 of 36 close-moment strokes in which the cue ball was under 0.2 m/s.
- The "weight" finding also counts against it: every near-jaw pot plays slowly.

Fix:
- Slow motion only for genuinely close moments: keep `isClose`, but tighten it so a pot that drops cleanly is not slowed. Allow it only when the ball touched a jaw at least twice or hung on the lip (the ball is under 0.3 m/s in the capture zone).
- Once slowed, the clock returns to 1× only when every ball is either at rest or under 0.05 m/s. Otherwise it stays slow, within the existing `SLOW_EXTRA_CAP` (2.2 s) of extra time. At the cap, instead of ramping it ends at the stroke's end.
- Property test: for every stroke in a seeded set (≥ 500 strokes from `tests/helpers`), the on-screen speed of every ball never rises by more than 5 % across any 50 ms window while its simulated speed falls and no contact happens.

- [ ] Write the tests, implement, verify, commit `fix(client): slow motion never speeds a rolling ball up on screen`.

### Task 3: Spin and elevation reset, the elevation display, per-player values
**Files:** `client/src/ui/spin.ts`, `client/src/app/session.ts`, `client/src/input/aim.ts` (if needed), `client/src/i18n.ts`, `client/src/style.css`, tests, e2e.

Facts:
- There is no reset; Enter on the disc centres only the spin (`spin.ts:94`).
- Nothing resets between turns, and the computer writes its spin and elevation into the person's aim (`session.ts:553-557`); a value of −0.15 / b 0.32 was measured carrying over. The defaults are a = b = 0 and `DEFAULT_ELEV` 0.087 (shown as 5°).
- **Degree display bug.** With the slider focused: wish 10°, lifted at the rail to 22°, back in the open → the shot and the label say 10°, but the thumb stays at 22. Cause: `spin.ts:118` updates the thumb only upwards while the slider has focus.
- ↑/↓ step from the lifted value instead of the wish (`session.ts:704`).
- The "raised" marker should only show when the minimum is above 5°.

Fix:
- A small round ↺ button at the spin panel, 44 px touch target, with its own SVG icon drawn in the panel's style. Its aria-label is „Effet und Neigung zurücksetzen“ / „Reset spin and elevation“. It sets spin to 0/0 and elevation to `DEFAULT_ELEV`. Key `0` does the same. Add it to the README Bedienung section.
- The thumb always shows the actual shown value. The wish is kept separately, and ↑/↓ change the wish.
- Each human player keeps their own spin and elevation (hot seat: player 0 and player 1 separately). The computer's turn never overwrites them; it drives the cue with its own values and restores the person's afterwards.

Tests:
- Unit tests for the wish/shown logic and the per-player state.
- e2e: reset by click and by key `0`; thumb = label = shot elevation after a lift and a return; the computer's turn leaves the person's values unchanged.
- Each check has a counter.

- [ ] Write the tests, implement, verify, commit `fix(client): reset spin and elevation, honest elevation display, own values per player`.

### Task 4: Realistic ball sounds
**Files:** `client/src/audio/{voices,engine,mixer}.ts`, `tests/client/voices.test.ts`, `e2e/audio.mjs`.

Facts and fixes:
- **Decay.** The break clack falls 20 dB in 7 ms and 40 dB in 16 ms because of an exponential ramp to 1e-4 (`engine.ts:127`). Real phenolic balls ring for 30–80 ms. Use `setTargetAtTime` with τ ≈ 12 ms (ball) and `dur` 0.12 s.
- **Pitch.** It rises with speed (`voices.ts:52`). Use a fixed ringing pitch per ball pair, about 3.6 kHz ± 6 %, deterministic from the two ids. Hit strength opens a low-pass on the noise transient from 2.5 to 10 kHz: soft hits are duller, not only quieter.
- **Audibility.** Only 6 of about 30 contacts in a break are audible, because soft hits sit about −24 dB below the loud ones. Use gain ref 4 m/s and exponent 0.9, and a limiter threshold of −3 dB. The peak must stay ≤ −1 dBFS.
- **Body.** Add a low "thock" of 300–600 Hz with a short decay (~25 ms), mixed at about −14 dB relative to the clack.
- **Pocket.** Add a second clack against the jaw when the ball touched a jaw, and a short drop thud before the roll (pool net) or leather catch (snooker).
- **Cushion.** Keep the dull rubber thump; check it against the new levels.

Tests:
- Unit tests: pitch independent of speed; low-pass cutoff monotone in speed; the gain curve; the pair pitch deterministic.
- `npm run audio`: peaks ≤ −1 dBFS and no clipped sample. Add an assertion that at least 20 ball-ball contacts of the pool break are within 30 dB of the loudest, and print the count.
- The WAVs go to temp/audio/ for the user to hear.

- [ ] Write the tests, implement, render, verify, commit `feat(audio): ringing phenolic clacks, duller soft hits, a jaw click in the pocket`.

### Task 5: Weight in the picture: pocket drop and potted-ball tray
**Files:** `client/src/render/balls.ts`, `client/src/ui/hud.ts` (tray), `client/src/app/flow.ts` (notes), `client/src/i18n.ts`, tests, e2e.

Facts and fixes:
- **Pocket drop.** It falls at about 2.3 m/s², a quarter of gravity, and fades out (`balls.ts:58-98`). Make it a real fall: g = 9.81, `DROP_TIME` ≈ 0.14 s to the net or rail depth, no fade. The ball stays visible in the pocket until the next stroke's playback starts, then disappears; it is not shown in the tray yet. Keep `BallSet.carry` working across swaps.
- **Tray.** A row of small rendered ball icons under each player's scoreboard entry: their group's balls in pool, potted colours and the red count in snooker. They are updated only at rest (DOM rule) and use the existing ball textures as 2D canvas icons or CSS circles with numbers. At 390×844 the tray must stay inside the window and must not cover the table.
- **Break note in 8-ball.** After a legal break with pots, the banner names them, e.g. „Halbe versenkt – Tisch bleibt offen, du bist weiter am Zug“ / „Stripe potted – table stays open, your turn again“. Use the existing banner and notes.

Tests:
- Unit tests for the tray model from the game state.
- e2e: after a break with a pot, the tray shows the ball and the banner text appears; the 390 layout holds.
- Each check has a counter.

- [ ] Write the tests, implement, verify, commit `feat(client): balls drop with gravity, a tray of potted balls, a clear break note`.

### Task 6: Rule variant „Offiziell (WPA) / Kneipe“ (8-ball)
**Files:**
- `shared/rules/eightball.ts`, `shared/game/game.ts` (`newGame(kind, seed, first, opts?: { eightRules?: 'wpa' | 'pub' })`, stored in `EightState.variant`, default `'wpa'`)
- `shared/ai`, which uses the same rules through the game layer
- `shared/net/protocol.ts` (`create` carries `eightRules`; `room` and `start` echo it)
- `server/rooms.ts`
- `client/src/ui/menu.ts` and settings (`eightRules`, validated, default `'wpa'`)
- the lobby and HUD display
- i18n, tests, e2e

Pub rules, as agreed with the user:
- On a legal break, if pots are of ONE group only, the shooter gets that group (and continues). If both groups are potted, the table stays open.
- 8 potted on the break without a foul: the shooter wins.
- 8 potted on the break with a foul: the shooter loses.
- Everything else as WPA, including calling the pocket for the 8.

Requirements:
- The variant is part of the rules state, so `gameHash` covers it.
- The game layer rejects nothing new.
- WPA behaviour stays bit-identical: the existing scripted games and fuzz hashes are unchanged.
- The AI judges with the variant of the game it plays.
- Online:
  - the creator picks the variant;
  - the server builds the game with it;
  - a joiner sees it in the lobby;
  - the rematch keeps it.

Tests:
- Rules tests for each pub case.
- A pub-rules fuzz run (2 seeds) ends.
- A server test: create with `pub` → `start` carries it, and a break that pots one group assigns it on both clients' hashes.
- Menu and settings unit tests.
- e2e: the menu choice reaches the game, and a scripted break in pub mode assigns the group (debug hook).
- Each check has a counter.

- [ ] Write the tests, implement, verify, commit `feat: 8-ball rule variant WPA or pub, also online and against the computer`.

### Task 7: Airborne cue ball launched 33 cm (investigate first)
The boost investigation found `8ball:15:54`: an airborne cue ball hitting an object ball was launched to 33 cm.
- Reproduce it with `play` (the seeded fuzz stroke 54 of 8-ball seed 15; the investigation script is in `…/scratchpad/fuzz.ts`).
- Decide with physics whether this is plausible. A jumping cue ball landing on an object ball can be thrown upward, but 33 cm needs a high vertical speed. Check energy and the ball-ball contact normal in 3D.
- If it is a bug in `shared/sim`, fix it there. Explain the new determinism hash, update `CLAUDE.md` "Measured values", and rebuild the server and client together. Online clients must not mix versions: the service worker update toast already forces the new version, and the server rejects nothing on hash. Note that a deploy with active rooms ends them anyway.
- If it is plausible, document it with numbers and change nothing.

- [ ] Report the verdict with numbers. If fixed: test, verify, commit `fix(sim): …`.

### Task 8: Deploy and docs (controller)
- Merge to `main`, push, run `deploy/deploy.sh`, and verify live: headers, the online e2e with `--base`, and a look at camera, sound and tray in a real browser.
- Update the README Bedienung section (reset ↺ and key 0, rule variant, tray) and the measured values in CLAUDE.md.
