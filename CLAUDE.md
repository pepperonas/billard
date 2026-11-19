# CLAUDE.md

Browser billiards (8-ball + snooker). Render-free simulation core in `shared/sim`, rules in `shared/rules`, game layer in `shared/game`.

## Commands
- `npm test` (vitest run), `npm run typecheck` (tsc --noEmit)
- `npm run build:sim` (lib bundle `dist-sim/sim.js`), `npm run e2e:determinism` (Node vs Chromium, expects `OK <hash>`); `node e2e/determinism.mjs --counter` must report a detected mismatch.
- Client: `npm run dev` (Vite dev server, root `client/`), `npm run build` (→ `dist/`, first load ≤ 15 MB; currently ~2 MB), `npm run preview`.
- `npm run shots` (build + screenshots of fixed views, the demo break and the camera rig incl. 390×844 portrait into `temp/shots/`; `-- --only=<part> --q=<level> --no-build`).
- `npm run perf` (frame times per quality level, demo break; `-- --dpr=1|2 --table=snooker --uncapped --levels=high,low`).
- `npm run e2e` (`e2e/run.mjs`: build + static server + Chromium/ANGLE Metal, one context per check: loads without console errors and the centre is cloth; sandbox drag moves balls within 3 s; 1280×800 and 390×844 without horizontal overflow and top/tv cameras show all table corners undistorted; WebGL context loss → draws again). `node e2e/run.mjs --counter` breaks each feature (init script or style) and every check must fail (13/13).

## Client (`client/src`)
- URL: `?table=pool|snooker&q=low|medium|high|ultra&cam=aim|top|tv`. Without `&view=` the camera rig (`render/camera.ts`, `CameraRig`: aim behind the cue ball pitched 25°, top fitted to the aspect and turned for portrait, tv oblique and leaning towards the moving balls, all keeping vertical FOV 40° ≤ 45°; critically damped spring, jump with `prefers-reduced-motion`; overview poses fit the rail corners with 3.5 % margin) and the sandbox stroke (`sandbox.ts`, temporary until step 5: drag away from the cue ball, release strikes the opposite way, power 16 m/s per m of drag capped at 8, centred, elev 0.087; ball in hand / 8-ball call / snooker nomination / decisions picked automatically). Key C or the camera button cycles aim → top → tv; the table button reloads with the other game. `&view=top|angle|pocket|middle|rail|rack|wide|film` = fixed screenshot views (no rig), `&demo=break|jump&freeze=<s>`, `&hud=0`.
- Render rules: coordinates only through `render/coords.ts` (`toThree`/`fromThree`/`simFrame`); every stage is freed with `disposeTree` and a keep-set of the textures the next stage shares; quality levels `low|medium|high|ultra` (`render/quality.ts`), automatic quality starts from the GPU guess and never goes above `high` (ultra only with `?q=ultra`); a level change builds the new stage beside the old one (`LevelSwap`), compiles it, then swaps (no flicker).
- Debug hooks only with `?debug=1` (every script passes it): `__table`, `__balls`, `__quality`, `__scene` + `&hide=`, `&msaa=`, and `__billard = { state(), cornersOnScreen(), mode() }` for the e2e checks.
- WebGL context loss: `webglcontextlost` → preventDefault, free environment/composer/stage while the GL calls are no-ops, rebuild the stage CPU-side (`LevelSwap.reset`); `webglcontextrestored` → reload the environment map, reconfigure the composer, resize. Measured: the picture after restore matches the one before (RMSE 0.15 %).

## Measured frame rates (M1 Pro, ANGLE Metal, 1440×900, demo break, rAF capped at 60 Hz, median / p90 ms)
- Task 5 (machine under load, average 8–24): pool DPR 2 — high 16.7/16.7, ultra 33.3/33.4, medium (4× CPU) 16.7/16.7, low (4× CPU) 16.7/16.7; snooker DPR 2 — high 16.7/33.2, ultra 33.4/50; at DPR 1 all levels 16.7 median.
- Rerun Task 6 (load average ≈ 4): pool and snooker DPR 2 — high 16.7/16.7 (60 fps, target met), ultra 16.7/33.4 (~44 fps, 220 frames in 5 s), medium 4× CPU 16.7/16.7, low 4× CPU 16.7/16.7. The snooker-high p90 of 33 ms was load; on a quieter machine it holds 60.
- `high` uses pixel ratio 1.5, `ultra` 2.
