# CLAUDE.md

Browser billiards (8-ball + snooker). Render-free simulation core in `shared/sim`.

## Commands
- `npm test` (vitest run), `npm run typecheck` (tsc --noEmit)
- `npm run build:sim` (lib bundle `dist-sim/sim.js`), `npm run e2e:determinism` (Node vs Chromium, expects `OK <hash>`); `node e2e/determinism.mjs --counter` must report a detected mismatch.

## Conventions
- Determinism is checked Node vs Chromium (`shared/sim/bench.ts` `runScenario`): any change to `shared/sim` must keep `e2e:determinism` green.
- SI units. Axes: `x` along the long table side, `y` along the short side, `z` up. Origin = centre of the playing surface. Spin `w` is 3D (rad/s).
- Fixed step `DT = 1/1000` s; substep so no ball moves more than `R/4` per substep.
- `shared/` has no DOM, no Three.js, no `Math.random`, no `Date`. Only randomness: `rng()` in `shared/rng.ts`.
- In `shared/sim` only `+ - * /`, `Math.sqrt/abs/min/max/ceil/floor/sign` are allowed: no trigonometry, no exp/pow/log.
- Segment normals `n` are unit vectors pointing towards the playing surface / pocket-facing side of a jaw.

## Measured values (step 1)
Measured from the code at the end of step 1 so that step 2 cannot shift them unnoticed. Constants: `eCushion 0.75`, `muCushion 0.12` (table.ts; `muBall 0.06`, `eBall 0.95`).
- Ball-ball throw, 30° cut at 2 m/s: stun 3.43°, follow (w.y = 2/R) 1.72°, draw (w.y = -2/R) 1.72° (follow/draw equal by symmetry). Side spin, full hit, w.z = ±40: ±3.43°.
- 30° rule, rolling cue ball at 1 m/s, half-ball hit: deflection 34.3° with ball friction, 32.27° frictionless (theory 32.27°).
- Cushion (step 1 model, superseded by step 2 Task 4 below): rolling 1 m/s rebound ≈ 0.807 m/s, stun 45° ≈ 46.2°, ±40 → 53.2° / 46.3°.
- Determinism: `runScenario(1, 1000)` → `OK 7022373e7b3a7cbc` (5237 events). The hash did NOT change with the fix wave (onset events, pocket-at-rest check, scratch state and -0 hashing do not alter the trajectories); only the event count changed (5262 → 5237, chatter removed).
- Determinism after step 2 / Task 2 (airborne balls): `OK e5d15afec856c33c` (5237 events). Changed only because `hashWorld` now also hashes `z` and `vz`; the old hash formula over the same run still gives `7022373e7b3a7cbc` (ground physics bit-identical).
- Airborne balls (Task 2): free fall from z = 0.05 m lands at 0.9905 m/s (theory √(2g·0.05) = 0.99045, exact ballistic integration); bounces 0.990/0.495/0.248/0.124/0.062 m/s (`CUE.tableE` 0.5), then rests. Ball dropped onto a resting ball (offset R/2): worst 3D overlap ~1e-17 m, largest energy rise per step 2.8e-17 J. `railH` = noseH + 0.012 (pool 0.0483 m).
- Ball resting on a ball (fix round 2, velocity-level resting contact): a ball released at rest on top of a resting ball (z = 2R) tips off by gravity — time until z < R: offset 1e-6 m 1.020 s, 1e-5 0.814 s, 1e-4 0.607 s, 1e-3 0.401 s (0.206 s per decade ⇒ τ ≈ 0.089 s, theory sqrt(2R/g) ≈ 0.076 s for a fixed sphere; here the lower ball is pushed away and friction spins the upper one). Offsets 0/1e-15/1e-12/1e-9 are snapped to 1e-6 m along +x (`TIP_OFFSET`) and give 1.020 s. Per-substep sideways displacement of the supported ball ≤ |v_xy|·h + 1.2e-10 m, overlap ≤ 5e-5 m (`OVERLAP_TOL`, tolerated). Both balls at rest after 3.49–4.11 s (from rest) / 3.37–4.10 s (dropped 1 mm), energy never rises (≤ 2.8e-17 J/step).
- Events: `ball`/`cushion` use onset semantics (see `SimEvent` JSDoc; contact memory released at 1 mm separation, `CONTACT_RELEASE`). `simulate` returns `{ events, time, timedOut }`; `onFrame` is called at t = 0, every `frameEvery` steps and once with the final state (1 + ceil(steps / frameEvery) calls).
- Cue stroke (Task 3, `strikeCue`, pool table, elev 0 unless noted). The slate reaction during the stroke is its own impulse at (0, 0, −R): restitution `CUE.jumpE` 0.25 (tuned: jump height 3–10 cm) plus impulsive cloth friction min(muSlide·N, 2/7·m·|u|). jumpE → jump height (power 6, elev 0.6) / massé offset after 1.5 m (a 0.4, elev 0.7, power 3): 0.1 → 1.17 / 47.3 cm, 0.15 → 2.63 / 46.4, 0.2 → 4.68 / 45.3, **0.25 → 7.31 / 44.6**, 0.3 → 10.53 / 44.1, 0.4 → 18.7 / 43.2. The strong massé starts 10.0° to the RIGHT (v = (1.808, −0.319) m/s): the slate friction outweighs the squirt (accepted by the controller). Squirt-then-swerve is pinned at the default elevation instead: elev 0.087, a 0.5, power 2 → initial heading 1.87° left of the aim, after 1 m of travel 0.50° right (lateral position then 0.02 cm left).
  - Centre hit: ball speed = P/m = (1 + eTip)·power·M/(M + m) = 1.331·power (2.662 m/s at power 2).
  - Squirt at a = ±0.5: ±2.005° to the left/right of the aim (atan(0.035)), side spin w.z = ±78.9 rad/s at power 2.
  - Full hit 0.5 m ahead, power 2.5: stop shot at b = −0.0836 (no roll at impact), cue ball rests 1.59 cm past the impact point; follow b = +0.5 runs on 148 cm; draw b = −0.5 at power 3 comes back 68.6 cm.
  - Jump elev 0.6, power 6 (b = 0): max height 7.31 cm, 5 landings. Miscue (a 0.5, b 0.4) keeps 0.169 × the centre-hit speed.
  - Determinism unchanged: `OK e5d15afec856c33c` (5237 events; the bench uses `strike`, nothing gets airborne).
- Cushion (step 2 Task 4, integrated impulse after Mathavan: 40 increments of the nose normal impulse, compression to zero approach then restitution to e²·Wc, slate normal = dP·sinθ with cloth friction muSlide, nose friction muCushion; each friction capped so it never reverses its slip). Constants retuned: `eCushion 0.75`, `muCushion 0.12 → 0.18` (ruling, Option A). Pool table, 45° approach, exit angle from the normal:
  - rolling ball, 1 m/s normal: rebound normal speed 0.726 m/s. Stun (no spin): 42.16° at any speed (the model is speed-invariant without spin); the step-1 test bound was lowered 45° → 40° by ruling because the stun ball now sticks at the nose.
  - English w.z = ±40 rad/s (reverse / none / running): 0.5 m/s 39.37 / 42.16 / 59.59 · 1 m/s 39.46 / 42.16 / 56.88 · 3 m/s 39.83 / 42.16 / 48.20. Snooker within 0.9° of these.
  - With muCushion 0.12 the stun ball still slid, so reverse ≈ stun (gap 0.4–0.5°); there is no pair (e, μ) that keeps stun ≥ 45° and reverse ≥ 2° shorter with rolling rebound ≥ 0.7 (scan e 0.60–0.95, μ 0.05–0.40).
  - Determinism: `OK c2e0a72c34077930` (4738 events; was e5d15afec856c33c / 5237; bdb45273…/4793 before fix round 1, which ended the restitution after its exact last increment instead of running vanishing rounding-remainder increments up to the 320 cap — angles unchanged to 0.01°). Increments per contact: ≤ 42 (2731 random contacts, mean 40.6; was mean 77.3, 358 at the cap). flight `BREAK_REF` now compares only the events before the first cushion contact (index 32).
- Determinism after step 2 / Task 5 (scenario now uses `strikeCue`: a, b ∈ [−0.6, 0.6], elev 0–0.3 at 90 % / 0.5–0.9 jumps at 10 %, power 0.3–8; cue ball respotted, object balls stay gone, re-rack when < 2 balls are left): `runScenario(1, 1000)` → `OK fcb7292cbe486c2b` (6211 events: ball 1365, cushion 3125, land 1498, offTable 12, pocket 211; no timedOut). Node 6.8 s, Chromium 6.1 s. `--counter` detects the mismatch. `kinds` is compared Node vs Chromium too. Step-2 measured values (squirt, stop/follow/draw, massé, jump, cushion table) are complete above.
