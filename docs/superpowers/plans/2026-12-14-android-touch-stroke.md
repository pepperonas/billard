# Android Touch Stroke (Cue Bar + Fine Wheel) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Android app's two-finger hold/slider/strike controls with a one-finger cue bar (drag down = power, release = strike, release in the top zone = cancel) and an always-visible fine-aim wheel.

**Architecture:** The engine (`client/src`, bundled into the APK) gets two additive bridge calls: strike with the pull the finger is on now (`touchFire(ratio)`), and turn the aim by an angle (`aimTurn(angle)`). The Android Compose overlay replaces `TouchStrokeControls` with a `CueBar` and a `FineWheel`, whose geometry lives in a pure Kotlin object with JUnit tests. The browser version is unchanged.

**Tech Stack:** TypeScript + Vitest (engine), Kotlin + Jetpack Compose + JUnit 4 (app).

**Spec:** `docs/superpowers/specs/2026-12-14-android-touch-stroke-design.md`

## Global Constraints

- Browser behaviour unchanged: mouse, keys, pad, `client/src/ui/touch-power.ts` and every existing test stay as they are.
- Same pull = same stroke: the bar sets the cue pull; power comes from the engine's `aimToShot`.
- Pull range: `CANCEL_PULL` = 0.01 m to `PULL_MAX` = 0.35 m (`client/src/input/aim.ts`, `shared/game/cue-reach.ts`).
- Abort zone: top 10 % of the bar, at least 40 dp. A pull only starts when the finger lands inside it.
- Strike with the pull at the finger's current position, not the deepest one.
- Fine wheel turn = sideways dp × `TURN_PER_PX` (0.0025 rad) × `FINE` (0.1), the same factor in every camera.
- Touch targets ≥ 44 dp. Haptic tick at every full 5 %.
- The bar is on the right by default. The setting „Leiste links“ (SharedPreferences `billard`, key `cue_bar_left`, default = old `touch_right` value) moves it left.
- Device rule: Gradle/adb device commands only with an explicitly named emulator (`ANDROID_SERIAL=emulator-…`); if a real phone shows up in `adb devices`, stop.
- Ship as 1.28.0 (minor), so `deploy/deploy.sh` builds the app.

## Review Focus

- A finger that lands on the bar below the abort zone: nothing happens, no pull, no strike (Task 3 test `noPullBelowGrip`).
- Dragging down then back up into the zone and releasing: cancel, no strike (Task 3 test `zoneIsNull`, Task 1 test `release ratio under the minimum cancels`).
- Pull deeper then ease back and release: the stroke uses the eased-back value (Task 1 test `release uses the ratio given`).
- The turn changes (computer, opponent, ball in hand) while a finger is on the bar: the engine cancels (`canAim()` false) and the bar resets when `state.canAim` goes false (Task 4 step, the bar is removed from composition → `onDispose` calls `onCancel`).
- Fine wheel used while the aim is locked (stroke running, computer's turn): no turn (Task 1 test `aimTurn is ignored when the player cannot aim`).

---

### Task 1: Engine — strike with the current pull, turn by an angle

**Files:**
- Modify: `client/src/input/aim.ts` (`PullGesture`)
- Modify: `client/src/app/session.ts:494-523` (`pull.release`), `:1356-1378` (`touchPull`), add `turnBy`
- Modify: `client/src/app/native-bridge.ts:375-389` (`touchFire`, new `aimTurn`)
- Test: `tests/client/aim.test.ts`, `tests/client/native-bridge.test.ts`

**Interfaces:**
- Produces: `PullGesture.releaseNow(): number | null` (null when `now < min`, else `now`).
- Produces: `session.touchPull.release(ratio?: number): void` — with a ratio: `move(ratio)` then strike with `now`; without: unchanged (`max`).
- Produces: `session.turnBy(angle: number): void` — ignored unless `interactive && canAim() && !touchLocked`; else `turnAim(angle, false)` + `aimChanged()`.
- Produces (bridge `window.__billardNative`): `touchFire(ratio?: number)`, `aimTurn(angle: number)`.

- [ ] **Step 1: Write the failing tests**

In `tests/client/aim.test.ts`:
```ts
it('releaseNow strikes with the current pull, null under the minimum', () => {
  const g = new PullGesture()
  g.move(0.3); g.move(0.12)
  expect(g.releaseNow()).toBeCloseTo(0.12)
  expect(g.release()).toBeCloseTo(0.3) // the old path keeps max
  const c = new PullGesture(); c.move(0.3); c.move(0.005)
  expect(c.releaseNow()).toBeNull()
})
```
In `tests/client/native-bridge.test.ts` (extend the session stub: `touchPull.release: (r?: number) => calls.push(r === undefined ? 'release' : \`release:${r.toFixed(2)}\`)`, `turnBy: (a: number) => calls.push(\`turn:${a.toFixed(4)}\`)`):
```ts
it('touchFire passes the current ratio, aimTurn turns by the angle', () => {
  const h = harness({ mode: 'training' })
  win.__billardNative!.touchFire!(0.4)
  win.__billardNative!.touchFire!()
  win.__billardNative!.aimTurn!(-0.0025)
  expect(h.calls).toEqual(expect.arrayContaining(['release:0.40', 'release', 'turn:-0.0025']))
})
```
Add a session-level test (where session tests build a real session; if none exist for `touchPull`, add `tests/client/touch-pull.test.ts` with the smallest session the existing session tests use) named `release uses the ratio given`: begin, move(0.8), release(0.4) → the fired stroke's pull equals 0.4 × PULL_MAX; `release ratio under the minimum cancels`: release(0.01) → no stroke; `aimTurn is ignored when the player cannot aim`: during a running stroke `turnBy(0.1)` leaves `aim.state.dir` unchanged.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run tests/client/aim.test.ts tests/client/native-bridge.test.ts tests/client/touch-pull.test.ts`
Expected: FAIL (`releaseNow` / `aimTurn` not a function).

- [ ] **Step 3: Implement**

`PullGesture.releaseNow()`; `pull.release(atNow = false)` uses `g.releaseNow()` when `atNow` (keep the cheat branch as is); `touchPull.release(ratio?)` calls `pull.move(clamp(ratio,0,1) * PULL_MAX)` then `pull.release(true)` when a ratio is given; `turnBy` as in Interfaces; bridge `touchFire(ratio?: number)` → `touchPull.release(ratio)`, `aimTurn(angle)` → `turnBy(angle)`, both `pushNow()`. Ignore non-finite numbers in the bridge.

- [ ] **Step 4: Run the tests, the typecheck and the e2e touch/pull checks**

Run: `npx vitest run tests/client && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src tests/client
git commit -m "Engine: touch stroke with the current pull, aim turn by angle (native bridge)"
```

### Task 2: Kotlin bridge calls

**Files:**
- Modify: `android/app/src/main/kotlin/io/celox/billard/bridge/GameState.kt:185-189`

**Interfaces:**
- Consumes: bridge `touchFire(ratio)`, `aimTurn(angle)` from Task 1.
- Produces: `GameEngine.touchFire(ratio: Float)`, `GameEngine.aimTurn(angle: Float)` (replace the parameterless `touchFire()`; keep `touchLock`, `touchPower`, `touchCancel`; `toggleFineAim` stays in the bridge, unused by the UI).

- [ ] **Step 1: Implement** — `fun touchFire(ratio: Float) = eval("…touchFire($ratio)")`, `fun aimTurn(angle: Float) = eval("…aimTurn($angle)")`; format floats with `Locale.ROOT` (a German locale writes `0,4`, which breaks the JS).
- [ ] **Step 2: Compile** — Run: `cd android && ./gradlew :app:compileDebugKotlin` → Expected: BUILD SUCCESSFUL (MainActivity's `onTouchFire` updated to pass the ratio in Task 4; until then adapt the call site minimally so it compiles).
- [ ] **Step 3: Commit** — `git commit -am "Android bridge: touchFire(ratio), aimTurn(angle)"`

### Task 3: Cue bar and fine wheel geometry (pure Kotlin)

**Files:**
- Create: `android/app/src/main/kotlin/io/celox/billard/ui/CueBarMath.kt`
- Test: `android/app/src/test/kotlin/io/celox/billard/ui/CueBarMathTest.kt`

**Interfaces:**
- Produces `object CueBarMath`:
  - `const val CANCEL_RATIO = 0.01f / 0.35f`
  - `fun zonePx(barPx: Float, minZonePx: Float): Float` = max(0.1 × barPx, minZonePx)
  - `fun onGrip(yPx: Float, zonePx: Float): Boolean` = yPx in 0..zonePx
  - `fun ratioAt(yPx: Float, barPx: Float, zonePx: Float): Float?` = null while yPx ≤ zonePx, else `CANCEL_RATIO + (1 − CANCEL_RATIO) × (yPx − zonePx)/(barPx − zonePx)` clamped to CANCEL_RATIO..1
  - `fun ticks(ratio: Float?): Int` = floor(ratio × 20) (0 for null) — a change between frames means one haptic tick
  - `fun wheelTurn(dxDp: Float): Float` = −dxDp × 0.0025 × 0.1

- [ ] **Step 1: Write the failing tests** (`CueBarMathTest`, JUnit 4)
  - `zoneIsTenPercentOrMin`: `zonePx(1000f, 120f) == 120f`, `zonePx(2000f, 120f) == 200f`
  - `noPullBelowGrip`: `onGrip(250f, 200f) == false`, `onGrip(150f, 200f) == true`
  - `zoneIsNull`: `ratioAt(150f, 1000f, 200f) == null`, `ratioAt(200f, 1000f, 200f) == null`
  - `ratioRange`: just below the zone ≈ `CANCEL_RATIO`; at `1000f` == 1f; at `600f` ≈ `CANCEL_RATIO + (1−CANCEL_RATIO)*0.5f`; beyond the bar clamps to 1f
  - `ticksEveryFivePercent`: `ticks(0.049f) == 0`, `ticks(0.05f) == 1`, `ticks(1f) == 20`, `ticks(null) == 0`
  - `wheelTurnIsFine`: `wheelTurn(100f) == -0.025f` (tolerance 1e-6)
- [ ] **Step 2: Run, expect FAIL** — `cd android && ./gradlew :app:testDebugUnitTest --tests '*CueBarMathTest*'` → compilation error (no `CueBarMath`).
- [ ] **Step 3: Implement `CueBarMath`.**
- [ ] **Step 4: Run, expect PASS** — same command → BUILD SUCCESSFUL.
- [ ] **Step 5: Commit** — `git add android/app/src && git commit -m "Android: cue bar and fine wheel geometry with tests"`

### Task 4: CueBar and FineWheel in the HUD, old controls removed

**Files:**
- Create: `android/app/src/main/kotlin/io/celox/billard/ui/CueBarControls.kt` (`CueBar`, `FineWheel`)
- Delete: `android/app/src/main/kotlin/io/celox/billard/ui/TouchStrokeControls.kt` (move `NativeTouchPractice` into `CueBarControls.kt`, rewritten in Task 5)
- Modify: `android/app/src/main/kotlin/io/celox/billard/ui/GameHudOverlay.kt:86, 275-286` (replace `TouchStrokeControls`, drop `onFineAim`, add `onAimTurn: (Float) -> Unit`, `onTouchFire: (Float) -> Unit`, `cueBarLeft: Boolean`)
- Modify: `android/app/src/main/kotlin/io/celox/billard/MainActivity.kt:311-328`

**Interfaces:**
- Consumes: `CueBarMath` (Task 3), `GameEngine.touchLock/touchPower/touchFire(ratio)/touchCancel/aimTurn` (Task 2).
- Produces: `@Composable fun BoxScope.CueBar(left: Boolean, compact: Boolean, de: Boolean, onLock: () -> Unit, onPower: (Float) -> Unit, onFire: (Float) -> Unit, onCancel: () -> Unit)` and `@Composable fun FineWheel(de: Boolean, onTurn: (Float) -> Unit, modifier: Modifier)`.

- [ ] **Step 1: CueBar** — vertical bar on the right (left when `left`), from below the top HUD to above the spin panel (portrait) / full free height (landscape), width ≥ 44 dp. Draw: the abort zone (marked, label „loslassen = abbrechen“ / "release = cancel" while the finger is in it), a cue whose tip sits at the finger. Gesture (`awaitEachGesture`): `down` outside `onGrip` → ignore (do not consume). On the grip: consume, `onLock()`; on each move `r = ratioAt(y)`; when `r != null` → `onPower(r)`; when `r == null` → `onPower(0f)`; haptic (`TextHandleMove`) when `ticks(r)` changes; show `"${(r*100).roundToInt()} %"` large beside the finger. On up: `r != null` → `onFire(r)`, else `onCancel()`. Pointer cancelled / composable disposed while pulling → `onCancel()`.
- [ ] **Step 2: FineWheel** — horizontal ribbed strip at the bottom between the action pills and the spin panel (portrait: above them if there is no room), height ≥ 44 dp, `contentDescription` „Feinzielen“ / "Fine aim". Horizontal drag: `onTurn(CueBarMath.wheelTurn(dxDp))` per move (dx in dp), ribs scroll with the finger.
- [ ] **Step 3: Wire** — show both only while `state.canAim`; `cueBarLeft` from SharedPreferences `billard`/`cue_bar_left` (default `getBoolean("touch_right", false)`); remove the crosshair/fine-aim and `TouchStrokeControls` call; MainActivity passes `onAimTurn = { engine.aimTurn(it) }`, `onTouchFire = { engine.touchFire(it) }`.
- [ ] **Step 4: Build** — `cd android && ./gradlew :app:assembleDebug :app:testDebugUnitTest` → BUILD SUCCESSFUL.
- [ ] **Step 5: Commit** — `git commit -am "Android: one-finger cue bar and fine wheel replace hold/strike controls"`

### Task 5: Settings switch, help texts, practice

**Files:**
- Modify: `android/app/src/main/kotlin/io/celox/billard/ui/GameDialogs.kt:209-272` (`SettingsDialog`: add `cueBarLeft: Boolean`, `onCueBarLeft: (Boolean) -> Unit`, a `ToggleRow` „Kraftleiste links“ / "Power bar on the left")
- Modify: `android/app/src/main/kotlin/io/celox/billard/MainActivity.kt:376-380` (state held in MainActivity, saved to `cue_bar_left`, passed to `GameHudOverlay`)
- Modify: `android/app/src/main/kotlin/io/celox/billard/ui/ControlsTour.kt:88-91` (touch texts)
- Modify: `NativeTouchPractice` in `CueBarControls.kt`

- [ ] **Step 1: Settings toggle** wired to state + SharedPreferences.
- [ ] **Step 2: Tour texts (exact copy)**
  - aim DE: „Mit dem Finger über den Tisch wischen. Die weiße Linie zeigt, wohin die Kugel rollt. Für ganz feines Zielen über das Feinrad unten wischen.“ EN: "Swipe across the table with one finger. The white line shows where the ball will go. Swipe the fine wheel at the bottom for very fine aiming."
  - strike DE: „Den Queue am Rand oben anfassen und nach unten ziehen: je weiter, desto fester. Loslassen stößt. Zum Abbrechen wieder nach oben in das markierte Feld schieben und dort loslassen.“ EN: "Grab the cue at the top of the bar and pull it down: the further, the harder. Let go to strike. To cancel, slide back up into the marked area and let go there."
- [ ] **Step 3: Practice** — `NativeTouchPractice` uses `CueBar` (compact) instead of the old controls; message after a stroke DE „Gut! Zum Abbrechen schiebst du den Queue nach oben ins markierte Feld.“ / EN "Nice! To cancel, push the cue back up into the marked area."; the tour's touch „Stoßen“ step shows the practice instead of the (outdated) clip.
- [ ] **Step 4: Build** — `cd android && ./gradlew :app:assembleDebug :app:testDebugUnitTest` → BUILD SUCCESSFUL.
- [ ] **Step 5: Commit** — `git commit -am "Android: power-bar side setting, new touch help and practice"`

### Task 6: Check on an emulator (if one is chosen), version 1.28.0, docs

**Files:**
- Modify: `package.json`, `package-lock.json` (1.28.0), `CHANGELOG.md` (`## [1.28.0] - <date>`, Changed: Android touch controls), `README.md` (version badge; run `node tools/update-badges.mjs`), `CLAUDE.md` (Android bullet: cue bar + fine wheel, `touchFire(ratio)`, `aimTurn`)

- [ ] **Step 1: Emulator check (optional)** — `adb devices`. Only if an emulator is listed and no real phone: `npm run build && rsync -a --exclude=og.jpg --exclude=sw.js dist/ android/app/src/main/assets/game/`, then `cd android && ANDROID_SERIAL=<emulator> ./gradlew :app:installDebug`; play: aim by swipe, fine wheel turns slowly, pull from the grip and release strikes with the shown percent, release in the zone cancels, touch below the grip does nothing, the bar moves left with the setting. Screenshot via `adb -s <emulator> exec-out screencap -p`. No emulator → say so, skip.
- [ ] **Step 2: Version + docs**, then `npm test && npm run typecheck` → all pass (badge test green after `update-badges`).
- [ ] **Step 3: Commit and push** — `git commit -am "Release 1.28.0: one-finger touch stroke in the Android app" && git push`.
- [ ] **Step 4: Deploy (ask Martin first)** — `deploy/deploy.sh`; expected last lines: `android: due app 1.27.0 is behind web 1.28.0 (major/minor)` … `android: 1.28.0 live and committed`; `curl -s https://billard.celox.io/download/latest.json` shows 1.28.0.
