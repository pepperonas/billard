# Controller Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Play the whole game with a PS4 or Xbox Series controller. Every connected controller drives the player on turn, so two players can share one controller.

**Architecture:**
- `input/gamepad.ts` merges all connected standard pads.
- A new pure module `input/pad-nav.ts` turns pad buttons into edge events (press, auto-repeat) and does spatial focus selection.
- A small client module `app/pad-ui.ts` routes those events each frame:
  - while a dialog or menu is open, or the 8-ball call / snooker nomination is shown: to UI focus;
  - while placing: to the placement;
  - otherwise: to the existing aim intents.
- Button glyphs come from the last used pad's vendor.

**Tech Stack:** TypeScript, Vitest, playwright-core e2e with a stubbed `navigator.getGamepads`.

**Spec:** `docs/superpowers/specs/2026-11-24-controller-design.md`

## Global Constraints
- The mapping is exactly the spec's table.
  - Start/Options = pause (as Esc). B/○ = back/close/skip replay. Y/△ = replay (R). X/□ = camera (C). RB/R1 = re-pick ball in hand (M).
  - Left stick moves the cue ball while placing; A/✕ places (Enter).
  - D-pad or left stick moves focus spatially in menus, dialogs, the call and the nomination; A/✕ activates. ←/→ on a slider or segment behaves like the keyboard.
  - Holding repeats after 400 ms, then every 120 ms.
- Aim-phase controls stay unchanged (input/gamepad.ts header).
- A pad never acts for the computer or for the online opponent. The table stays locked exactly as it is for mouse and keyboard.
- The DOM rule (step 5): no display/[hidden] change while a stroke runs. Glyph text updates only at rest.
- UI texts are in DE and EN. Every new e2e check has a counter variant. Every new pin is mutation-checked. Keep the CLAUDE.md counter total correct.
- No regression above 1 ms per frame.
- Another session on this machine runs `pkill -f "node e2e/run.mjs"`: start runs as `node ./e2e/run.mjs`.

## Review Focus
1. **A held from the aim phase into a dialog**, or from a dialog that closes into the aim phase. Expected: a press counts only for the context it started in. A dialog's A never becomes a pull, and a pull's release never activates a button.
2. **Two pads used at once.** Rates add up (clamped). A press on either pad counts. Pads joining or leaving mid-game cause no stuck pull.
3. **Pad presses while the computer thinks, or during the online opponent's turn.** Expected: ignored at the table, but pause/menu still works.
4. **Focus that has nowhere to go.** Expected: it stays put; it never focuses something hidden (visibility `off`) or behind the top modal.
5. **The browser's Gamepad API** only reports pads after a first button press, and some browsers report non-standard mappings. Expected: non-standard pads are ignored, as today; nothing throws.

---

### Task 1: Pad events, routing and focus

**Files:**
- Create: `client/src/input/pad-nav.ts`, `client/src/app/pad-ui.ts`
- Modify: `client/src/input/gamepad.ts` (merge all pads), `client/src/app/session.ts` / `client/src/app/flow.ts` / `client/src/main.ts` (wiring)
- Test: `tests/client/pad-nav.test.ts`

**Interfaces:**
- `pollGamepads(): { intents: Intents; pads: PadLike[] }`. Merges every connected standard pad with `mergeIntents`. The old `pollGamepad` either becomes a wrapper or is removed.
- `type PadButton = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'start' | 'up' | 'down' | 'left' | 'right'`.
- `class PadEdges { update(pads: PadLike[], now: number): PadButton[] }`. It returns presses and auto-repeats (400/120 ms) since the last call, for `up/down/left/right` from the D-pad (buttons 12–15) or the left stick past 0.5. `a/b/x/y` = 0–3, `lb/rb` = 4/5, `start` = 9. An OR over all pads. A button already held when a context starts does not fire: see `PadEdges.swallow()`.
- `pickFocus(from: Rect | null, dir: 'up'|'down'|'left'|'right', candidates: readonly { el: T; r: Rect }[]): T | null`. The nearest candidate whose centre lies in the direction (within a 45° cone first, then any in that half-plane), scored by distance plus perpendicular offset × 2. Pure.
- `type PadVendor = 'playstation' | 'xbox'`; `padVendor(id: string): PadVendor`. PlayStation if the id contains `054c` or matches /dualshock|dualsense|wireless controller|playstation/i; otherwise xbox.
- `app/pad-ui.ts` exports `createPadUi(deps)` with `frame(now)`. It routes the edges each frame:
  - modal open, or the call/nomination shown → focus/activate/back;
  - placing → `place` moves and the Enter equivalent;
  - otherwise → start, b, x, y and rb do their keyboard equivalents (Esc, skip, C, R, M), using the same functions the keys call, not synthetic key events.
- Debug `__billard.pad()` = `{ vendor, lastButton, context }`.

- [ ] **Step 1:** Write failing unit tests:
  - `PadEdges`: press, release, repeat at 400 then 520 ms; two pads OR'ed; a pad disappearing does not fire; `swallow()` keeps a held A from firing.
  - `pickFocus`: right picks the nearest on the right, not the nearest overall; with nothing in that direction it returns null; the cone is preferred over the half-plane.
  - `padVendor`: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)' → playstation, 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e …)' → xbox, '' → xbox.
  - `pollGamepads`: two pads, turn 0.5 + 0.7 → 1 (clamped); pull if either; non-standard ignored.
- [ ] **Step 2:** Run `npx vitest run tests/client/pad-nav.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the interfaces, then wire `createPadUi` into the frame loop. Hand the A press over between contexts with `swallow()` (Review Focus 1). Focus candidates are the visible, enabled buttons, inputs, sliders and radio labels inside the top modal (`modalOpen()`), else the visible call hotspots or nomination buttons. Show the browser's focus ring (`:focus-visible` already exists).
- [ ] **Step 4:** Run `npm test` and `npm run typecheck`. Expected: PASS. Mutation-check each new test once.
- [ ] **Step 5:** Commit `feat(client): play with a controller everywhere, one controller for both players`.

### Task 2: Glyphs, help, e2e, docs

**Files:**
- Modify: `client/src/ui/hint.ts` and the controls help (`controlsHelp`, i18n), `e2e/run.mjs`, `CLAUDE.md`, `README.md`
- Test: e2e plus a unit test for the glyph labels

**Interfaces:**
- `padLabel(vendor: PadVendor, b: PadButton | 'lt' | 'rt' | 'ls' | 'rs' | 'r3'): string`. playstation: ✕ ○ □ △ L1 R1 L2 R2 Options; xbox: A B X Y LB RB LT RT Menu.
- The hint line shows a short pad line once a pad has been used. The Bedienung card gets a section „Controller“ for the active vendor.

- [ ] **Step 1:** Write the failing e2e checks. Stub `navigator.getGamepads` in an init script with a scriptable pad (`window.__pad = { id, buttons[17], axes[4] }`, `mapping: 'standard'`, `connected: true`).
  - **Shared pad:** start menu → D-pad/A start „Zwei Spieler“ 8-ball, place by stick + A, break by holding A; then the other player strikes with the same pad and the scoreboard's turn changes.
    - Counter: the pad ignored (`&nopad=1`).
  - **Foul dialog:** a foul dialog is answered by D-pad + A; B does not dismiss a non-dismissible decision.
    - Counter: pad focus off (`&nopadfocus=1`).
  - **8-ball call:** chosen by D-pad + A.
    - Counter: `&nopadfocus=1`.
  - **Glyphs:** with a 054c id the help card shows ✕; with 045e it shows A.
    - Counter: vendor forced to xbox (`&padvendor=xbox`).
- [ ] **Step 2:** Run them; they fail.
- [ ] **Step 3:** Implement the glyphs and the help. Run `npm test`, `npm run typecheck`, `node ./e2e/run.mjs` and `node ./e2e/run.mjs --counter`, then `npm run perf -- --interactive --rounds=1` (no regression above 1 ms).
- [ ] **Step 4:** Update CLAUDE.md (input section, debug hooks, e2e list and total) and the README „Bedienung“ (a controller section with both glyph sets). Commit `feat(client): controller glyphs and help; e2e and docs`.

### Task 3: Deploy (controller)
- Final review plus one fix wave, then merge into `main`, push, `deploy/deploy.sh`, and the live checks `--only=online` and `--only=pwa`.
