# Schritt 3: offene Punkte und Entscheidungen (aus dem Ausführungsprotokoll)

## Entscheidungen
- Ruling: T2 adds `Verdict<S>` and `NoteCode` to shared/rules/types.ts — cost: none.
- Ruling: T4 drops the unspecified `frames` field from PlayResult; animation comes via onFrame — cost: none.
- Ruling: T3 free ball: a potted free ball is ALWAYS respotted and scores the value of the ball on (WPBSA 3.10); the plan's red special case is dropped (a red cannot be a free ball while reds are on — the nominated ball must not be a ball on) — cost: none (plan error).
- Ruling: accept — WPBSA: snookered when either extreme edge of every ball on is obstructed; plan line was wrong. clearPath = cue-centre corridor (other centre within 2R blocks) is correct. firstHit lowest id among ties is fine (rules use firstHitTie). — cost: none.
- Ruling: 8-ball — table is always open after the break (WPA); simultaneous first hit is legal if any tied ball is legal; group cleared evaluated on the pre-shot table, so last group ball + 8 in one shot = loss (eightEarly); missing call with 8 pocketed = eightWrongPocket (game layer prevents it) — cost if wrong: minor rule-variant differences.
- Ruling: Task 4 also fixes Task-3 minor 'replace doesn't restore ballInHand' (replay stores ballInHand; game restores before and marks cue potted when BIH 'd') — cost: none.
- Ruling: play() must never throw on client data — add reason `shotInvalid` (non-finite/zero shot, bad nominate, malformed input); throws only for invariants/timeouts. Fix in final wave together with gameHash shotNo+seed, canon skipping undefined, invariant check before commit — cost: none.
- Ruling: one final fix wave covers Important 1–4, the ruled items (shotInvalid for play AND decide → also decisionInvalid/noDecision, gameHash + shotNo/seed, canon skips undefined, invariant before commit), minors 5–11 (open table with no group balls left: the 8 may be hit first and becomes the ball on with a call, documented), last-red-on-foul test, and a seeded whole-game fuzz test (no throw, reaches over within N shots) — cost if wrong: small rework.

## Zurückgestellte Kleinigkeiten
- Task 1: minor (deferred): shadowed local `s` in geometry.test.ts; `any=true` before early return.
- Task 2: minor (deferred, fix in final wave): break foul priority can hide objectBallOffTable behind cleared noBallHit/noRail; header note for offTable+scratch on legal break; test for kitchen rule skipped on break; 8-ball never emits frameOver (client uses won/lost).
- Task 3: minor (deferred, fix in final wave — player-facing): replace doesn't restore ballInHand (miss from the D); black respot on tie treats cue ball as obstacle; tests: last red on foul → yellow on, replace after BIH miss; misses array reference reuse.

## Hinweise
- Task 3: DONE — added SnookerState.replay {on, freeBall}|null for replace; not modelled: snookering behind the free ball foul, push shot, touching ball. Miss counter reset on any non-replace decision.
- Final fix wave: re-review — 12/12 addressed, no new Critical/Important (commits faba351..115fbb8). Bias check: 22 snooker seeds → 12/10 wins, shots 1405/1398, foul points always to non-offender, turn handling correct. Respotted black / three-miss loss never reached by fuzz (covered by unit tests only).
- Note: game layer marks cue ball potted after any stroke ending in ball in hand — only fuzz exercises it (no direct test).
