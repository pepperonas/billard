# Schritt 1: offene Punkte und Entscheidungen (aus dem Ausführungsprotokoll)

Übernommen aus dem SDD-Protokoll vom 2026-11-19, damit Schritt 2 und 3 sie vorfinden.

## Entscheidungen
- Ruling: T1 adds `.superpowers/` and `dist-sim/` to .gitignore — workspace must not be committed — cost if wrong: none.
- Ruling: T5 respot of cue ball = head spot, else first free point along head string stepping 2R — avoids overlap — cost: none.
- Ruling: work on branch schritt-1-physikkern in place (fresh repo, no worktree needed) — cost: none.
- Ruling: converging jaws (taper) are intended — real pockets have a throat narrower than the mouth (facing angle) — fix = document + make capture consistent: keep r, but add Segment.kind ('cushion'|'jaw') and real jaw tests (no intrusion into field, jaws converge for middle / parallel-or-converging for corner, throat width test) — cost if wrong: pocket feel tuned in step 2+.
- Ruling: Task 3 — controller dispatch wrongly said J.z=0; corrected to brief's 3D slip before review (+ test: follow reduces throw) — cost: none.
- Ruling: do NOT widen tests; brief ranges match real billiards (stun rail rebound is wider than incidence because restitution cuts the normal component more than friction cuts the tangent). Retune eCushion 0.85 → 0.75 (global constants are "Startwerte, später justierbar") and restore brief ranges — cost if wrong: retune in step 2.
- Ruling: normal impulse along tilted contact normal (z part absorbed by table) accepted — this is Han's model; brief's "horizontal" wording was a simplification — cost: none.
- Ruling: 30° rule range → 27°–35°. Rationale: the ideal half-ball rolling deflection is ~33.7° (Alciatore), so the plan's 34° upper bound was the plan author's (controller's) error, not the model's; friction moving it +2° stays within "~30° rule" folklore range. Remove it.fails. Cost if wrong: retune muBall in step 2.
- Ruling: cloth.ts pre-step snap accepted pending review (energy-safety fix found by integration).
- Ruling: one fix wave covers Important 1+2 and minors 3,4,5,6,7,9 plus `timedOut` in simulate result — all cheap and load-bearing for steps 2–7 — cost if wrong: small rework.
- Ruling: events emitted on contact ONSET only (no contact for that pair in previous substep) — rules count real contacts, audio not spammed — cost if wrong: a genuine re-impact within 1 ms after separation is merged (inaudible, rules-irrelevant).
- Ruling: overlap bound 1e-4 holds for the pool break test; global bound documented as 2e-4 and pinned by a snooker break test — cost: none visible (0.14 mm).
- Ruling: airborne state (jump/off-table) deferred to step 2; Ball/hash can change additively then since nothing is persisted yet — cost: hash format change in step 2.
- Ruling: bench export stays in the sim bundle for now (needed by determinism check) — cost: few KB.
- Ruling: contact-onset uses 1 mm release hysteresis (CONTACT_RELEASE) — plain prev-substep rule left 47 events from micro-hops — cost if wrong: two real impacts <1 mm apart in space count as one event.
- Parked — "rail, away, back" test doesn't prove same-segment re-impact — Ruling: real, deferred to step 2 (probe confirms behavior works) — cost: a regression in hysteresis release could go unnoticed until then.
- Parked — step() doesn't check scratch size — Ruling: real, harmless to physics; add length assert in step 2 — cost: wrong event onsets only if misused.

## Zurückgestellte Kleinigkeiten
- Task 1: minor (deferred): README German vs CLAUDE.md English — house style, keep.
- Task 1: minor (deferred): table.ts:20 overlong comment line.
- Task 2: minor (deferred): no oblique-launch / negative w.z test; slip helper duplicated in test.
- Task 3: minor (deferred): 3 console.log in tests/sim/ball-ball.test.ts (test output noise) — remove in final fix wave.
- Task 4: minor (deferred): oblique endpoint hit with spin; energy test 20→~200 cases incl. jaws; test pinning slip≈0 when cap binds; no clean RED run (process).
- Task 5: minor (deferred): substep count from linear speed only; consider sqrt(v²+0.4R²|w|²) in step 2.
- Task 6: minor (deferred): regex-based export stripping in e2e/determinism.mjs is brittle.

## Hinweise für spätere Schritte
- Task 1: note for Task 5: middle jaw tip (~0.056 m from c) lies inside capture r 0.065 — Task 5 must make pocket capture and jaw contacts agree (contacts resolved before pocket check; test straight shot into middle pocket too).
- Task 4: note for step 2 (effet tuning): reverse english ≈ stun angle (Coulomb cap saturates); real tables show reverse english narrowing the angle — revisit cushion friction model (e.g. Mathavan) when tuning spin.
- Task 6: note: determinism verified on arm64 only; VPS server is x86_64 — IEEE basic ops + sqrt are correctly rounded, JS has no FMA contraction, so cross-arch should match; verify in step 7 (online) by running runScenario on the VPS.
- Cross-arch determinism verified: VPS x86_64 Node 20.20.2 runScenario(1,1000) = 7022373e7b3a7cbc / 5237 events, identical to local arm64 (dist-sim at ab97f1a). Temp dir on VPS removed.
- Note for step 3 (rules): frozen pairs at shot start emit an onset event at first contact; a pair resting-in-contact and pushed again in the same shot emits no new event.
