# Schritt 2: Queue-Stoß, Effet, Sprung – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Der Spielball wird mit einem echten Queue-Stoß gespielt (Treffpunkt, Erhöhung, Kraft). Daraus entstehen Nachläufer, Rückläufer, Stopp, seitliches Effet mit Squirt, Kurvenlauf/Massé, Fehlstöße und Sprungbälle. Kugeln können vom Tisch springen, und Gegeneffet verkürzt den Bandenwinkel wie auf einem echten Tisch.

**Architecture:** Der Kern aus Schritt 1 bekommt eine Höhenkoordinate je Kugel (Flugphase mit Schwerkraft, Landung, Abprall), einen allgemeinen Queue-Stoß als Impuls an einem Punkt der Kugeloberfläche (`r × J` ergibt den Drall, Kurvenlauf und Massé entstehen von selbst über die Tuchreibung) und ein Bandenmodell, das den Stoß in kleinen Impulsschritten mit Reibung an Bande **und** Tuch integriert (nach Mathavan 2010). Determinismus und Reinheitsregeln bleiben.

**Tech Stack:** TypeScript (strict), Vitest, Vite (Lib-Build für den Determinismus-Check), playwright-core.

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md` (Abschnitt Physik: Queue-Stoß, Taschen, „Sprung vom Tisch“, Determinismus). Vorgeschichte: `docs/superpowers/plans/2026-11-19-schritt-1-offene-punkte.md` und die Messwerte in `CLAUDE.md`.

## Global Constraints

- Es gelten alle Regeln aus `CLAUDE.md`: In `shared/` gibt es kein DOM, kein `Math.random` und kein `Date`. In `shared/sim` sind nur `+ - * /` und `Math.sqrt/abs/min/max/ceil/floor/sign` erlaubt, `tests/sim/purity.test.ts` erzwingt das. SI-Einheiten, Achsen x lang / y kurz / z hoch, `DT = 1/1000`.
- Keine Testtoleranz aus Schritt 1 wird aufgeweicht. Muss ein Wert neu abgestimmt werden, kommt das mit Messwert in den Bericht. Die Tabelle „Measured values“ in `CLAUDE.md` wird am Ende jeder Aufgabe nachgezogen, deren Änderung die Werte verschiebt.
- Trigonometrie liegt nur im Aufrufer (Client, Tests). Der Kern bekommt Winkel als **Sinus** (`elev` = sin der Queue-Erhöhung) und Richtungen als Vektor.
- Konstanten des Queues (in `shared/sim/cue.ts`, `CUE`): Masse der Queue-Spitze `0.54` kg, Restitution der Spitze `0.75`, Squirt-Faktor `0.07` (tan der Ablenkung ≈ `0.07 · a` bei Treffpunkt a in R-Bruchteilen), Fehlstoßgrenze `√(a² + b²) > 0.55`, Fehlstoß übrig gebliebene Geschwindigkeit `0.3`, Restitution Tuch/Schiefer beim Landen `0.5`, Kugel kommt zur Ruhe am Boden bei `vz < 0.05` m/s.
- Höhen (in `Table`): Bandenoberkante über dem Tuch `railH = noseH + 0.012`. Eine Kugel kann eine Bande überspringen, wenn ihre Unterkante `z > railH` liegt (`z` = Höhe der Kugelunterkante über dem Tuch, 0 = liegt auf).
- Eine Standard-Erhöhung für normale Stöße ist `elev = 0.087` (≈ 5°). Dadurch entsteht Kurvenlauf bei seitlichem Effet ohne eigenen Kopplungsterm.

## Review Focus

1. **Extreme Queue-Werte** (`a = b = 0.6`, `elev = 0.95`, maximale Kraft 8 m/s, Kraft 0): Es entstehen keine NaN-Werte, die Simulation endet, und Kraft 0 bewegt nichts und erzeugt keine Ereignisse. → Task 3, `extreme Stöße bleiben stabil`.
2. **Eine fliegende Kugel landet auf oder an einer liegenden Kugel**: Es gibt keine Explosion, die Überlappung bleibt ≤ 2e-4 m nach dem Schritt, und die Energie (inkl. Lageenergie) steigt nie. → Task 2, `Landung auf einer Kugel`.
3. **Sprung über einer Tasche**: Eine Kugel, die im Fangkreis landet, ist gelocht. Eine Kugel, die hoch darüber fliegt, wird nicht vorzeitig gelocht. → Task 2, `Tasche im Flug`.
4. **Sprung über die Bande nahe einer Taschenbacke**: Das Ergebnis ist entweder `pocket` oder `offTable`, nie beides und nie keins, und es ist deterministisch. → Task 2, `über die Bande neben der Tasche`.
5. **Gegeneffet bei langsamen und schnellen Stößen**: Die Rangfolge Gegeneffet < kein Effet < laufendes Effet gilt bei 0,5 und bei 3 m/s Einlaufgeschwindigkeit. → Task 4, `Effet-Rangfolge über Tempi`.

---

### Task 1: Testlücken aus Schritt 1 schließen

**Files:**
- Modify: `shared/sim/simulate.ts` (Längenprüfung der Scratch-Größe in `step`)
- Modify: `tests/sim/simulate.test.ts`, `tests/sim/cushion.test.ts`, `tests/sim/cloth.test.ts`

**Interfaces:**
- Produces: `step(w, dt, t, events, scratch?)` wirft `Error('scratch does not match world')`, wenn `scratch` für eine andere Kugel- oder Segmentzahl angelegt wurde.

- [ ] **Step 1: Failing tests schreiben:**
  - `simulate.test.ts › erneuter Treffer derselben Bande zählt`: Eine Kugel läuft senkrecht gegen die untere lange Bande, prallt ab, wird nach der Rückkehr (Bande gegenüber) erneut gegen **dieselbe** Bande gelenkt. Erwartet sind mindestens 2 `cushion`-Ereignisse mit demselben Segmentindex. Dafür bekommt `SimEvent` bei `cushion` ein optionales Feld `seg` (Segmentindex), siehe Step 3.
  - `simulate.test.ts › erneuter Treffer desselben Kugelpaars zählt`: Zwei Kugeln stoßen, trennen sich um mehr als 1 mm und treffen sich nach einer Bande wieder → zwei `ball`-Ereignisse mit demselben Paar.
  - `simulate.test.ts › fremde Scratch wird abgewiesen`: `step` mit der Scratch eines Snooker-Weltobjekts auf einer Pool-Welt → wirft.
  - `cushion.test.ts › schräger Treffer auf Backen-Endpunkt mit Drall`: 50 Fälle (`rng(11)`), Einfall schräg auf einen Endpunkt, zufälliger 3D-Drall bis ±v/R → alle Werte endlich, Energie nicht gestiegen.
  - `cushion.test.ts › Energie 200 Fälle inkl. Backen`: wie der bestehende Energietest, 200 Fälle über alle Segmente (Banden und Backen).
  - `cushion.test.ts › Haftfall: Schlupf danach ≈ 0`: Ein Fall, in dem die Haftgrenze `|s|·2m/7` kleiner als `muCushion·Jn` ist (kleiner Schlupf, schneller Aufprall) → Schlupf am Kontaktpunkt danach < 1e-9.
  - `cloth.test.ts › schräger Start und negativer Seitendrall`: `v = (1, 1)/√2·2`, Drall 0 → Übergang ins Rollen bei 5/7 v0 in **beiden** Komponenten. Und `w.z = −30` klingt ebenso ab wie `+30`.
- [ ] **Step 2: FAIL bestätigen** (mindestens die Scratch-Prüfung und das fehlende `seg`-Feld scheitern).
- [ ] **Step 3: Implementieren:** `seg?: number` an `SimEvent` (nur bei `cushion`, JSDoc ergänzen), Größenprüfung in `step`.
- [ ] **Step 4: Alle Tests, `npm run typecheck`, `npm run e2e:determinism` grün.** Der Hash bleibt `7022373e7b3a7cbc`, die Physik ist unverändert.
- [ ] **Step 5: Commit** `test(sim): close step-1 test gaps, scratch size check`

### Task 2: Flugphase, Landung und Sprung vom Tisch

**Files:**
- Modify: `shared/sim/types.ts` (Ball: `z`, `vz`; Table: `railH`), `shared/sim/table.ts`, `shared/sim/racks.ts`, `shared/sim/world.ts` (`respotCue` setzt z/vz auf 0)
- Create: `shared/sim/flight.ts`
- Modify: `shared/sim/simulate.ts`, `shared/sim/ball-ball.ts`, `shared/sim/hash.ts`
- Test: `tests/sim/flight.test.ts`

**Interfaces:**
- Produces:
  - `Ball` bekommt `z: number` (Höhe der Unterkante über dem Tuch, ≥ 0) und `vz: number`. Alle Konstruktoren (Racks, Tests-Helfer) setzen beide auf 0.
  - `Table.railH: number` = `noseH + 0.012`.
  - `flightStep(b: Ball, ph: Physics, dt: number): { landed: number }`: Kugeln mit `z > 0` oder `vz > 0` fliegen ballistisch (`vz -= g·dt`, `z += vz·dt`, `v` und `w` bleiben unverändert). Beim Landen (`z ≤ 0` mit `vz < 0`) gilt `z = 0` und `vz = −CUE.tableE · vz`; liegt das neue `vz` unter `0.05`, wird es 0. `landed` ist die Aufprallgeschwindigkeit (0 = keine Landung).
  - `SimEvent.type` wird um `'land'` (Aufprall auf dem Tuch, `speed` = |vz| beim Aufprall, nur bei > 0.05 m/s) und `'offTable'` (`speed` = horizontale Geschwindigkeit) erweitert.
  - `hashWorld` nimmt `z` und `vz` je Kugel nach `w.z` auf (JSDoc anpassen).
- Regeln in `step`:
  - `clothStep` läuft nur für Kugeln mit `z === 0 && vz === 0`, fliegende rufen `flightStep`.
  - Der Substep-Zähler bezieht `|vz|` in die Maximalgeschwindigkeit ein.
  - Kugel–Kugel: Kontakt, wenn der 3D-Abstand der Mittelpunkte (Mittelpunkthöhe = R + z) < 2R ist. `collideBalls` rechnet mit der 3D-Normalen. Den vertikalen Anteil der Geschwindigkeitsänderung bekommt eine fliegende Kugel als `vz`, bei einer liegenden Kugel nimmt das Tuch einen nach unten gerichteten Anteil auf, ein nach oben gerichteter wird ihr `vz`. **Liegen beide Kugeln auf (`z = 0`), ist das Ergebnis bitgleich zu Schritt 1.**
  - Banden und Backen wirken nur, wenn `z ≤ railH`. Eine Kugel mit `z > railH`, deren Mittelpunkt die Bandenlinie (Spielfeldrand `|x| > L/2` bzw. `|y| > W/2`) um mehr als `R` überschreitet und nicht im Fangkreis einer Tasche liegt, gilt als vom Tisch: Ereignis `offTable`, `potted = true`, alle Geschwindigkeiten 0.
  - Taschen fangen nur Kugeln mit `z < R`. Eine hoch fliegende Kugel über der Tasche fliegt weiter.
- Energie für Tests: `½m|v|² + ½I|w|² + ½m·vz² + m·g·z`.

- [ ] **Step 1: Failing tests** (`tests/sim/flight.test.ts`):
  - `fallende Kugel springt und kommt zur Ruhe`: `z = 0.05`, `vz = 0` → Ereignisse `land` in abnehmender Geschwindigkeit, erste Landung mit |vz| = √(2g·0.05) ± 1 %, danach `z = 0`, `vz = 0`, Simulation endet.
  - `Flug ohne Tuchreibung`: `z = 0.1`, `v = (1, 0)`, Drall 0 → bis zur ersten Landung bleibt `v.x` exakt 1.
  - `Landung auf einer Kugel`: Kugel über einer ruhenden Kugel mit Versatz R/2 fallen lassen → keine NaN-Werte, Überlappung nach jedem Schritt ≤ 2e-4, Energie steigt nie (Toleranz 1e-9 J).
  - `über die Bande vom Tisch`: Kugel an der langen Bande mit `z = railH + 0.01`, `vz = 0.5`, `v = 2` Richtung Bande → genau ein `offTable`-Ereignis, kein `cushion`, `potted = true`.
  - `flacher Hüpfer prallt an der Bande ab`: wie oben, aber `z = 0.002`, `vz = 0.1` → `cushion`-Ereignis, kein `offTable`.
  - `Tasche im Flug`: Kugel 5 cm über der Ecktaschenmitte mit `v = 0` → wird gelocht, nachdem `z < R`. Eine Kugel mit `z = 0.3` und `v = 1` über der Tasche hinweg → kein `pocket` während `z ≥ R`.
  - `über die Bande neben der Tasche`: 20 Sprünge (`rng(5)`) nahe einer Ecktasche über die Banden-/Backenlinie → jede Kugel endet mit genau einem von `pocket`/`offTable` oder bleibt auf dem Tisch, nie mit beidem. Zweimal ausgeführt ergibt das identische Ereignislisten.
  - `Bodenphysik unverändert`: Pool-Break wie in `simulate.test.ts` (9 m/s, alle `z = 0`) → keine `land`-/`offTable`-Ereignisse und dieselbe Ereignisliste wie in Schritt 1 (Zahl und Reihenfolge der `ball`/`cushion`/`pocket`-Ereignisse aus einem in den Test eingebetteten Referenzlauf über `step` mit nur liegenden Kugeln, gegen den Stand von `main` vor dieser Aufgabe einmal erzeugt und als Konstante eingefügt).
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren** (Felder, `flightStep`, Anpassungen in `step`, `collideBalls`, `hashWorld`, `respotCue`, Racks).
- [ ] **Step 4: Alle Tests + Typecheck grün.** `npm run e2e:determinism`: Der Hash ändert sich wegen der neuen Hash-Bytes. Die Ereigniszahl bleibt **5237**, neuen Hash im Bericht nennen und in `CLAUDE.md` eintragen.
- [ ] **Step 5: Commit** `feat(sim): airborne balls, landing, off-table`

### Task 3: Queue-Stoß

**Files:**
- Create: `shared/sim/cue.ts`
- Modify: `shared/sim/index.ts` (Export), `shared/sim/simulate.ts` (`miscue`-Ereignis über das Ergebnis, s. u.)
- Test: `tests/sim/cue.test.ts`

**Interfaces:**
- Produces:
  - `type Shot = { dir: Vec2; power: number; a: number; b: number; elev: number }`.
    - `dir`: horizontale Zielrichtung (wird normiert).
    - `power`: Geschwindigkeit der Queue-Spitze in m/s, auf 0–8 geklemmt.
    - `a`: seitlicher Treffpunkt in R-Bruchteilen, + = rechts von der Zielrichtung.
    - `b`: vertikaler Treffpunkt, + = oben.
    - `elev`: Sinus der Queue-Erhöhung, auf 0–0.95 geklemmt.
  - `const CUE = { mass: 0.54, eTip: 0.75, squirt: 0.07, miscue: 0.55, miscueKeep: 0.3, tableE: 0.5, restVz: 0.05 }`.
  - `strikeCue(w: World, shot: Shot): { miscue: boolean; speed: number }`. Setzt `v`, `w`, `vz` des Spielballs (id 0), wirft bei fehlendem Spielball.
- Algorithmus (ohne Trigonometrie):
  ```
  cosE = sqrt(1 − elev²);  d = norm(dir);  rgt = (d.y, −d.x, 0)
  c   = (d.x·cosE, d.y·cosE, −elev)          // Stoßrichtung der Queue (3D, nach unten geneigt)
  up' = rgt × c                              // "oben" senkrecht zur Queue
  miscue = a² + b² > CUE.miscue²
  Treffpunkt r = R·(a·rgt + b·up' − sqrt(1 − a² − b²)·c)   (a, b vorher auf Betrag ≤ 0.6 klemmen)
  1/mEff = 1/m + |r × c|²/I
  P = (1 + eTip)·power / (1/CUE.mass + 1/mEff)  ;  J = P·c
  v_xy += J_xy / m ; Drall += (r × J)/I
  vertikal: J_z/m < 0 drückt in den Schiefer → vz = −tableE·J_z/m (Sprung), wenn > restVz
  Squirt: v_xy um den kleinen Winkel drehen: v_xy ← |v_xy|·norm(dHat − squirt·a·rgt_xy)   (rechts treffen → Kugel weicht nach links)
  Fehlstoß: v, vz ×miscueKeep, Drall = 0, miscue = true
  power = 0 → nichts ändern, speed 0
  ```
  `speed` = horizontale Ballgeschwindigkeit danach.

- [ ] **Step 1: Failing tests** (`tests/sim/cue.test.ts`, Pool-Tisch, `elev = 0` wenn nicht anders genannt):
  - `mittiger Stoß`: `a = b = 0`, `power = 2` → Drall exakt 0, `speed = (1+0.75)·2/(1/0.54+1/0.17) ± 1e-9`, Richtung = `dir`.
  - `Stoppball`: Objektkugel 0,5 m vor dem Spielball, `power = 2.5`. Der Test sucht per Bisektion ein `b ∈ [−0.6, 0]`, bei dem der Spielball ohne Rolldrall ankommt. Mit diesem `b` ruht der Spielball danach ≤ 3 cm von der Trefferstelle entfernt, und das gefundene `b` liegt zwischen −0.5 und −0.05.
  - `Nachläufer`: dieselbe Stellung, `b = +0.5` → Spielball läuft nach dem vollen Treffer > 0,3 m weiter in Stoßrichtung.
  - `Rückläufer`: `b = −0.5`, `power = 3` → Spielball kommt > 0,3 m entgegen der Stoßrichtung zurück.
  - `Squirt`: `a = 0.5`, `power = 2` → Ablenkung der Startrichtung 1°–3° nach **links**; `a = −0.5` spiegelbildlich; Seitendrall `w.z < 0` bei `a > 0`.
  - `Kurvenlauf (Massé)`: `a = 0.4`, `elev = 0.7`, `power = 3` → der Spielball läuft zuerst leicht links (Squirt) und biegt dann nach **rechts** über die Ziellinie: Seitenversatz nach 1,5 m Lauf > 5 cm rechts.
  - `Sprungball`: `elev = 0.6`, `b = 0`, `power = 6` → mindestens ein `land`-Ereignis, maximale Höhe `z` > 1 cm (über `onFrame` gemessen).
  - `Fehlstoß`: `a = 0.5, b = 0.4` → `miscue = true`, `speed ≤ 0.3 ×` dem Wert bei `a = b = 0`, Drall 0.
  - `Energie`: Ballenergie nach dem Stoß ≤ `½·0.54·power²` für 200 Zufallsstöße (`rng(9)`, a, b ∈ [−0.6, 0.6], elev ∈ [0, 0.95], power ∈ [0, 8]).
  - `extreme Stöße bleiben stabil` (Review Focus 1): die vier Extremfälle simulieren → endliche Werte, `simulate` endet ohne `timedOut`, `power = 0` erzeugt keine Ereignisse.
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: `cue.ts` implementieren, exportieren.** `strike` aus Schritt 1 bleibt als einfacher Test- und Bench-Helfer bestehen, mit JSDoc „Testhilfe“.
- [ ] **Step 4: Tests + Typecheck grün.** Lässt sich ein Sollbereich nur durch Ändern von `CUE`-Werten erreichen, ändere sie und nenne Vorher/Nachher im Bericht. Toleranzen bleiben unangetastet.
- [ ] **Step 5: Commit** `feat(sim): cue stroke with spin, squirt, massé, jump and miscue`

### Task 4: Bande mit Impulsintegration (Gegeneffet)

**Files:**
- Modify: `shared/sim/cushion.ts` (Modell austauschen, Signatur bleibt), `shared/sim/table.ts` (Konstanten nur falls nötig)
- Test: `tests/sim/cushion.test.ts`

**Interfaces:**
- Consumes/Produces: `bounceCushion(b, n, depth, R, m, ph): number` mit unveränderter Signatur und Rückgabe.

Algorithmus (Mathavan 2010, vereinfacht): Der Stoß wird über den Normalimpuls an der Bande in `N = 40` gleich großen Inkrementen integriert.

```
Kompression: Inkremente dP, solange die Annäherungsgeschwindigkeit an der Bande > 0; Arbeit Wc mitschreiben
Restitution: weiter bis die Arbeit e²·Wc erreicht ist
pro Inkrement:
  Schlupf an der Bandennase s_c (wie bisher, 3D) und am Tuch s_t (Kontakt (0,0,−R))
  Bande: Reibung muCushion·dP gegen ŝ_c
  Tuch:  Normalkraft am Tuch = Vertikalanteil des Bandenimpulses (dP·sinθ/cosθ, mit Reibung), Reibung muSlide·dN_t gegen ŝ_t
  v, w aktualisieren (r × J)/I für beide Kontakte
```
`e = eCushion`, θ wie bisher. Kein Inkrement darf einen Schlupf umkehren: Ist die Reibung im Inkrement größer als nötig, um den Schlupf auf 0 zu bringen, wird sie auf diesen Betrag begrenzt.

- [ ] **Step 1: Failing tests:**
  - `Gegeneffet verkürzt den Winkel`: 45°, 1 m/s, `w.z` für Gegeneffet −40 → Austrittswinkel kleiner als ohne Effet, um mindestens 2°.
  - `Effet-Rangfolge über Tempi` (Review Focus 5): bei 0,5 und 3 m/s gilt Gegeneffet < ohne < laufend, mit je ≥ 1° Abstand.
  - Bestehende Bandentests bleiben **unverändert** grün:
    - senkrechter Aufprall [0.7, 0.9]
    - ohne Drall unter 45° → [45°, 65°]
    - ±40 → mehr als 5° Unterschied
    - Ecktreffer ohne NaN
    - Energie 200 Fälle
    - Haftfall
- [ ] **Step 2: FAIL bestätigen** (der Gegeneffet-Test scheitert mit dem alten Modell: −40 ≈ ohne Effet).
- [ ] **Step 3: Implementieren.** Falls die Bereiche nur mit anderen Konstanten erreichbar sind, nur `eCushion`/`muCushion` ändern und im Bericht begründen.
- [ ] **Step 4: Alle Tests (inkl. `simulate`, `flight`, `cue`), Typecheck und `e2e:determinism` grün.** Die Bandenmesswerte in `CLAUDE.md` neu eintragen und dabei die Notiz „reverse english ≈ stun“ ersetzen.
- [ ] **Step 5: Commit** `feat(sim): integrated cushion impulse with cloth friction (reverse english)`

### Task 5: Szenario und Determinismus auf den Queue-Stoß umstellen

**Files:**
- Modify: `shared/sim/bench.ts`, `CLAUDE.md`
- Test: bestehender `e2e/determinism.mjs`; `tests/sim/simulate.test.ts` (200-Stoß-Test nutzt `runScenario`-Logik, falls sie dort dupliziert ist)

**Interfaces:**
- Consumes: `strikeCue`, `Shot`, `respotCue`.
- Produces: `runScenario(seed, shots)` mit unveränderter Signatur, aber Stößen aus `strikeCue`:
  - `a, b ∈ [−0.6, 0.6]`
  - `elev`: in 90 % der Fälle 0–0.3, in 10 % 0.5–0.9 (Sprünge)
  - `power ∈ [0.3, 8]`
  - Kugeln mit `offTable` oder in einer Tasche (nur der Spielball) werden wie bisher über `respotCue` zurückgeholt. Objektkugeln bleiben weg.

- [ ] **Step 1:** `runScenario` umstellen. Im Unit-Test `deterministisch` prüfen: zwei Läufe sind gleich, `timedOut` ist nie gesetzt, alle Werte bleiben endlich, und es kommen mindestens ein `offTable`- und ein `land`-Ereignis vor (die Ereignisse zählen mit, Rückgabe um `kinds: Record<string, number>` erweitern).
- [ ] **Step 2:** `npm run e2e:determinism` → `OK <neuer Hash>`; `--counter` → erkannt.
- [ ] **Step 3:** `CLAUDE.md`: neuen Hash, Ereigniszahl, Verteilung der Ereignisarten und die Messwerte aus Task 3 eintragen: Squirt-Winkel, Stopp-, Nachläufer- und Rückläuferstrecken, Massé-Versatz, Sprunghöhe.
- [ ] **Step 4: Commit + Push** `test(sim): determinism scenario uses the cue stroke`

## Abschluss von Schritt 2

- `npm test`, `npm run typecheck`, `npm run e2e:determinism` grün; `--counter` erkennt die Abweichung.
- Der Controller führt `runScenario(1, 1000)` aus `dist-sim/sim.js` zusätzlich auf dem VPS (x86_64) aus und vergleicht den Hash, wie in Schritt 1.
- Nächster Schritt: Regeln für 8-Ball und Snooker als reine Funktionen über die Ereignisliste (Schritt 3). Hinweise aus `2026-11-19-schritt-1-offene-punkte.md` zu eingefrorenen Kugelpaaren gelten dort.
