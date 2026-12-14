# Touch pull at the cue ball Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On every touch device the stroke is the mouse's gesture (press on the cue ball, pull back, let go), a second
resting finger makes pulling and turning fine, and the help shows recorded clips for touch aim and strike.

**Architecture:** All in `client/src/input/pointer.ts` (pure-ish pointer state machine, already unit-testable with a
fake canvas); the session's touch-only side doors (rail, bridge pull, fine toggle, fine wheel) and the Android Compose
controls are deleted. Clips re-recorded with `tools/help-clips.mjs`.

**Tech Stack:** TypeScript/Vitest, Playwright e2e (`e2e/run.mjs`), Kotlin/Compose (Android), Node recorder.

**Spec:** `docs/superpowers/specs/2026-12-14-touch-pull-design.md`

## Global Constraints
- Mouse behaviour unchanged: mouse release strikes with the deepest pull (`PullGesture.release`).
- Touch release strikes with the pull at the finger (`PullGesture.releaseNow`); under the minimum it cancels.
- Touch grab: cue ball within `grabsBall` (max(22 px, 2R)) or cue shaft within max(`TOUCH_CUE_PAD_PX` = 28, r).
- Fine factor `FINE` (0.1) from `input/aim.ts`, no new constant.
- Version 1.29.0 (package.json, package-lock.json, CHANGELOG, README badge).
- Device commands only with `ANDROID_SERIAL=emulator-5554` after looking at `adb devices`.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` + `Claude-Session: https://claude.ai/code/session_01EThJFmtYPRakxYghkFYVrE`.

## Review Focus
1. A second finger landing during a pull, then the FIRST finger lifted: must strike/cancel by the first finger's pull, the second finger then does nothing (no turn starts).
2. Second finger lifted mid-pull: fine off, the pull keeps its value (no jump).
3. Ball in hand / training long press on the cue ball by touch: the repick and move paths still win as before.
4. A resting finger + a moving finger must never be read as a pinch (the zoom must not move).
5. The pointer cancelled (`pointercancel`, window blur) mid touch pull: cancel, no stroke.

---

### Task 1: Touch pull and second-finger fine in pointer.ts

**Files:**
- Modify: `client/src/input/pointer.ts`
- Modify: `client/src/app/session.ts` (pointer deps only: `release(atNow)`)
- Test: `tests/client/pointer-touch.test.ts` (new); delete the fine-toggle half of `tests/client/precision-and-online.test.ts` (the `fineAim` test; keep its other tests)

**Interfaces:**
- Produces: `PointerDeps.release(atNow?: boolean): void` — touch passes `true`; `PointerDeps.fineAim` removed;
  `export const TOUCH_CUE_PAD_PX = 28`.
- Drag `pull` gains `touch: boolean` and `fine: number | null` (pointer id of the resting second finger).
- Drag `two` gains `moved: [number, number]` (px each finger moved since down), used for pinch: pinch only if both > 6 px.

- [ ] Step 1: Tests (fake canvas + window dispatch as in precision-and-online.test.ts, pointerType 'touch', cue ball at (200,200) r 10, pullAxis back (0,1), pxPerM 200):
  - `touch on the cue ball pulls and the release strikes at the finger`: down (200,200), move to (200,260) then (200,240), up → `pull` calls end at 0.2 (40 px / 200), `release` called once with `true`.
  - `touch on the cue shaft within 28 px pulls` (cueOnScreen a (200,210) b (200,400) r 6; down at (225,300)) → beginPull called.
  - `touch away from the ball still turns` (down (400,300)) → no beginPull, turn called on move.
  - `a resting second finger makes the pull fine`: down 1 on ball, move to (200,240) (pull 0.2), down 2 at (50,50), move 1 to (200,340) → pull 0.2 + 0.5·0.1 = 0.25; up 2; move 1 to (200,360) → 0.35 (clamped PULL_MAX 0.35); up 1 → release(true), no turn calls.
  - `lifting the first finger while the second rests ends the pull; the second finger does nothing`: then move 2 → no turn, no pull.
  - `a second finger resting while one finger turns makes that finger turn fine`: finger 1 down (400,300), finger 2 down (100,600), move finger 1 by 20 px sideways → last turn `fine === true` and angle = −20·TURN_PER_PX.
  - `a resting finger plus a moving finger is never a pinch` (finger 1 moves 120 px away from finger 2) → turn calls keep coming.
  - `pointercancel mid touch pull cancels` → cancel called, release not.
  - Mouse regression: `mouse release keeps the deepest pull` → release called with no argument / falsy.
- [ ] Step 2: Run `npx vitest run tests/client/pointer-touch.test.ts` → FAIL (touch does not pull).
- [ ] Step 3: Implement: `grabsCue(p, touch)` with the touch pad; `if (grabsCue(p, isTouch))` starts the pull (touch: `haptic(6)`); a second pointerdown while `drag.kind === 'pull' && drag.touch && drag.fine === null` registers it as the fine finger (tracked in `pts`, captured, nothing else); in pointermove the pull step uses `FINE` when `e.shiftKey || drag.fine !== null`; moves of the fine finger are ignored; its pointerup sets `fine = null`; the first finger's up calls `d.release(drag.touch)`. In `two`: track per-finger movement; when only one finger moved (> 2 px, the other < 6 px) turn by that finger's step with `fine = true`; pinch only when both moved > 6 px and `isPinch`. Remove `fineAim`. Session: `release: (atNow) => pull.release(atNow === true)`.
- [ ] Step 4: `npx vitest run tests/client` → PASS.
- [ ] Step 5: Commit „Touch: pull at the cue ball, a resting second finger makes pulling and turning fine“.

### Task 2: Remove the browser rail, the practice page and the touch side doors

**Files:**
- Delete: `client/src/ui/touch-power.ts`, `client/src/ui/touch-practice.ts`, `client/src/ui/touch-practice.css`, `client/touch-practice.html`, `client/src/app/touch-pull.ts`, `tests/client/touch-pull.test.ts`
- Modify: `client/src/main.ts`, `client/src/app/frame-ui.ts`, `client/index.html` (`#touch-power`), `client/src/style.css` (rail rules), `vite.config.ts` (input), `client/src/app/session.ts` (`touchPull`, `fineAim`, `toggleFineAim`, `turnBy`, `pullState`, `touchLocked` if nothing else needs it), `client/src/app/native-bridge.ts` (`toggleFineAim`, `touchLock`, `touchPower`, `touchFire`, `aimTurn`, `touchCancel`, state `fineAim`/`touchLocked`), `client/src/ui/controls-tour.ts` (practice button, `-de` strike clip), `client/src/ui/hint.ts`, `client/src/ui/guide.ts`, `client/src/i18n.ts` (touch.* keys, tour/help texts), `tests/client/native-bridge.test.ts`, `tests/client/precision-and-online.test.ts` (`powerScrubScale`), `tests/client/about.test.ts` if it pins guide text, `e2e/run.mjs` (the `.tp-*` check → replaced by a touch pull check, Task 4)
- Texts (DE / EN):
  - tour touch aim: „Mit einem Finger über den Tisch wischen. Die weiße Linie zeigt, wohin die Kugel rollt. Leg einen zweiten Finger irgendwo hin, dann dreht der erste ganz fein.“ / „Swipe across the table with one finger. The white line shows where the ball will go. Rest a second finger anywhere and the first one turns finely.“
  - tour touch strike: „Finger auf die weiße Kugel legen, nach hinten ziehen und loslassen. Je weiter, desto kräftiger. Ein zweiter Finger dazu macht das Ziehen fein. Zurück zur Kugel schieben und loslassen bricht ab.“ / „Put a finger on the cue ball, pull back and let go. The further, the harder. A second finger makes the pull fine. Push back to the ball and let go to cancel.“
  - help lines: touchPull „Weiße Kugel ziehen und loslassen: stoßen“ / „Pull the cue ball back and let go: strike“; touchFine „Zweiter Finger dazu: fein zielen und ziehen“ / „Add a second finger: fine aim and pull“.
  - guide: the same two sentences replace the Halten/Fadenkreuz lines.
- [ ] Step 1: Delete/edit as listed; `npm run typecheck` → clean; `grep -rn "touchPull\|fineAim\|touch-power\|tp-\|touch-practice\|aimTurn\|touchFire" client tests e2e vite.config.ts` → only the new e2e check.
- [ ] Step 2: `npm test` → PASS (update badge counts with `node tools/update-badges.mjs` if the badge test fails).
- [ ] Step 3: Commit „Remove the touch power rail, the practice page and the bridge pull“.

### Task 3: Android: drop cue bar, fine wheel and setting; tour plays the clip

**Files:**
- Delete: `android/.../ui/CueBarControls.kt`, `android/.../ui/CueBarMath.kt`, `android/app/src/test/kotlin/io/celox/billard/ui/CueBarMathTest.kt`
- Modify: `GameHudOverlay.kt` (params `onAimTurn`, `onTouchLock`, `onTouchPower`, `onTouchFire`, `onTouchCancel`, `cueBarLeft`; the bar and wheel blocks), `MainActivity.kt` (`cueBarLeft` state + pref, the lambdas, settings args), `GameDialogs.kt` (`cueBarLeft`/`onCueBarLeft` + ToggleRow), `bridge/GameState.kt` (the six bridge funs, `fineAim`, `touchLocked`), `ControlsTour.kt` (strike step plays `game/help/touch-strike.mp4`; remove practice; touch texts as in Task 2)
- [ ] Step 1: Edit; `export ANDROID_HOME=$HOME/Library/Android/sdk; (cd android && ./gradlew :app:assembleDebug :app:testDebugUnitTest)` → BUILD SUCCESSFUL.
- [ ] Step 2: Commit „Android: the stroke is the pull at the cue ball; cue bar, fine wheel and their setting removed“.

### Task 4: e2e and recorded clips

**Files:**
- Modify: `e2e/run.mjs` (replace the `.tp-*` check), `tools/help-clips.mjs` (`touch-aim`, `touch-strike`, drop the `-de` naming), `client/public/help/touch-aim.*`, `touch-strike.*`; delete `client/public/help/touch-strike-de.*`
- [ ] Step 1: e2e check `touch (390): pulling the cue ball back and letting go strikes at the finger; a second finger makes it fine` (PHONE_VP, touch): CDP touch on the cue ball's screen point (`state().cue`), pull 120 px back along `state().aim` pull axis via `workerTap`-free measure: read `state().aim.pull` after 60 px (> 0), touchStart a second point, move the first 60 px further → pull grew by less than 0.25 × the first growth, lift the second, push back 30 px, release → one stroke, `shots === 1`; a cancel: pull 40 px, push back to the ball, release → no stroke. Counter: an init script setting `pointerType` checks off… use the debug flag `&touchpull=0` (pointer.ts treats touch as before: no pull) → fails with „touch pull did not strike“.
- [ ] Step 2: `node e2e/run.mjs --only=touch` and `--counter --only=touch` → pass / fail as expected.
- [ ] Step 3: help-clips: touch-aim = swipe coarse, then a second finger rests (overlay shows two fingers) and the first moves slowly; touch-strike = finger onto the cue ball, pull back, a second finger lands, the pull creeps on, release → the stroke plays. `node tools/help-clips.mjs --only=touch-aim,touch-strike` → files written; look at the posters.
- [ ] Step 4: Commit „Touch help clips: pull at the cue ball, second finger for fine“.

### Task 5: Docs and version 1.29.0
- [ ] CHANGELOG `## [1.29.0] - 2026-12-14`, package.json/lock 1.29.0, README badge + touch controls text, CLAUDE.md (touch paragraph, Android paragraph), `npm test` + `npm run typecheck` green; commit „Release 1.29.0: touch strokes by pulling the cue ball“.
- [ ] Emulator check on `emulator-5554` (debug APK): pull at the ball strikes, second finger fine, help strike step plays the clip.
