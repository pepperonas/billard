# Schritt 5: Bedienung, Zielhilfe, Oberfläche, Ton – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aus der Szene wird ein spielbares Spiel. Man zielt und stößt mit einer echten Queue und dosiert die Kraft über die Rückziehgeste. Effet und Erhöhung stellt man ein, Hilfslinien mit Geisterkugel unterstützen beim Zielen. Zwei Personen können an einem Gerät 8-Ball oder Snooker mit vollen Regeln spielen, dazu gibt es einen Trainingsmodus. Kameras, Zeitlupe und Wiederholung laufen im Spielablauf mit, der Ton reagiert auf die Ereignisse.

**Architecture:**
- **Aufräumen vorweg:** `main.ts` wird aufgeteilt, die Simulation läuft in einem Web Worker. Ein `ShotController` besitzt das Spiel und den Ablauf eines Stoßes.
- **Eingabe:** Maus, Touch, Tastatur und Gamepad liefern eine gemeinsame `AimState` (Richtung, Kraft, Treffpunkt, Erhöhung). Daraus entsteht ein `Shot` für `play`.
- **Oberfläche:** HTML/CSS über der Leinwand (Menü, Anzeige, Dialoge). Texte nur über i18n (DE/EN), Regelcodes werden dort übersetzt.
- **Ton:** WebAudio, synthetisiert (Muster: Netzroller `client/src/audio.ts`), gesteuert über die Ereignisse der Wiedergabe.

**Tech Stack:** TypeScript, Three.js, Vite (Worker per `new Worker(new URL(..., import.meta.url), { type: 'module' })`), Vitest, playwright-core.

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md`, Abschnitte „Bedienung und UI“ und „Grafik/Kameras“. Entscheidungen des Nutzers vom 2026-11-20:
- Kraft per **Rückziehgeste** (die Queue folgt sichtbar, loslassen stößt, nur die Auszugslänge zählt)
- Zielhilfe standardmäßig **Geisterkugel + Abprall** (Stufen umschaltbar: aus / nur Linie / Geisterkugel)
- Modi jetzt: **zu zweit an einem Gerät + Training**

Offene Punkte aus `docs/superpowers/plans/2026-11-19-schritt-4-offene-punkte.md`, Abschnitt „Hinweise für Schritt 5“.

## Global Constraints

- `shared/` bleibt unverändert, außer ausdrücklich genannten, additiven Exporten. Der Client importiert nur aus `shared/game` (dort werden benötigte Helfer re-exportiert).
- **Determinismus:** Der Worker rechnet mit demselben Code. `gameHash` nach einem Stoß ist im Worker und synchron identisch (Test). `npm run e2e:determinism` bleibt `OK baa02a3630e9fe4c`.
- **Kein Ruckeln beim Stoß:** Das Loslassen blockiert den Hauptthread nicht länger als 4 ms. Die Simulation läuft im Worker, die Wiedergabe beginnt mit dem ersten Paket.
- **Texte:** alles in `client/src/i18n.ts` (DE und EN vollständig, ein Test vergleicht die Schlüsselmengen). Regel- und Hinweiscodes (`FoulCode`, `NoteCode`, Optionen, Ablehnungsgründe) haben je einen Text.
- **Barrierefreiheit:**
  - Alle Bedienelemente sind Buttons oder Links mit Fokus und Tastaturbedienung.
  - Ein `aria-live`-Bereich sagt Fouls, Wechsel des Spielers und Spielende an.
  - `prefers-reduced-motion`: keine Kamerafahrten und keine Zeitlupe.
  - Kontrast der Oberfläche mindestens 4,5:1.
- **Touch-Ziele** ≥ 44 px. Bei 390×844 läuft nichts aus dem Bild.
- **Einstellungen** in `localStorage` (`billard-settings`): Qualität (auto/fest), Zielhilfe, Lautstärke, Ton an/aus, Sprache. Ungültige gespeicherte Werte fallen auf den Standard zurück.
- **Ton** ist synthetisiert (keine Dateien), startet erst nach der ersten Nutzergeste und lässt sich stummschalten. Ruling gegenüber der Spec („Samples CC0“): Synthese wie bei Netzroller. Die Ladegröße bleibt damit null, eine spätere Umstellung auf Samples ist möglich.
- Die Debug-Hooks bleiben hinter `?debug=1`.

## Review Focus

1. **Zielen über einen Ball oder bei Spielball an der Bande:** Die Queue darf nicht durch Bande oder Kugeln ragen. Die Erhöhung wird automatisch angehoben, damit die Queue darüber passt. → Task 3 `Queue-Kollision`.
2. **Stoß während der Wiedergabe oder doppelter Klick:** Es wird nie zweimal gestoßen, Eingaben während eines laufenden Stoßes werden ignoriert. → Task 1 `ShotController-Phasen`.
3. **Worker stürzt ab oder antwortet nicht:** Nach 5 s Rückfall auf die synchrone Simulation mit Hinweis, das Spiel bleibt konsistent. → Task 2 `Worker-Rückfall`.
4. **Ball in Hand am Handy:** Platzieren per Ziehen ist auch im Hochformat möglich. Ungültige Plätze werden rot angezeigt und nicht übernommen. → Task 5 `Platzieren`.
5. **Spielende und Neustart:** Nach `over` erscheint der Abschluss mit Sieger. „Nochmal“ startet sauber neu, ohne Reste der alten Partie (Kugeln, Wiedergabe, Ton). → Task 5 `Neustart`.

---

### Task 1: Aufteilen und ShotController

**Files:**
- Create: `client/src/app/stage.ts` (Aufbau, Bereitschaft und Freigabe der Stufen), `client/src/app/views.ts` (feste Screenshot-Ansichten), `client/src/app/debug.ts` (alle `?debug=1`-Hooks), `client/src/app/context.ts` (Kontextverlust), `client/src/render/picking.ts` (Strahl auf die Tuchebene, Spielball am Bildschirm), `client/src/game/controller.ts`
- Modify: `client/src/main.ts` (wird zur dünnen Verdrahtung, Ziel ≤ 200 Zeilen), `client/src/playback.ts`
- Test: `tests/client/controller.test.ts`, `tests/client/playback.test.ts`

**Interfaces:**
- Produces:
  - `type ShotPhase = 'aim' | 'place' | 'call' | 'nominate' | 'decide' | 'running' | 'over'`
  - `class ShotController { constructor(kind: GameKind, seed: number, runner: ShotRunner); phase: ShotPhase; game: Game; snapshot(t): Snapshot; strike(input: PlayInput): Promise<PlayResult>; decide(o): DecideResult; placeCue(p: Vec2): boolean; onChange(cb): () => void }`
    - Die Phase leitet sich aus dem Regelzustand ab: Ball in Hand → `place`; `needsCall` → `call`; `needsNomination` → `nominate`; offene Entscheidung → `decide`; `over`.
    - Während `running` lehnt `strike` ab (`{ ok: false, reason: 'busy' }`). Das ist ein Client-Grund, er kommt nicht aus `shared`.
  - `interface ShotRunner { run(game: Game, input: PlayInput): Promise<{ result: PlayResult; snaps: Snapshot[]; game: Game }> }`. Task 1 liefert `SyncRunner` (bisheriges `recordShot`), Task 2 den Worker.
  - `Playback` bekommt die Ereignisse: `new Playback(snaps, events)`, `events(t0, t1): SimEvent[]` (halboffen `(t0, t1]`). Zusätzlich gibt es eine Momentaufnahme genau zu jedem Ereigniszeitpunkt (`recordShot` erzeugt sie), damit Zeitlupe und Wiederholung an Kontakten keine Ecken schneiden.
  - Der Sandkasten wird auf den Controller umgestellt, sein Verhalten bleibt. Die automatische Wahl von Platz, Ansage und Entscheidung bleibt vorerst im Sandkasten.
- [ ] **Step 1: Failing tests:**
  - `ShotController-Phasen`: Phasen nach Regelzustand. `strike` während `running` → `busy`. Zwei schnelle `strike` erzeugen genau einen Stoß.
  - `Playback.events`: halboffenes Intervall, keine Duplikate über aufeinanderfolgende Fenster.
  - `recordShot` mit Ereignis-Momentaufnahmen: Zu jedem `ball`-/`cushion`-/`pocket`-Ereignis gibt es eine Momentaufnahme mit genau diesem `t`.
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3:** Implementieren und `main.ts` aufteilen (reiner Umbau, Verhalten gleich).
- [ ] **Step 4:** `npx vitest run`, `npm run typecheck`, `npm run build`, `npm run e2e` (23/23) und `--counter` (23/23) grün. `wc -l client/src/main.ts` ≤ 200.
- [ ] **Step 5: Commit** `refactor(client): split main.ts, shot controller, playback events`

### Task 2: Simulation im Web Worker

**Files:**
- Create: `client/src/sim/worker.ts`, `client/src/sim/protocol.ts`, `client/src/sim/runner.ts`
- Test: `tests/client/sim-runner.test.ts`

**Interfaces:**
- Produces:
  - `protocol.ts`: `type ToWorker = { id: number; game: GameDTO; input: PlayInput }`, `type FromWorker = { id: number; result: PlayResult; snaps: Snapshot[]; game: GameDTO } | { id: number; error: string }`. `GameDTO` ist ein strukturierter Klon von `Game` (Welt, Regeln, Seed, `shotNo`, `before`), ohne Funktionen.
  - `handle(msg: ToWorker): FromWorker`: rein, ohne `self`, damit es im Test ohne Worker läuft. `worker.ts` verdrahtet nur `onmessage`.
  - `WorkerRunner implements ShotRunner`:
    - schickt die Nachricht und wartet auf die Antwort
    - Zeitlimit 5 s, danach `SyncRunner` als Rückfall und ein Hinweis (`note.workerFallback`)
    - bei Fehlerantwort: Rückfall auf synchron
    - ohne Worker-Unterstützung: von Anfang an synchron
- [ ] **Step 1: Failing tests:**
  - `Worker und synchron gleich`: 20 Zufallsstöße aus einem Startspiel. Bei `handle` (über `structuredClone`) und bei `SyncRunner` sind `gameHash` und die Anzahl der Momentaufnahmen nach jedem Stoß gleich.
  - `Worker-Rückfall`: Ein Stub-Worker antwortet nie → nach 5 s (Fake-Timer) kommt das synchrone Ergebnis, der Hinweis wird gemeldet, und beim nächsten Stoß wird der Worker wieder versucht.
  - `Fehlerantwort`: Der Stub-Worker sendet `{error}` → synchrones Ergebnis.
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren**, `main.ts` nutzt `WorkerRunner`.
- [ ] **Step 4:** Tests, Typecheck, Build. In `e2e/run.mjs` kommt eine neue Prüfung `Stoß blockiert nicht`: Long Tasks über `PerformanceObserver` während eines Breaks, keine länger als 50 ms. Die Gegenprobe erzwingt den synchronen Runner (`?debug=1&sync=1`) und muss scheitern.
- [ ] **Step 5: Commit** `feat(client): simulation in a web worker with sync fallback`

### Task 3: Queue, Zielen, Kraft, Effet

**Files:**
- Create: `client/src/render/cue.ts` (Queue-Modell), `client/src/input/aim.ts` (reine Logik), `client/src/input/pointer.ts`, `client/src/input/keys.ts`, `client/src/input/gamepad.ts`, `client/src/ui/spin.ts` (Effet-Scheibe und Erhöhung)
- Remove: `client/src/sandbox.ts` (am Ende der Aufgabe)
- Test: `tests/client/aim.test.ts`

**Interfaces:**
- Produces:
  - `type AimState = { dir: Vec2; pull: number /* m, 0..PULL_MAX */; a: number; b: number; elev: number; fine: boolean }`
  - `aimToShot(s: AimState, pullSpeed?: number): Shot`
    - Kraft = `POWER_MAX · (pull / PULL_MAX)^1.4` (feinfühlig im unteren Bereich), `POWER_MAX = 8`, `PULL_MAX = 0.35` m.
    - `a`, `b` aus der Effet-Scheibe (Kreis mit Radius 0,6, außerhalb wird auf den Rand geklemmt).
    - `elev` = Sinus der eingestellten Erhöhung, die Grundstellung ist 0,087.
  - `minElevation(world, cueId, dir, cueLength = 1.45): number`
    - Kleinste Erhöhung (als Sinus), bei der die Queue von hinten an den Spielball reicht, ohne Bande oder Kugeln zu schneiden.
    - Die Queue ist ein Zylinder (Spitze 13 mm, Griff 30 mm Durchmesser), geprüft gegen die Bandenoberkante `railH` und andere Kugeln.
    - Der Spieler kann die Erhöhung nicht darunter stellen.
  - **Rückziehgeste (Maus/Touch):**
    - Erster Kontakt auf dem Tuch abseits des Spielballs: Ziehen dreht die Zielrichtung.
    - Ziehen ab dem Spielball (oder ab der Queue): Die Bewegung entgegen der Zielrichtung zieht die Queue auf (`pull` = Projektion auf die Zielachse, die Queue folgt sichtbar). Loslassen stößt mit der Kraft aus dem größten Auszug.
    - Zurückschieben unter 1 cm vor dem Loslassen bricht ab.
    - Die Vorwärtsbewegung erscheint als kurze Animation (Spitze trifft Kugel), danach startet die Wiedergabe.
  - **Feinzielen:** Umschalttaste bzw. Zwei-Finger-Geste → Drehung 1/10.
  - **Tastatur:** ←/→ zielen (mit Umschalttaste fein), ↑/↓ Erhöhung, WASD Effet, Leertaste halten = aufziehen, loslassen = Stoß.
  - **Gamepad:** linker Stick zielen, rechter Stick Effet, LT/RT Erhöhung, A halten = aufziehen.
  - Queue-Modell: verjüngtes Holz, Ferrule, blaue Pomeranze, Wicklung am Griff, Messingring; eigenes Material. Ein Schatten nur ab `medium`.
- [ ] **Step 1: Failing tests** (`aim.test.ts`):
  - Kraftkurve monoton, 0 → 0, `PULL_MAX` → 8
  - Effet-Klemmung auf den Rand
  - Rückziehen entgegen der Zielrichtung zählt, seitliche Bewegung nicht
  - Abbruch unter 1 cm
  - `Queue-Kollision`: Spielball an der Bande → `minElevation` > 0,087, gegenüber freiem Tisch = 0 (bzw. Grundstellung); Kugel direkt hinter dem Spielball → angehobene Erhöhung
  - Feinzielen dreht 1/10
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren**, Sandkasten entfernen. Die e2e-Prüfung „Stoß bewegt Kugeln“ nutzt jetzt die Rückziehgeste (Zug vom Spielball rückwärts), ihre Gegenprobe wird angepasst.
- [ ] **Step 4:** Tests, Typecheck, Build, e2e und `--counter`. Screenshots: Queue in der Zielkamera, aufgezogen, über einen Ball angehoben. Ansehen.
- [ ] **Step 5: Commit** `feat(client): cue, aiming, pull-back power, spin and elevation`

### Task 4: Zielhilfe

**Files:**
- Create: `client/src/aim/predict.ts` (rein), `client/src/render/guides.ts`
- Test: `tests/client/predict.test.ts`

**Interfaces:**
- Produces:
  - `firstContact(world, table, cueId, dir): { kind: 'ball'; id: number; t: number; ghost: Vec2 } | { kind: 'cushion'; seg: number; t: number; point: Vec2; normal: Vec2 } | null`. Gestreifter Kreis (Radius R) entlang `dir` gegen Kugeln (Abstand 2R) und gegen die Segmente (Abstand R). Rein, ohne Physiksimulation.
  - `guideLines(contact, dir): { cuePath: Vec2[]; objectDir?: Vec2; cueAfter?: Vec2 }`
    - Objektkugel entlang der Mittelpunktslinie.
    - Spielball nach dem Stoß entlang der Tangente (Stoppball-Näherung), beides 0,25 m lang.
    - Bei Bande: einfache Spiegelung, 0,4 m.
  - Stufen `off | line | ghost` (Standard `ghost`): `line` zeigt nur `cuePath`, `ghost` zusätzlich Geisterkugel (halbtransparent), `objectDir` und `cueAfter`.
  - Beim Snooker sind die Linien dezenter (das Spiel ist ohnehin präziser).
- [ ] **Step 1: Failing tests:**
  - gerader Stoß auf eine Kugel → Geisterkugel genau 2R vor deren Mittelpunkt
  - halbvoller Treffer → `objectDir` 30° zur Stoßrichtung
  - Kugel knapp neben der Linie (Abstand > 2R) → wird verfehlt
  - Bandentreffer → Spiegelwinkel
  - Spielball liegt an einer Kugel an → Kontakt bei `t = 0`
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4:** Tests, Typecheck, Build. Screenshots aller drei Stufen. Ansehen: Die Linien sind gut lesbar, verdecken die Kugeln nicht und flimmern nicht.
- [ ] **Step 5: Commit** `feat(client): aim guides with ghost ball`

### Task 5: Menü, Anzeige, Regel-Dialoge, Training

**Files:**
- Create: `client/src/ui/menu.ts`, `client/src/ui/hud.ts`, `client/src/ui/dialogs.ts`, `client/src/ui/announce.ts`, `client/src/ui/settings.ts`, `client/src/game/training.ts`
- Modify: `client/index.html`, `client/src/style.css`, `client/src/i18n.ts`
- Test: `tests/client/settings.test.ts`, `tests/client/i18n.test.ts`, `tests/client/hud.test.ts`, `tests/client/training.test.ts`

**Interfaces:**
- **Menü** (Start und Pause, Escape bzw. Menüknopf):
  - Spiel: 8-Ball oder Snooker
  - Modus: zu zweit oder Training
  - Spielernamen (Standard „Spieler 1/2“)
  - „Spielen“, „Weiterspielen“
  - Einstellungen: Qualität (Auto/Stufe), Zielhilfe, Lautstärke, Ton an/aus, Sprache
  - Der Wechsel des Spiels lädt nicht mehr die Seite neu, sondern baut Tisch und Kugeln über die Stage-Schicht um.
- **Anzeige:**
  - Name und Kennzeichen, wer am Stoß ist
  - 8-Ball: Gruppe je Spieler mit kleinen Kugelsymbolen der verbleibenden Kugeln
  - Snooker: Punkte, Break und noch verfügbare Punkte, dazu die Kugel „on“ (Farbe/„Rot“/„Farbe“)
  - Ball-in-Hand-Hinweis
  - Ein Foul- bzw. Hinweisbanner aus `verdict.foul`/`notes` (Text über i18n, 2,5 s)
  - Der `aria-live`-Bereich sagt dasselbe an
- **Platzieren (Ball in Hand):** Spielball per Ziehen oder Tippen setzen. Gültig nach Zone und `placementFree`. Ungültige Plätze zeigen einen roten Ring und werden nicht übernommen. Eine Bestätigung ist nicht nötig, denn die nächste Zielgeste beginnt erst nach dem Loslassen.
- **Ansage der 8:** Phase `call` → Taschen werden hervorgehoben, Klick bzw. Tipp wählt, Tastatur 1–6.
- **Nominieren (Snooker):** Phase `nominate` → Farbleiste mit sechs Farben (als Free Ball auch Rot nicht wählbar wie in den Regeln). Ohne Wahl gilt die erste berührte Farbe (bestehende Vereinfachung), die Leiste schlägt aber vor.
- **Entscheidungen:** Dialog mit den Optionen aus `rules.options` (Texte je Option), Fokus auf der ersten Option.
- **Spielende:** Dialog mit Sieger, Punkten bzw. Gruppen, „Nochmal“ und „Menü“. `Neustart` setzt Controller, Wiedergabe, Kamera und Ton zurück.
- **Training:**
  - Freies Stoßen ohne Regeln über `strikeCue` + `simulate` auf einer eigenen Welt (aus `shared/game` re-exportiert).
  - „Zurück“ stellt die Lage vor dem Stoß wieder her.
  - „Aufstellen“ legt neu auf.
  - Kugeln lassen sich mit gedrückter Alt-Taste bzw. Langdruck verschieben.
- **Einstellungen:** `loadSettings(): Settings` / `saveSettings(s)` mit Prüfung (ungültig → Standard).
- [ ] **Step 1: Failing tests:**
  - `i18n`: DE und EN haben dieselben Schlüssel, jeder `FoulCode`, `NoteCode`, jede Option und jeder Ablehnungsgrund hat einen Text
  - `settings`: ungültige gespeicherte Werte → Standard
  - `hud`: Anzeige-Modell aus Regelzustand (8-Ball Gruppen/Restkugeln, Snooker Punkte/Break/Kugel on/verfügbare Punkte)
  - `training`: Zurück stellt Hash wieder her
  - `Platzieren`: ungültiger Platz wird abgelehnt
  - `Neustart`: kein Rest alter Kugeln
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.** Stil passend zum dunklen Club: halbtransparente dunkle Flächen, warme Akzentfarbe, gut lesbare Schrift. Kontrast messen.
- [ ] **Step 4:** Tests, Typecheck, Build. Screenshots (Menü, Anzeige 8-Ball und Snooker, Entscheidungsdialog, Spielende, 390×844). Ansehen.
- [ ] **Step 5: Commit** `feat(client): menu, HUD, rule dialogs, training mode`

### Task 6: Kameras im Spielablauf, Zeitlupe, Wiederholung

**Files:**
- Modify: `client/src/render/camera.ts`, `client/src/game/controller.ts`
- Create: `client/src/game/replay.ts`
- Test: `tests/client/camera.test.ts`, `tests/client/replay.test.ts`

**Interfaces:**
- **Ablauf:** Zielen in `aim` (mit Zoom: Mausrad, Pinch, Gamepad-Schultertasten, 0,5–2,0× der Grunddistanz; `PoseCtx.zoom`). Beim Stoß nach 0,3 s auf `tv`, nach dem Stillstand zurück auf `aim` des nächsten Spielers. `top` bleibt jederzeit über C bzw. einen Knopf wählbar. Platzieren und Ansage zeigen `top`.
- **Hochformat:** `tv` füllt ≥ 70 % der Bildhöhe mit dem Tisch (bisher ~45 %).
- **Zeitlupe** (`isClose(events, world): { t: number } | null`, rein): Ein knapper Moment ist erreicht, wenn
  - eine Kugel nach einem `cushion`-Ereignis an einer Backe gelocht wird,
  - oder eine Objektkugel innerhalb von 1,5 R vor einem Fangkreis liegen bleibt.

  Die Wiedergabe läuft im Fenster [t − 0,6 s, t + 0,3 s] mit 0,35×. Bei reduzierter Bewegung gibt es keine Zeitlupe.
- **Wiederholung:** Ein Knopf „Wiederholung“ spielt die letzte Wiedergabe aus der `tv`-Kamera erneut ab (ohne Ton für Stoß und Queue, Kugelton ja). Danach geht es zurück zum Spielstand.
- Die Kugel wird erst nach Ende der Wiedergabe in die Hand gesetzt (der Controller besitzt das, kein `SETTLE_AFTER`-Abschneiden mehr).
- [ ] **Step 1: Failing tests:**
  - Zoom klemmt auf [0,5, 2,0]
  - Hochformat `tv` ≥ 70 % Höhe für Pool und Snooker
  - `isClose` für beide Fälle und ein Gegenfall
  - Zeitlupe aus bei reduzierter Bewegung
  - Wiederholung ändert den Spielstand nicht (`gameHash` gleich)
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4:** Tests, Typecheck, Build, Screenshots (Zoom, Hochformat `tv`). Ansehen.
- [ ] **Step 5: Commit** `feat(client): cameras in play, slow motion, replay`

### Task 7: Ton

**Files:**
- Create: `client/src/audio/engine.ts`, `client/src/audio/voices.ts` (reine Parameterfunktionen), `client/src/audio/mixer.ts`
- Test: `tests/client/voices.test.ts`

**Interfaces:**
- **Stimmen** (aus `Playback.events` je Bild, Lautstärke und Tonhöhe aus `speed`):
  - Kugel-Kugel: kurzer heller Klick, Phenolharz, gedämpfte Sinus-Mischung um 3–5 kHz mit Rausch-Transiente
  - Bande: dumpfes Gummi, tiefer Tiefpass
  - Tasche Pool: Fallen plus Rollen im Netz
  - Tasche Snooker: Lederfang
  - Landung: Klopfen auf Schiefer
  - Queue-Spitze: Leder auf Phenol
  - Rollgeräusch: gefiltertes Rauschen, Pegel nach der Gesamtgeschwindigkeit der rollenden Kugeln
  - Raum: leises Clubgemurmel mit gelegentlichem Gläserklirren, abschaltbar über die Lautstärke
- **Limiter** gegen Übersteuern beim Break. Höchstens 24 gleichzeitige Stimmen; die leiseste fällt weg.
- Start nach der ersten Geste (`unlock`). Stumm und Lautstärke aus den Einstellungen.
- **Zeitlupe:** Ereignisse kommen gedehnt an, die Tonhöhe bleibt.
- [ ] **Step 1: Failing tests** (`voices.test.ts`, reine Funktionen):
  - Lautstärke monoton in `speed`, gedeckelt
  - Kugel-Kugel bei 0,05 m/s unter der Hörschwelle → keine Stimme
  - Stimmenbegrenzung entfernt die leiseste
  - Ereignisse aus einem Wiedergabefenster werden genau einmal abgespielt, auch über die Wiederholung hinweg
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4:** Tests, Typecheck, Build. Hörprobe ist im Headless-Browser nicht möglich: Die Ausgabe eines Breaks wird per `OfflineAudioContext` gerendert und als WAV unter `temp/audio/` abgelegt. Pegelspitzen messen (kein Clipping, Spitzenwert ≤ −1 dBFS). Die Datei wird im Bericht genannt, damit der Nutzer sie anhören kann.
- [ ] **Step 5: Commit** `feat(client): synthesized sound driven by shot events`

### Task 8: Ende-zu-Ende-Prüfungen und Doku

**Files:**
- Modify: `e2e/run.mjs`, `CLAUDE.md`, `README.md`

- [ ] **Step 1:** Neue e2e-Prüfungen, jede mit Gegenprobe im `--counter`-Modus:
  - Menü → 8-Ball zu zweit → Break per Rückziehgeste → Kugeln bewegen sich, danach ist der richtige Spieler am Stoß
  - Ball in Hand: Platzieren per Ziehen, ein ungültiger Platz wird abgelehnt
  - Ansage der 8: Lage per Debug-Hook vorbereiten → Tasche wählen → Stoß
  - Entscheidungsdialog erscheint nach einem vorbereiteten Foul und lässt sich per Tastatur bedienen
  - Training: Stoß, dann „Zurück“ stellt die Lage wieder her
  - Snooker: Nominieren-Leiste erscheint, wenn eine Farbe on ist
  - Hochformat 390×844: Menü und Anzeige ohne Überlauf, Touch-Ziele ≥ 44 px
  - Tastatur allein: Menü bis Stoß ohne Maus
- [ ] **Step 2:** Alle Prüfungen grün, `--counter` scheitert bei jeder mit ihrer eigenen Meldung.
- [ ] **Step 3:** `CLAUDE.md` (nur ergänzen) und README aktualisieren (Stand: Schritt 5 fertig, Bedienungsanleitung DE).
- [ ] **Step 4: Commit + Push** `test(client): end-to-end checks for play flow; docs`

## Abschluss von Schritt 5

- `npm test`, `npm run typecheck`, `npm run build`, `npm run e2e`, `node e2e/run.mjs --counter`, `npm run e2e:determinism` grün; `npm run perf` hält die Werte aus Schritt 4 (Queue, Linien und Oberfläche kosten höchstens 1 ms je Bild auf `high`).
- Der Controller sieht sich Screenshots und die WAV-Datei des Breaks an und schickt dem Nutzer eine Auswahl.
- Nächster Schritt: Computergegner (Schritt 6).
