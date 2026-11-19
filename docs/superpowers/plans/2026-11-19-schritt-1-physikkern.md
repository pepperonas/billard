# Schritt 1: Gerüst + Physikkern – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ein lauffähiges TypeScript-Projekt mit einem render-freien, deterministischen Billard-Physikkern in `shared/sim`: Kugeln gleiten, rollen und kommen zur Ruhe, stoßen aneinander und an Banden und Taschenbacken, fallen in Taschen und erzeugen eine Ereignisliste. Der Kern rechnet in Node und Chromium bitgleich.

**Architecture:** Wir rechnen in einer 2D-Tischebene mit 3D-Drehvektor, mit festem Zeitschritt und Unterteilung bei hoher Geschwindigkeit. Jeder Kontakttyp (Tuch, Kugel-Kugel, Bande/Backe, Tasche) liegt in einer eigenen Datei als reine Funktion über veränderliche `Ball`-Objekte. `simulate()` läuft, bis alle Kugeln ruhen, und liefert Ereignisse sowie optional Einzelbilder für die spätere Animation.

**Tech Stack:** TypeScript (strict), Vite 8, Vitest 5, playwright-core (nur für den Determinismus-Check), Node 20. Konfiguration nach dem Vorbild von `/Users/martin/claude/world-of-tennis`.

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md`

## Global Constraints

- `shared/` kennt kein DOM, kein Three.js, kein `Math.random` und kein `Date`. Die einzige Zufallsquelle ist `rng()` in `shared/rng.ts`.
- In `shared/sim` sind nur `+ - * /`, `Math.sqrt`, `Math.abs`, `Math.min`, `Math.max`, `Math.ceil`, `Math.floor` und `Math.sign` erlaubt. Keine Trigonometrie, kein `exp`/`pow`/`log`. Ein Quelltext-Test erzwingt das.
- SI-Einheiten. Achsen: `x` entlang der langen Tischseite, `y` entlang der kurzen, `z` nach oben. Der Tischursprung liegt in der Mitte der Spielfläche. Der Drehvektor `w` ist 3D (rad/s).
- Fester Schritt `DT = 1/1000` s. Innerhalb eines Schritts wird unterteilt, sodass keine Kugel pro Teilschritt mehr als `R/4` zurücklegt.
- Kugeln: Pool `R = 0.028575`, `m = 0.17`; Snooker `R = 0.02625`, `m = 0.142`. `I = 2/5·m·R²`.
- Spielfläche: Pool 2,54 × 1,27 m, Snooker 3,569 × 1,778 m.
- Physik-Konstanten (je Tisch in `table.physics`, Startwerte, später justierbar): `g = 9.81`, `muSlide = 0.2`, `muRoll = 0.01` (Snooker `0.008`), `muSpin = 0.022`, `eBall = 0.95`, `muBall = 0.06`, `eCushion = 0.85`, `muCushion = 0.2`, Banden-Nasenhöhe `h = 0.635·2R`.
- Taschen-Mündungen: Pool Ecke 0,116 m, Mitte 0,130 m; Snooker Ecke 0,089 m, Mitte 0,105 m.

## Review Focus

1. **Kugeln, die sich zu Beginn berühren** (eng gestelltes Dreieck, Kugel an der Bande): Ohne Stoß bleiben sie exakt liegen, ohne Zittern und ohne Auseinanderdriften. → Task 5, `rack bleibt ruhig`.
2. **Sehr harte Stöße (12 m/s)**: Keine Kugel tunnelt durch eine Bande oder eine andere Kugel, keine verlässt die Spielfläche. → Task 5, `kein Tunneln bei 12 m/s`.
3. **Break mit vielen gleichzeitigen Kontakten**: Die Gesamtenergie steigt nie, nach jedem Schritt überlappen sich keine zwei Kugeln um mehr als 0,1 mm. → Task 5, `break: Energie steigt nie, keine Überlappung`.
4. **Kugel an einer Taschenbacke oder knapp an der Taschenkante**: Die Simulation endet immer (Zeitdeckel 60 s), es entsteht kein ewiges Hin-und-her. → Task 5, `200 Zufallsstöße enden alle`.
5. **Treffer genau auf den Endpunkt einer Backe**: Es entstehen keine NaN-Werte, die Kugel prallt ab. → Task 4, `Ecktreffer ohne NaN` und Task 5 (NaN-Prüfung in den Zufallsstößen).

---

### Task 1: Projektgerüst, Vektor-Hilfen und Tischgeometrie

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `README.md` (kurz), `CLAUDE.md` (Regeln für `shared/`, Befehle)
- Create: `shared/rng.ts` (wörtlich aus `world-of-tennis/shared/rng.ts`)
- Create: `shared/sim/vec.ts`, `shared/sim/table.ts`, `shared/sim/types.ts`
- Test: `tests/sim/table.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `type Vec2 = { x: number; y: number }`, `type Vec3 = { x: number; y: number; z: number }`
  - `type Ball = { id: number; p: Vec2; v: Vec2; w: Vec3; potted: boolean }`
  - `type Segment = { a: Vec2; b: Vec2; n: Vec2 }` (`n` = Einheitsnormale zur Spielfläche hin)
  - `type Pocket = { c: Vec2; r: number; kind: 'corner' | 'middle' }` (`r` = Fangradius des Mittelpunkts)
  - `type Physics = { g; muSlide; muRoll; muSpin; eBall; muBall; eCushion; muCushion; noseH }` (alle `number`)
  - `type Table = { kind: 'pool' | 'snooker'; length: number; width: number; R: number; m: number; cushions: Segment[]; pockets: Pocket[]; physics: Physics }`
- Produces (`vec.ts`): kleine reine Helfer `add, sub, scale, dot, len, norm, cross3` (keine Allokation in heißen Pfaden nötig; die Implementierenden dürfen Varianten mit Ausgabeparameter ergänzen)
- Produces (`table.ts`): `makeTable(kind: 'pool' | 'snooker'): Table`

Geometrie: Je lange Seite gibt es zwei Bandensegmente (zwischen Ecke und Mitte), je kurze Seite eines. Jede Taschenmündung bekommt zwei Backensegmente, die von den Bandenenden um 45° (Ecke) bzw. 15° (Mitte) gegen die Normale in die Tasche laufen, 0,05 m lang. Die Segmente liegen auf der Bandenlinie (Kugelmittelpunkt stößt an, wenn er `R` vom Segment entfernt ist). Der Fangradius `r` beträgt die halbe Mündung. Der Taschenmittelpunkt `c` liegt bei Ecktaschen 0,7·R hinter der Ecke, bei Mitteltaschen R hinter der Bandenlinie.

- [ ] **Step 1: Gerüst anlegen.** `package.json` (`"type": "module"`, Scripts `test: vitest run`, `typecheck: tsc --noEmit`, devDependencies `typescript ^7`, `vitest ^5`, `vite ^8`, `@types/node ^22`, `playwright-core ^1.65.1`), `tsconfig.json` und `vitest.config.ts` wie bei Netzroller (ohne Client/Server-Einträge, die noch fehlen). Dann `npm install`.
- [ ] **Step 2: Failing test schreiben** – `tests/sim/table.test.ts`:
  - `pool: 6 Taschen, 4 Ecken + 2 Mitte`: `makeTable('pool').pockets.length === 6`, Ecken an `(±1.27, ±0.635)` ± 0,05.
  - `snooker: Maße und Kugel`: `length 3.569`, `width 1.778`, `R 0.02625`, `m 0.142`.
  - `Normalen zeigen nach innen`: Für jedes Segment ist `dot(n, sub(origin, mitte(seg))) > 0` bei Bandensegmenten; jede Normale hat Länge 1 ± 1e-12.
  - `Mündungsbreite`: Abstand der beiden inneren Bandenenden an jeder Tasche = Mündungswert aus den Global Constraints ± 1e-9.
- [ ] **Step 3: Test laufen lassen** – `npx vitest run tests/sim/table.test.ts`, erwartet: FAIL (Modul fehlt).
- [ ] **Step 4: `types.ts`, `vec.ts`, `table.ts`, `rng.ts` implementieren.** Die Backenwinkel als Richtungsvektoren mit `Math.sqrt` bilden (45°: `(1/√2, 1/√2)`; 15°: `cos 15° = (√6+√2)/4`, `sin 15° = (√6−√2)/4`), ohne Trigonometrie.
- [ ] **Step 5: Test + `npm run typecheck` grün.**
- [ ] **Step 6: Commit** – `git add -A && git commit -m "feat(sim): project scaffold and table geometry"`

### Task 2: Bewegung auf dem Tuch (Gleiten, Rollen, Drehen, Ruhe)

**Files:**
- Create: `shared/sim/cloth.ts`
- Test: `tests/sim/cloth.test.ts`

**Interfaces:**
- Consumes: `Ball`, `Physics`
- Produces: `clothStep(b: Ball, R: number, ph: Physics, dt: number): void` – bewegt `p` um `v·dt` und wendet die Reibung an. `isAtRest(b: Ball, R: number): boolean` (`|v| < 1e-4` und `|w| < 1e-2`, dann wird alles exakt auf 0 gesetzt).

Algorithmus (Standardmodell, Kontaktpunkt `r = (0,0,−R)`):
```
u = v + (w × r)_xy = (v.x − R·w.y, v.y + R·w.x)          // Schlupf am Tuch
gleitend (|u| > 1e-6):
  û = u/|u|;  a = μs·g
  v   −= a·û·dt
  w.x −= (5a/(2R))·û.y·dt;   w.y += (5a/(2R))·û.x·dt
  wenn der Schlupf durch diesen Schritt das Vorzeichen wechselt: auf Rollen einrasten
    (v unverändert lassen, w.x = −v.y/R, w.y = v.x/R)
rollend: v −= μr·g·v̂·dt (nie über 0 hinaus), w.x = −v.y/R, w.y = v.x/R
w.z    -= sign(w.z)·(5·μsp·g/(2R))·dt (nie über 0 hinaus)
```

- [ ] **Step 1: Failing tests** – `tests/sim/cloth.test.ts` (Pool-Tisch, Kugel ohne Drall mit `v0 = 2 m/s` „gestoßen“, also gleitend):
  - `Gleiten geht bei 5/7 v0 in Rollen über`: Simuliere mit `DT`, bis `u ≈ 0`; dann `|v| = 5/7·2 ± 0.005`.
  - `Zeit bis Rollen = 2 v0 /(7 μs g)`: ± 2 ms.
  - `Rollstrecke bis Ruhe = v_roll²/(2 μr g)`: ± 1 %.
  - `Rückdrall kehrt die Laufrichtung um`: `v = (1,0)`, `w.y = −3/R·1` (starker Rückdrall) → nach Einrasten ist `v.x < 0`.
  - `Seitendrall klingt ab, ohne die Bahn zu ändern`: `w.z = 30`, `v = 0` → `w.z` erreicht 0 nach `30 / (5 μsp g/(2R))` s ± 2 ms, `p` bleibt unverändert.
  - `Ruhe ist exakt`: Nach Ruhe sind `v` und `w` exakt 0 und `isAtRest` liefert `true`.
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: `clothStep` und `isAtRest` implementieren** (siehe Algorithmus).
- [ ] **Step 4: Tests grün.**
- [ ] **Step 5: Commit** `feat(sim): sliding, rolling and spin decay on cloth`

### Task 3: Kugel-Kugel-Stoß mit Throw

**Files:**
- Create: `shared/sim/ball-ball.ts`
- Test: `tests/sim/ball-ball.test.ts`

**Interfaces:**
- Produces: `collideBalls(a: Ball, b: Ball, R: number, m: number, ph: Physics): number` – wendet Normal- und Reibungsimpuls an, schiebt eine Überlappung je zur Hälfte auseinander und gibt die Normalgeschwindigkeit beim Aufprall zurück (≥ 0; `0` bedeutet: kein Stoß, weil sich die Kugeln trennen). `touching(a, b, R): boolean` (Abstand ≤ 2R + 1e-9).

Algorithmus: `n = norm(b.p − a.p)`. Annäherung `vn = dot(a.v − b.v, n)`; ist `vn ≤ 0`, nur die Überlappung auflösen und `0` zurückgeben. Sonst gilt `Jn = (1+eBall)·m/2·vn` entlang `n` (a −, b +). Schlupf am Kontaktpunkt (3D, `v.z = 0`): `s = (a.v + a.w × (R n)) − (b.v + b.w × (−R n))`, davon den Anteil entlang `n` entfernen. `Jt = min(muBall·Jn, |s|·m/7)` entgegen `ŝ`, wirkt auf `a.v` und `a.w` (`Δw = (r × J)/I`) und entgegengesetzt auf `b`. Die z-Komponente der Geschwindigkeitsänderung wird verworfen, die Drall-Änderung behalten.

- [ ] **Step 1: Failing tests:**
  - `voller Treffer ohne Drall: Spielball steht`: `a.v = (2,0)`, `w = 0` (Stoppball), `b` ruht genau davor → `|a.v.x| < 0.06` (5 % Restitutionsverlust), `b.v.x ∈ [1.9, 1.96]`.
  - `Impuls bleibt erhalten` (in der Ebene): Summe `m·v` vorher = nachher ± 1e-12 bei beliebigem Schnittwinkel.
  - `Energie steigt nie`: kinetische + Rotationsenergie nachher ≤ vorher (20 Zufallskonstellationen über `rng(1)`).
  - `Throw beim halben Ball`: Schnittwinkel 30°, Stoppball `2 m/s` → die Objektkugel weicht 1°–4° von der Stoßlinie ab, und zwar in Richtung der Bewegung des Spielballs. Winkel über `Math.atan2` nur im Test messen.
  - `Seitendrall erzeugt Throw beim vollen Treffer`: `a.w.z = ±40` → Objektkugel weicht nach entgegengesetzten Seiten ab, Betrag > 0,5°.
  - `trennende Kugeln: kein Stoß`: `vn < 0` → Rückgabe `0`, Geschwindigkeiten unverändert.
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4: Tests grün.**
- [ ] **Step 5: Commit** `feat(sim): ball-ball collision with friction throw`

### Task 4: Bande und Taschenbacken

**Files:**
- Create: `shared/sim/cushion.ts`
- Test: `tests/sim/cushion.test.ts`

**Interfaces:**
- Produces: `cushionContact(b: Ball, seg: Segment, R: number): { n: Vec2; depth: number } | null` – nächster Punkt auf dem Segment (auch Endpunkte; dort Normale = Richtung vom Endpunkt zum Kugelmittelpunkt), Kontakt wenn Abstand < R.
- Produces: `bounceCushion(b: Ball, n: Vec2, depth: number, R: number, m: number, ph: Physics): number` – Impuls und Überlappungskorrektur, Rückgabe = Aufprall-Normalgeschwindigkeit (0 = kein Stoß).

Algorithmus (vereinfachtes Han-Modell, ohne Trigonometrie): `sinθ = noseH/R − 1`, `cosθ = √(1 − sin²θ)`. Kontaktvektor `r = R·(−n.x·cosθ, −n.y·cosθ, sinθ)`. Annäherung `vn = −dot(v, n)`; ist `vn ≤ 0`, nur die Überlappung auflösen. `Jn = (1+eCushion)·m·vn` entlang `n` (horizontal). Schlupf `s = v + w × r` (3D), Anteil entlang der Kontaktnormalen `−r/R` entfernen. `Jt = min(muCushion·Jn, |s|·2m/7)` entgegen `ŝ`. Auf `v` wirkt nur der horizontale Teil von `Jn·n + Jt`, auf `w` wirkt `(r × J)/I` mit dem vollen 3D-`J`.

- [ ] **Step 1: Failing tests** (Pool-Tisch, untere lange Bande):
  - `senkrechter Aufprall`: rollende Kugel, `1 m/s` → Rückprall-Normalgeschwindigkeit ∈ [0.7, 0.9] m/s.
  - `Kugel ohne Drall unter 45°`: Austrittswinkel zur Normalen ∈ [45°, 65°] (die Bande „verflacht“ den Lauf).
  - `Effet ändert den Winkel`: gleicher Einfall, `w.z = +40` gegen `−40` → Austrittswinkel unterscheiden sich um mehr als 5°, Vorzeichen: Effet, das in Laufrichtung dreht, verbreitert den Winkel.
  - `Ecktreffer ohne NaN`: Kugel genau auf einen Backen-Endpunkt gezielt → alle Werte endlich, `dot(v, n) > 0` danach.
  - `Energie steigt nie` (20 Zufallseinfälle).
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4: Tests grün.**
- [ ] **Step 5: Commit** `feat(sim): cushion and jaw contact`

### Task 5: Welt, Simulation, Taschen, Ereignisse, Hash

**Files:**
- Create: `shared/sim/world.ts`, `shared/sim/simulate.ts`, `shared/sim/hash.ts`, `shared/sim/racks.ts`, `shared/sim/index.ts` (Re-Exports)
- Test: `tests/sim/simulate.test.ts`, `tests/sim/purity.test.ts`

**Interfaces:**
- Consumes: alle vorherigen.
- Produces:
  - `type World = { table: Table; balls: Ball[] }` (Kugel `id 0` = Spielball)
  - `type SimEvent = { t: number; type: 'ball' | 'cushion' | 'pocket'; a: number; b?: number; speed: number }` (`b` nur bei `ball`; `speed` = Aufprall-Normalgeschwindigkeit, bei `pocket` die Geschwindigkeit beim Fall)
  - `DT = 1/1000`, `MAX_TIME = 60`
  - `step(w: World, dt: number, t: number, events: SimEvent[]): void`
  - `simulate(w: World, onFrame?: (t: number, w: World) => void, frameEvery = 16): { events: SimEvent[]; time: number }` – läuft, bis alle nicht gelochten Kugeln ruhen, oder bis `MAX_TIME`. `onFrame` wird alle `frameEvery` Schritte aufgerufen (≈ 60 Hz).
  - `strike(w: World, dir: Vec2, speed: number): void` – vorläufiger Stoß für Schritt 1: setzt `v` des Spielballs, ohne Drall (Schritt 2 ersetzt ihn durch den Queue-Stoß).
  - `hashWorld(w: World): string` – FNV-1a über die `Float64`-Bytes von `p, v, w` und das `potted`-Flag aller Kugeln in id-Reihenfolge, als 8-stelliger Hexwert.
  - `rackPool(t: Table, jitter: () => number): Ball[]` (15 Kugeln im Dreieck auf dem Fußpunkt, Abstand `2R + jitter()·1e-5`, Spielball auf dem Kopfpunkt); `rackSnooker(t: Table): Ball[]` (15 Rote, 6 Farben auf ihren Punkten, Spielball im D).

Ablauf in `step`: Teilschritte `n = max(1, ceil(maxSpeed·dt/(R/4)))`. Für jeden Teilschritt: `clothStep` für alle beweglichen Kugeln, dann Kontaktauflösung in fester Reihenfolge (Kugelpaare i<j, dann Kugel × Segment in Index-Reihenfolge), bis zu 4 Durchgänge, solange noch Stöße mit `speed > 0` auftreten. Ein Ereignis wird nur bei Rückgabe `> 0` notiert. Danach Taschen: Liegt ein Kugelmittelpunkt innerhalb von `pocket.r` um `c`, gilt die Kugel als `potted`, `v` und `w` werden 0, und sie wird aus allen weiteren Kontakten genommen. Ruhende Kugeln werden für `clothStep` übersprungen, nehmen aber an Kontakten teil.

- [ ] **Step 1: Failing tests** – `tests/sim/simulate.test.ts`:
  - `rack bleibt ruhig`: Pool- und Snooker-Aufstellung ohne Stoß, 2 s simulieren → `hashWorld` unverändert, keine Ereignisse.
  - `gerader Stoß locht in die Ecke`: Kugel 1 auf der Diagonalen zur Ecke, Spielball dahinter, `strike` mit `1.5 m/s` → Ereignisse in dieser Reihenfolge: `ball(0,1)`, `pocket(1)`, und Kugel 1 `potted`.
  - `30°-Regel`: Spielball rollend (Drall wie beim Rollen setzen) auf halben Treffer → sobald der Spielball nach dem Stoß wieder rollt, weicht seine Richtung um 27°–34° von der ursprünglichen ab.
  - `kein Tunneln bei 12 m/s`: 50 Stöße mit `12 m/s` in Zufallsrichtungen (`rng(7)`) auf dem leeren Tisch → nach jedem Schritt liegt jeder Mittelpunkt innerhalb der Spielfläche oder die Kugel ist gelocht.
  - `break: Energie steigt nie, keine Überlappung`: Pool-Break mit `9 m/s` → Gesamtenergie ist über die Schritte monoton nicht steigend (Toleranz 1e-9 J), keine Überlappung > 1e-4 m nach einem Schritt.
  - `200 Zufallsstöße enden alle`: Pool-Rack mit `rng(42)`, je Stoß Richtung + Tempo 0,5–10 m/s auf den Zustand des vorigen Stoßes, Spielball nach Lochen zurück auf den Kopfpunkt → jedes `simulate` endet mit `time < MAX_TIME`, alle Werte endlich.
  - `deterministisch`: zweimal derselbe Ablauf mit gleichem Seed → identischer `hashWorld` und identische Ereignislisten.
  - `Bilder für die Animation`: `onFrame` wird ≈ `time/(16·DT)` Mal gerufen (± 1).
- [ ] **Step 2: Failing test** – `tests/sim/purity.test.ts`: Liest alle `.ts` unter `shared/` und schlägt an bei `Math.random`, `Date`, `document`, `window`, `three`; zusätzlich unter `shared/sim/` bei `Math.(sin|cos|tan|asin|acos|atan|atan2|exp|pow|log|hypot|cbrt)` und `**`. Kommentare werden vor der Prüfung entfernt.
- [ ] **Step 3: FAIL bestätigen** (`npx vitest run tests/sim/simulate.test.ts tests/sim/purity.test.ts`).
- [ ] **Step 4: Implementieren** (`world.ts`, `racks.ts`, `simulate.ts`, `hash.ts`, `index.ts`).
- [ ] **Step 5: Alle Tests + Typecheck grün.**
- [ ] **Step 6: Mutationsprobe** (je einmal, danach zurücksetzen und per `git diff --stat` leer prüfen): Unterteilung auf `n = 1` → `kein Tunneln` muss rot werden; `Jt` auf 0 → `Throw beim halben Ball` rot; Rollen-Einrasten entfernt → `5/7` rot; `Math.sin` in `cushion.ts` eingefügt → `purity` rot. Ergebnis im Commit nennen.
- [ ] **Step 7: Commit** `feat(sim): world simulation, pockets, events and state hash`

### Task 6: Determinismus Node ↔ Chromium

**Files:**
- Create: `vite.sim.config.ts` (Lib-Build von `shared/sim/index.ts` nach `dist-sim/sim.js`, ES-Modul, unminifiziert)
- Create: `e2e/determinism.mjs`, `shared/sim/bench.ts` (exportiert `runScenario(seed: number, shots: number): { hash: string; events: number }` – dasselbe Zufallsstoß-Szenario wie in Task 5)
- Modify: `package.json` (Scripts `build:sim`, `e2e:determinism`)
- Modify: `CLAUDE.md` (Befehl und Regel ergänzen)

**Interfaces:**
- Consumes: `simulate`, `rackPool`, `strike`, `hashWorld`, `rng`.

- [ ] **Step 1: `runScenario` in `bench.ts`** – 1000 Stöße mit `rng(seed)` auf dem Pool-Tisch und 100 auf dem Snooker-Tisch; liefert den kombinierten Hash.
- [ ] **Step 2: `e2e/determinism.mjs` schreiben:** `npm run build:sim` muss vorher gelaufen sein. Node importiert `dist-sim/sim.js` und rechnet `runScenario(1, 1000)`. Chromium wird über `browserPath()` (aus `world-of-tennis/e2e/run.mjs` übernehmen) gestartet. Eine `about:blank`-Seite bekommt das Bundle als `<script type="module">`, das das Ergebnis auf `window.__result` legt. Beide Hashes müssen gleich sein; sonst `exit 1` mit beiden Werten. Gegenprobe `--counter`: Im Browser wird vor dem Lauf `Math.sqrt` minimal verfälscht (`x => Math.fround(orig(x))`). Dann **muss** der Check scheitern, sonst `exit 1` („Check sieht nichts“).
- [ ] **Step 3: Ausführen** – `npm run build:sim && node e2e/determinism.mjs` → `OK <hash>`; `node e2e/determinism.mjs --counter` → meldet erwartungsgemäß die Abweichung, Exit 0.
- [ ] **Step 4: Commit + Push** – `git add -A && git commit -m "test(sim): node/chromium determinism check" && git push`

## Abschluss von Schritt 1

- `npm test`, `npm run typecheck`, `npm run build:sim && node e2e/determinism.mjs` grün.
- In `CLAUDE.md` des Repos stehen die Achsen, `DT`, die Regeln für `shared/` und die gemessenen Kennwerte (Throw-Winkel, 30°-Abweichung, Bandenwinkel), damit Schritt 2 sie nicht unbemerkt verschiebt.
- Nächster Schritt: Plan für Schritt 2 (Queue-Stoß: Effet, Squirt, Miscue, Kurvenlauf), der `strike` ersetzt.
