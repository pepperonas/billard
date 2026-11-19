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
