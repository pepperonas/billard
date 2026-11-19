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
- Cushion: rolling ball, 1 m/s normal: rebound normal speed ≈ 0.807 m/s. Stun 45° approach: exit angle ≈ 46.2°. English ±40 rad/s at 45°: exit ≈ 53.2° (running, w.z = +40) / ≈ 46.3° (reverse, w.z = -40).
- Note: reverse english ≈ stun angle (the Coulomb cap saturates) — to be revisited in step 2.
- Determinism: `runScenario(1, 1000)` → `OK 7022373e7b3a7cbc` (5237 events). The hash did NOT change with the fix wave (onset events, pocket-at-rest check, scratch state and -0 hashing do not alter the trajectories); only the event count changed (5262 → 5237, chatter removed).
- Determinism after step 2 / Task 2 (airborne balls): `OK e5d15afec856c33c` (5237 events). Changed only because `hashWorld` now also hashes `z` and `vz`; the old hash formula over the same run still gives `7022373e7b3a7cbc` (ground physics bit-identical).
- Airborne balls (Task 2): free fall from z = 0.05 m lands at 0.9905 m/s (theory √(2g·0.05) = 0.99045, exact ballistic integration); bounces 0.990/0.495/0.248/0.124/0.062 m/s (`CUE.tableE` 0.5), then rests. Ball dropped onto a resting ball (offset R/2): worst 3D overlap ~1e-17 m, largest energy rise per step 2.8e-17 J. `railH` = noseH + 0.012 (pool 0.0483 m).
- Supported ball tips off (fix round 1): ball dropped 1 mm above the top of a resting ball, offsets 0/1e-15/1e-12/1e-9/1e-6/1e-3 m: below z < R after 0.285 s (0.284 at 1e-3), first cloth landing 0.320 s, all at rest after 3.19 s; offsets < 1e-9 m are snapped to a fixed 1e-6 m along +x (`TIP_OFFSET`). Energy rise per frame ≤ 1.4e-17 J, overlap ≤ 7e-18 m.
- Events: `ball`/`cushion` use onset semantics (see `SimEvent` JSDoc; contact memory released at 1 mm separation, `CONTACT_RELEASE`). `simulate` returns `{ events, time, timedOut }`; `onFrame` is called at t = 0, every `frameEvery` steps and once with the final state (1 + ceil(steps / frameEvery) calls).
