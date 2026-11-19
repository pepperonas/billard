# Schritt 4: offene Punkte und Entscheidungen (aus dem Ausführungsprotokoll)

## Entscheidungen
- Ruling: Snapshot gets `out: boolean` (offTable) in addition to `potted`, recorded from the sim world (offTable balls are potted with a flag in events — recordShot derives it from events) — cost: none.
- Ruling: implementers must LOOK at their screenshots (Read the PNG) and iterate on visual quality before reporting; report includes paths — cost: time.
- Task 3: review → Needs fixes: opacity fade no-op (transparent flip without recompile), 42 MB ball textures painted synchronously; minors off-table upward pop, drop-hole arc detail, pink. Ruling: transparent from start; ball tex sizes low 256/med 512/high 512/ultra 1024 painted lazily — cost: none.
- Ruling: accept high pixelRatio 1.5 (ultra keeps 2; AutoQuality steps down if slow) — matches the spec's 60 fps target — cost: slightly softer image on high-DPI displays at 'high'.
- Task 5: review → Needs fixes: auto quality cycles into ultra (30 fps) and back; MSAA rule contradicted by DPR1 shots (cap-rail still dashed); MSAA on both ping-pong buffers. Ruling: auto ceiling = high, ultra opt-in — cost: users must pick ultra manually.
- Ruling: final wave fixes I1 (mobile ceiling medium), I2 (bokeh in ultra chain, toggle enabled), and minors 5 (env after bfcache), 6 (keep ball orientation across swaps), 7 (validate/gate freeze/view/demo params), 8 (demo reuses Playback), 10 (no-WebGL/context-never-restored message), 11 (loading status hidden; C ignored in inputs), 12 (powerPreference high-performance; antialias only when low… document). I3 (worker sim) and I4 (main.ts split, Playback events, zoom, dense snapshots) become step-5 opening tasks — cost if wrong: none now.

## Zurückgestellte Kleinigkeiten
- Task 1: minor (deferred): markOut first-event = array order (sim emits in time order); loading 'done' added every frame; long doc line.
- Task 2: minor (deferred → Task 4 lighting pass): cushion-face speckle (lower normalScale on cushion faces); pool bed pastel at grazing angles = lighting/exposure; capture-contract doc overstates back of hole; disposeTable disposes shared cached textures (one-table model, add note/refcount); texture cache emptiness untested.
- Task 3: minor (deferred): requestIdleCallback without timeout; dead stripe-only texture branch.
- Task 4: minor (deferred): window.__scene and &hide= debug hooks ship unconditionally — gate behind debug param in Task 6 (e2e hooks); lamp materials permanently transparent; unlit lamp shells flat (no edge highlight).
- Task 5: minor (deferred): remaining 70–120 ms level-switch hitch (post passes/shadow programs compile on first use); into?.dispose() while compileAsync pending; snooker high DPR2 perf rerun on idle machine (in final check).
- Task 6: minor (deferred → step 5): portrait tv framing loose (~45% height), baulk line aliasing at distance; cue ball respot may cut drop animation; table button reloads page.

## Hinweise für Schritt 5
- Task 3: note for Task 5: ball materials are always transparent → may be excluded from GTAO depth/normal pass; Task 5 must verify balls get AO / or switch to opaque + alphaTest/dither fade.
- Final fix wave: re-review — 9 + cleanups addressed, no new Critical/Important (commits 3b3351d..690ada3). Ultra camera-switch hitch 33–50 → 16.8 ms.
- Note for step 5 (opening tasks): sim in a Worker (I3); split main.ts (I4); Playback.events(t0,t1) for sound; aim camera zoom in PoseCtx; denser/contact snapshots for slow motion/replay; portrait tv framing; cue-ball respot owned by a shot controller; iPadOS desktop-UA mobile detection; per-frame camera pose caching; e2e runner portability (non-macOS browser path, GPU flags) + level-swap memory check.
