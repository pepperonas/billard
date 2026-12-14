# Touch: stroke by pulling at the cue ball, second finger for fine (design)

Approved by the user on 2026-12-14 („Überall“, „OK“). Replaces the touch controls of 1.28.0 (Android cue bar + fine
wheel) and the browser's power rail.

## Intent
The Android controls of 1.28.0 were still too complicated, and the help's strike step (a practice instead of a clip)
looked out of line with the other steps. The user asked: why not strike on touch as with the mouse, with a second
finger for fine control, and a clip on the green table like every other help step.

## Goals
- On every touch device (Android app and phone browsers): press on the cue ball or the cue, pull back, let go = stroke.
- A second finger resting anywhere while pulling: the first finger's movement counts 1/10 (`FINE`). Lifting it: back
  to normal.
- Aiming: one finger turns as now; a second finger resting still makes the moving finger turn at 1/10.
- Pinch zoom only when both fingers move; a resting finger plus a moving one is never a pinch.
- The help's touch steps „Zielen“ and „Stoßen“ are recorded clips of the real game (green table, finger overlay), one
  language-neutral strike clip, the same in app and browser.

## Non-goals / anti-goals
- No second control (bar, wheel, rail) beside the pull: one way to strike on touch.
- Mouse, keys and gamepad unchanged (mouse still strikes with the deepest pull).

## Decisions
- Grab area on touch: the cue ball within max(22 px, 2R) (as for the mouse) or the cue shaft within max(28 px, r)
  (`TOUCH_CUE_PAD_PX`, as before 1.25.0). Short haptic tick at the grab.
- A touch release strikes with the pull at the finger (`PullGesture.releaseNow`), not the deepest pull: fine
  adjusting must be able to take power back. Under the minimum (pushed back to the ball) it cancels.
- A second finger during a pull no longer cancels and no longer starts anything else; it only switches fine on while
  it rests on the screen.
- A two-finger turn: when only one finger moves, that finger turns at FINE; when both move together the midpoint turns
  at FINE as now; when both move apart/together it is a pinch (zoom).
- Removed: browser `#touch-power` rail and `touch-practice` page, the session's `touchPull`, `fineAim`, `turnBy`,
  `pullState`, the bridge's `touchLock/touchPower/touchFire/aimTurn/touchCancel/toggleFineAim`, Android `CueBar`,
  `FineWheel`, `CueBarMath`, the setting „Kraftleiste links“, the practice in the Android tour.
- Release 1.29.0 (minor: `deploy.sh` ships the Android app too).

## Approaches considered
1. Pull at the ball on touch everywhere (chosen).
2. Pull at the ball only in the app, browser keeps its rail: two touch controls, two guides — rejected by the user.
3. Keep the cue bar and add the ball pull: two ways to strike, the complexity the user objected to.

## Left to the builder
Exact clip choreography (within the steps above), wording of the touch help texts in DE/EN.
