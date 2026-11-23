# Kugelausgabe und echte Löcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pool pockets become dark, deep holes. A potted ball falls in, disappears, and rolls into a ball return at the head end. Snooker gets deep, see-through net pockets.

**Architecture:**
- A pure module computes the trough geometry, its slots and the order of the balls in it.
- `BallSet` gets a new phase `return`: the drop (unchanged) ends in the hole, then the ball rolls along the trough to its slot.
- The session tells `BallSet` which balls lie in the return before the current playback (`setReturn`). Balls potted during the playback are appended when their drop ends, so a replay, a reload and an online adopt all show the same thing.

**Tech Stack:** TypeScript, Three.js, Vitest, playwright-core e2e (`e2e/run.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-24-kugelausgabe-design.md`

## Global Constraints
- `shared/` stays untouched; `npm run e2e:determinism` stays `OK baa02a3630e9fe4c`.
- The return lies at the head end (sim x < 0, the kitchen side `poolSpots(t).headX`), on the cabinet below the rail. Pool only.
- A ball reaches its trough slot about 1 s after it vanished in the hole. With `prefers-reduced-motion` it jumps to the slot.
- The order in the trough is the order the balls fell.
- No camera move and no slow motion for the return.
- DOM rule (step 5): no `display`/`[hidden]` change while a stroke runs. No regression above 1 ms per frame; the phone gate stays green.
- Every new e2e check has a counter variant that fails with its own message. Every new pin is mutation-checked once. Keep the CLAUDE.md counter total correct.

## Review Focus
1. **A replay of a stroke that potted balls:** the trough must show only the balls from before the stroke at the replay's start, and the replay's balls must arrive again. Never doubled, never missing. Pinned in Task 2 (unit) and Task 3 (e2e).
2. **Ball in hand after a scratch:** the cue ball goes into the return like any ball and leaves it the moment it is placed or previewed on the cloth. It must never be shown twice. Pinned in Task 1 (`returnOrder`) and Task 2 (unit).
3. **A re-rack, a new game, training undo or re-rack, and an online adopt:** the trough shows exactly the balls potted in the current position. Pinned in Task 1 and Task 3 (e2e after reload).
4. **More balls than slots:** an 8-ball frame can pot all 15 balls plus the cue ball. Every ball needs a visible slot, never overlapping. Pinned in Task 1.
5. **Low quality and the phone:** the trough is drawn on every level and costs no measurable frame time. Pinned in Task 3 (phone gate run).

---

### Task 1: The return's geometry and order (pure)

**Files:**
- Create: `client/src/render/ball-return.ts`
- Create: `client/src/game/return-order.ts`
- Test: `tests/client/ball-return.test.ts`

**Interfaces:**
- Produces:
  - `interface Trough { entry: P3; slots: readonly P3[]; dir: Vec2 }`. Sim coordinates; `z` is the height of the ball's BOTTOM relative to the cloth. `entry` is where a ball appears at the trough's upper end. `slots[0]` is the first ball's resting place at the far end, and each next slot is one ball diameter + 1 mm back toward the entry.
  - `troughFor(t: Table, R: number): Trough` (pool only; throws for snooker). The trough runs across the head end's short side, outside the rail's outer edge (`tableDims(t)`). Its floor lies below the cloth and above the floor (`tableDims(t).floor`). It needs at least 16 slots; if one straight run along the short side cannot hold 16, it folds into a second row behind the first.
  - `returnPose(tr: Trough, n: number, t: number, reduced: boolean): { x: number; y: number; z: number; roll: number; done: boolean }`. The pose `t` seconds after the ball appeared at `entry`, for slot `n`. It eases from `entry` to `slots[n]` within `RETURN_TIME` = 1.0 s (the ball's speed falls smoothly to 0 at the slot). `roll` is the rolled distance in metres, used to spin the ball. `reduced` puts it at the slot at once.
  - `returnOrder(log: PotLog | readonly PotEntry[], potted: ReadonlySet<number>): number[]`. The ids that lie in the return now: every potted id in the order the log names them (by `shotNo`, then the order within the stroke). Potted ids the log does not know (a seeded or incomplete log) are appended in ascending order. Ids that are no longer potted (the 8 spotted, a placed cue ball, a re-rack) are left out. Use the existing `PotLog`/`PotEntry` types from `client/src/game/tray.ts` / `shared/game/pots.ts`.

- [ ] **Step 1: Write failing tests**
  - `troughFor(poolTable)`:
    - every slot's x < `poolSpots(t).headX` and outside the rail's outer edge;
    - every slot's z is below 0 and above `tableDims(t).floor`;
    - at least 16 slots;
    - any two slot centres are ≥ 2R apart;
    - `troughFor(snookerTable)` throws.
  - `returnPose`:
    - t = 0 is at `entry`;
    - t ≥ 1.0 is at `slots[n]` with `done` true;
    - the distance to the slot falls monotonically over 0–1 s, sampled every 10 ms;
    - `reduced` gives the slot at t = 0.
  - `returnOrder`:
    - a log [{shotNo 0, ids [3, 11]}, {shotNo 2, ids [0]}] with potted {3, 11, 0} → [3, 11, 0];
    - with 0 no longer potted → [3, 11];
    - a potted 5 the log doesn't know is appended → [3, 11, 5];
    - an empty log with potted {9, 2} → [2, 9].
- [ ] **Step 2:** `npx vitest run tests/client/ball-return.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the three functions with the signatures above. The trough's shape (tilt, depth, row fold) is the implementer's choice within the tested bounds.
- [ ] **Step 4:** Run the same command. Expected: PASS. Mutation-check one assertion per function.
- [ ] **Step 5:** Commit `feat(client): ball return geometry and order`.

### Task 2: Pool holes, the trough mesh, and the return phase

**Files:**
- Modify:
  - `client/src/render/table-geom.ts` (`BAGS.pool` → a deep, dark hole; snooker stays for Task 3);
  - `client/src/render/table.ts` (`addPocket` for pool: a dark lined tube instead of the net cup; the trough mesh at the head end: a wood or metal channel matching the cabinet);
  - `client/src/render/balls.ts` (`BallSet`: phase `return`, `setReturn`);
  - `client/src/app/session.ts` and `client/src/game/training.ts` (or wherever the playback starts and ends: call `setReturn`);
  - `client/src/audio/voices.ts` / `engine.ts` (a quiet roll voice when a ball enters the trough).
- Test: `tests/client/ball-return.test.ts` (BallSet part), plus the existing `tests/client/*` that pin pockets.

**Interfaces:**
- Consumes: `troughFor`, `returnPose`, `returnOrder`, `RETURN_TIME` (Task 1).
- Produces:
  - `BallSet.setReturn(ids: readonly number[]): void`. These balls rest in the trough at slots 0..n−1 while their snapshot says potted.
  - A ball that is potted during the current playback and not in that list gets the next free slot when its drop leaves sight in the hole, then follows `returnPose`.
  - `reset()` (time going back) keeps the list set by `setReturn` but drops the appended ones.
  - A ball whose snapshot is not potted is never shown in the trough.
  - Snooker: `setReturn` is a no-op.
  - Debug `state().returned: number[]`: the ids shown in the trough in slot order.
  - Debug `&noreturn=1`: potted pool balls stay hidden after the drop. This is the e2e counter.

- [ ] **Step 1: Write failing unit tests** on a `BallSet` with a fake snapshot sequence, the pattern of the existing BallSet tests (find them with `grep -rl "new BallSet" tests`):
  - ball 3 potted in a playback → after the drop it shows at `slots[0]` once `RETURN_TIME` has passed, and `returned` is [3];
  - time goes back (a replay) with `setReturn([])` → ball 3 is hidden until it is potted again, then arrives again, `returned` [3] (not [3, 3]);
  - `setReturn([3])` and then ball 3 seen on the table (re-rack, undo) → not in the trough;
  - cue ball 0 potted, then the snapshot shows it on the cloth (placed) → it leaves the trough at once;
  - `setReturn` on a snooker BallSet → `returned` stays [].
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The pool hole: the ball keeps its real fall (`dropPath`) and is hidden once its top is below the hole's visible depth. The throat is dark enough that nothing below reads as a floor.
  - The trough mesh is built with the table (part of every stage, freed with it).
  - The session calls `setReturn(returnOrder(controller.pots, pottedIds(game.world)))` at the start of every playback (own strokes, the computer's, online replays, the R replay: with the position BEFORE the stroke) and at rest. Training does the same with its own state: its undo and re-rack must reset the trough.
  - The roll voice: when a ball starts its return path, play a quiet low noise roll lasting `RETURN_TIME`, through the existing voice pool.
- [ ] **Step 4:** `npm test`, `npm run typecheck`. Expected: PASS. Mutation-check each new test once.
- [ ] **Step 5:** Commit `feat(client): pool pockets are holes, potted balls roll into the return`.

### Task 3: Snooker nets, e2e, screenshots, docs

**Files:**
- Modify:
  - `client/src/render/table-geom.ts` (`BAGS.snooker`: a deep net bag);
  - `client/src/render/table.ts` (a snooker net you can see the ball through: open mesh on the alpha map, dark leather throat above it);
  - `e2e/run.mjs` (replace the round-2 pocket-visibility check);
  - `CLAUDE.md` (pocket bullets, the e2e list and the counter total);
  - `README.md` (only if it describes pockets).

**Interfaces:**
- Consumes: `state().returned`, `__billard.meshOnScreen(id)`, `&noreturn=1` (Task 2).

- [ ] **Step 1: Write the failing e2e checks**, replacing the round-2 check "the potted ball is visible in the pocket".
  - **Pool:**
    - a training stroke pots the blue ball (id 2) into a corner pocket;
    - once at rest, `state().returned` includes 2;
    - from the tv camera the ball's mesh lies at its trough slot and shows blue on ≥ 20 % of its disc (the existing hue test on a screenshot);
    - nothing blue shows inside the pocket's hole area.
    - Counter: `&noreturn=1`.
  - **Pool, after a reload** (online, re-using the online tray check's frame): the balls potted on the break lie in the trough on both pages in the same order.
    - Counter: `&noseed=1`, or `&noreturn=1` if that fits better.
  - **Snooker:**
    - a training stroke pots the blue (id 19) into a corner pocket;
    - from the tv camera it shows blue on ≥ 15 % of its disc inside the pocket area (through the net).
    - Counter: `&oldpocket=1`, now meaning the closed, flat cup.
- [ ] **Step 2:** Run `node e2e/run.mjs --only=pocket` (or the check's filter name). Expected: FAIL before the snooker change.
- [ ] **Step 3:** Implement the snooker net. Then run `npm test`, `npm run typecheck`, `npm run e2e` and `node e2e/run.mjs --counter`. Then run `npm run perf -- --mobile` (phone targets met).
- [ ] **Step 4: Screenshots** to `temp/return/`:
  - a pool corner pocket from the aim camera, after a pot (an empty hole);
  - the trough from the tv camera and from the top, with ~6 balls in it;
  - a snooker pocket with a ball;
  - each at 1440 and 390×844.

  Look at each one.
- [ ] **Step 5:** Update CLAUDE.md and the README. Commit `feat(client): snooker net pockets; e2e and docs for the ball return`.

### Task 4: Deploy (controller)
- Final review plus its fix wave, then merge into `main` and push.
- Run `deploy/deploy.sh`, then the live checks `--base=https://billard.celox.io --only=online` and `--only=pwa`.
- Send the pool screenshots to the user.

## User request 2026-11-24 (runs after Task 2, before Task 3)

### Task 5: Background sounds can be switched off
The user asked: „ich möchte hintergrund geräusche ausstellen können.“ The background sounds are the room: the club murmur, the chatter band, and the glass clinks every 6–20 s (`client/src/audio/engine.ts` `room`/`clink`, `mix.room`).

Requirements:
- Add a new setting `ambience: boolean` to `Settings` (`client/src/ui/settings.ts`). The default is `true`. Validate it on its own, like the other fields: a bad value falls back to `true` alone.
- In the settings dialog, add a segment „Hintergrundgeräusche: An / Aus“ / „Background sounds: On / Off“ directly under the sound segment. It uses the existing segment pattern and keyboard behaviour, with touch targets of at least 44 px at 390×844.
- It applies live (flow `apply`, like `sound`/`volume`):
  - Off: the `mix.room` gain goes to 0 over about 0.2 s, no clink timer fires, and no clink is played.
  - On: the room fades back in.
  - Ball, cushion, pocket, cue and return sounds are unaffected.
  - With `sound` off everything stays silent, as before.
  - The segment is disabled while sound is off, as the volume slider is.
- The offline render (`renderShot`, `npm run audio`) is unchanged.
- Tests:
  - Unit: the settings validation, plus the mixer/engine: room gain 0 and no clink scheduled when off, back on when switched on. Use the existing engine tests' fake AudioContext.
  - e2e: the settings dialog has the segment; switching it off sets `__billard.audio.state()` (extend the state with `ambience` and the room gain) to room gain 0 while ball voices still play on a stroke. Counter: a debug flag that ignores the setting.
  - Mutation-check each new pin once. Update the README and CLAUDE.md (Settings and Sound bullets, e2e count).
- Commit `feat(client): background sounds can be switched off`.
