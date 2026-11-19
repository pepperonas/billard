# Schritt 4: Szene und Grafik („dunkler Club“) – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Das Spiel wird sichtbar: ein fotorealistischer Billardtisch (Pool und Snooker) in einem dunklen Club mit einem warmen Lichtkegel über dem Tisch, spiegelnden Kugeln mit sichtbarer Rotation, weichen Schatten und Nachbearbeitung. Qualitätsstufen bis zum Handy. Dazu ein vorläufiger **Sandkasten-Stoß** (Ziehen am Spielball), damit man die echte Physik schon sieht. Die richtige Bedienung kommt in Schritt 5.

**Architecture:** Vite-Client in `client/` (Muster: Netzroller `/Users/martin/claude/world-of-tennis/client`). Die Spielschicht aus `shared/game` rechnet einen Stoß synchron und liefert per `onFrame` Momentaufnahmen (≈ 60 Hz). Der Client spielt sie in Echtzeit mit Interpolation ab. Szene, Tisch, Kugeln, Licht und Nachbearbeitung sind getrennte Module unter `client/src/render/`. Qualitätsstufen und automatische Anpassung übernehmen wir von Netzroller. Nachbearbeitung nur mit Three.js-Addons, ohne Zusatzbibliothek.

**Tech Stack:** Three.js (WebGL2, `three` ^0.187), Vite, TypeScript, Vitest (reine Logik), playwright-core (Screenshots, Bildrate, Rauchtest). Assets CC0 von Poly Haven über ein Bauskript mit festen SHA-256-Summen (Netzroller `tools/assets/build.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md`, Abschnitt „Grafik (`client`), Zielbild AAA“. Entscheidung des Nutzers: Stimmung **„Dunkler Club“**. Ein einzelner warmer Lichtkegel liegt über dem Tisch, der Raum dahinter im Halbdunkel, im Hintergrund eine unscharfe Bar.

## Global Constraints

- **Ladegröße:** Der erste Aufruf lädt höchstens **15 MB** (inklusive Three.js). Texturen als WebP, je Qualitätsstufe 256/512/1024, HDRI klein (≤ 512×256 `.hdr`).
- **Assets:** nur CC0 (Poly Haven) oder selbst erzeugt (prozedural bzw. per Canvas). `client/public/assets/LICENSES.md` führt jede Datei mit Quelle auf. Keine Marken, Logos oder Turniergrafiken.
- **Kein Import aus `shared/` in die Gegenrichtung:** `shared/` kennt den Client nicht. Der Client nutzt nur die öffentlichen Exporte aus `shared/game` und `shared/sim`.
- **Einheiten:** Die Physik arbeitet in Metern mit `z` nach oben. Three.js hat `y` nach oben. Die Abbildung steht an **einer** Stelle (`client/src/render/coords.ts`): `three.x = sim.x`, `three.y = sim.z + R` (Kugelmittelpunkt), `three.z = −sim.y`.
- **Qualitätsstufen** `low | medium | high | ultra` (wie Netzroller `quality.ts`):
  - `low`: kein Shadow-Map, nur Kontaktschatten, keine Nachbearbeitung, Pixelverhältnis 1.
  - `medium`: Schatten 1024, Bloom, kein SSAO, keine Tiefenunschärfe.
  - `high`: Schatten 2048 weich, SSAO (GTAO), Bloom, SMAA.
  - `ultra`: zusätzlich Tiefenunschärfe in der Zuschauerkamera, Schatten 4096.
  - Die automatische Anpassung folgt der gemessenen Bildrate (Netzroller `AutoQuality`).
- **Bildrate:** Desktop (Apple Silicon, Chromium) auf `high` ≥ 60 fps. Mit 4-facher CPU-Drosselung auf `low` ≥ 30 fps.
- **Barrierefreiheit:** `prefers-reduced-motion` schaltet Kamerafahrten und Tiefenunschärfe ab. Die Leinwand hat ein `aria-label`.
- **Sprache:** Oberfläche DE/EN (nur die wenigen Texte dieses Schritts, das i18n-Muster von Netzroller).

## Review Focus

1. **Kugeln versinken in der Tasche oder fliegen vom Tisch:** Eine gelochte Kugel verschwindet sichtbar *in* die Tasche (kurze Fallanimation) und nicht schlagartig. Kugeln, die mit `offTable` vom Tisch gehen, fallen sichtbar über die Bande. → Task 3 `Lochen sichtbar`.
2. **Fenstergröße, Seitenverhältnis, Handy hochkant:** Der Tisch bleibt vollständig sichtbar, es gibt keine Verzerrung, und bei 390×844 läuft nichts aus dem Bild. → Task 6 `Seitenverhältnisse`.
3. **Kontextverlust / Tab im Hintergrund:** Nach `webglcontextlost` und erneutem Aufbau zeichnet die Szene wieder. Im Hintergrund-Tab läuft die Wiedergabe nicht mit riesigem `dt` weiter. → Task 1 `dt-Deckel` und Task 6 `Kontextverlust`.
4. **Schwache Geräte:** Auf `low` gibt es keine Nachbearbeitung, keine Shadow-Maps und kein Flackern beim Stufenwechsel. → Task 5 `Stufenwechsel`.
5. **Snooker-Tisch ist größer:** Kamera, Licht und Schattenkamera passen sich der Tischgröße an. Der Snooker-Tisch wird nicht abgeschnitten, sein Schatten ist nicht unscharf gestreckt. → Task 4 `Licht skaliert mit dem Tisch`, Task 6.

---

### Task 1: Client-Gerüst, Abbildung und Wiedergabe

**Files:**
- Create: `vite.config.ts`, `client/index.html`, `client/src/main.ts`, `client/src/style.css`, `client/src/render/coords.ts`, `client/src/playback.ts`, `client/src/i18n.ts`
- Modify: `package.json` (Skripte `dev`, `build`, `preview`; Abhängigkeit `three` ^0.187.0, dev `@types/three`), `tsconfig.json` (`client` aufnehmen, `dom`)
- Test: `tests/client/coords.test.ts`, `tests/client/playback.test.ts`

**Interfaces:**
- Produces:
  - `toThree(p: Vec2, z: number, R: number): THREE.Vector3` und `fromThree(v): { p: Vec2; z: number }` in `coords.ts`
  - `type Snapshot = { t: number; balls: { id: number; x: number; y: number; z: number; wx: number; wy: number; wz: number; potted: boolean }[] }`
  - `class Playback { constructor(snaps: Snapshot[]); sample(t: number): Snapshot; get duration(): number; get done(): boolean }`: lineare Interpolation von Position und Drall zwischen benachbarten Aufnahmen. `potted` springt erst bei Erreichen der Aufnahme um.
  - `recordShot(g: Game, input: PlayInput): { result: PlayResult; playback: Playback }` in `playback.ts`: ruft `play(g, input, onFrame)` auf und kopiert je Aufruf eine Momentaufnahme (die Welt aus `onFrame` ist schreibgeschützt und wird nicht behalten).
  - Hauptschleife in `main.ts`: `requestAnimationFrame` mit `dt = min(echtes dt, 0.1)` (Deckel gegen Hintergrund-Tabs).
- Vite: `root: 'client'`, Ausgabe `dist/`, Three.js als eigener Chunk (wie Netzroller), Alias zu `shared` per relativem Import.

- [ ] **Step 1: Failing tests:**
  - `coords.test.ts`: Hin- und Rückweg sind die Identität; `sim.y = +0.5` ergibt `three.z = −0.5`; eine liegende Kugel hat `three.y = R`.
  - `playback.test.ts`:
    - Interpolation in der Mitte zwischen zwei Aufnahmen
    - `sample` vor dem Anfang bzw. nach dem Ende klemmt
    - `duration` entspricht der letzten Aufnahme
    - eine gelochte Kugel ist bis zu ihrer Aufnahme sichtbar
    - `recordShot` auf einem echten Spiel liefert ≥ 2 Aufnahmen; die erste entspricht der Lage vor dem Stoß, die letzte der Lage danach
    - `dt-Deckel`: Die Hauptschleifen-Funktion `advance(dt)` klemmt auf 0,1 s
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.** `index.html` mit Leinwand `#view` (`aria-label`), Lade-Hinweis und Sprachwahl über `navigator.language`.
- [ ] **Step 4:** `npx vitest run`, `npm run typecheck`, `npm run build` (Ausgabe ohne Fehler, Größe im Bericht).
- [ ] **Step 5: Commit** `feat(client): scaffold, coordinate mapping, shot playback`

### Task 2: Tisch

**Files:**
- Create: `client/src/render/table.ts`, `client/src/render/cloth.ts`, `client/src/render/textures.ts`
- Test: `tests/client/table-geom.test.ts`

**Interfaces:**
- Consumes: `makeTable(kind)` (Segmente, Taschen, `noseH`, `railH`), `coords.ts`.
- Produces:
  - `buildTable(t: Table, q: Quality): THREE.Group`. Bestandteile:
    - Schieferplatte mit Tuch, mit Ausschnitten an den Taschen
    - Banden als Profil entlang der Bandensegmente: Gummi-Nase in Höhe `noseH`, Oberkante `railH`, Tuchbezug
    - Holzrahmen (Lack, `clearcoat`), Messing-Ecken bzw. -Mittelplatten
    - Taschen mit Lederoptik: Pool mit Netz, Snooker mit Rinne bzw. Netz
    - Diamanten (Pool) bzw. Spot-Markierungen (Snooker: Baulk-Linie, D, Spots)
    - Tischbeine
  - Die Geometrie entsteht **aus denselben Segmenten wie die Physik**, damit Bild und Physik übereinstimmen.
  - `clothMaterial(kind, q)`: `MeshPhysicalMaterial` mit `sheen`, Faser-Normal-Map (Poly-Haven-Stoff, z. B. `fabric_pattern_07`, oder prozedurales Rauschen), Farben Pool Turniergrün `#1f6b3a` bzw. Snooker `#1d5a2c`.
  - `textures.ts` lädt Texturen je Stufe (Muster: Netzroller `render/assets.ts`).
  - Bauskript `tools/assets/build.mjs` + `sources.json` mit festen SHA-256-Summen (Muster Netzroller). Höchstens 4 Quellen: Holz, Stoff, Leder, Messing optional über die Grundfarbe.
- [ ] **Step 1: Failing test** `table-geom.test.ts` (reine Geometrie-Helfer, ohne WebGL):
  - die Bandenoberkante der erzeugten Profile liegt auf `railH`
  - die Nasenlinie fällt auf die Segmentlinien der Physik (Abstand < 0,5 mm)
  - jede Tasche hat eine Öffnung mit dem Mündungsmaß der Physik
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.** Assets bauen, `LICENSES.md`.
- [ ] **Step 4:** Tests, Typecheck, Build. Sichtprüfung per Screenshot-Skript `e2e/shots.mjs`: Pool- und Snooker-Tisch, von oben und schräg, als PNG unter `temp/shots/`. Die Bilder im Bericht nennen.
- [ ] **Step 5: Commit** `feat(client): procedural pool and snooker tables`

### Task 3: Kugeln und Bewegung

**Files:**
- Create: `client/src/render/balls.ts`, `client/src/render/balltex.ts`
- Test: `tests/client/balls.test.ts`

**Interfaces:**
- Produces:
  - `class BallSet { constructor(kind: GameKind, R: number, q: Quality); group: THREE.Group; update(s: Snapshot, dt: number): void }`
    - Kugeln als `MeshPhysicalMaterial` (`clearcoat 1`, `roughness ≈ 0.08`).
    - Pool-Texturen per Canvas: volle Kugeln einfarbig mit weißem Nummernkreis; halbe Kugeln weiß mit farbigem Band und Nummer. Die Farben folgen dem üblichen Satz (1 Gelb, 2 Blau, 3 Rot, 4 Violett, 5 Orange, 6 Grün, 7 Kastanie, 8 Schwarz).
    - Snooker-Kugeln einfarbig nach WPBSA (Rot, Gelb, Grün, Braun, Blau, Pink, Schwarz, Spielball weiß).
  - **Rotation:** Die Orientierung wird je Bild aus dem interpolierten Drall integriert (Quaternion `q ← q · exp(½·ω·dt)` mit gekoppeltem kleinem `dt`). Auf dem Client ist Trigonometrie erlaubt.
  - **Kontaktschatten:** eine weiche, radiale Schattenscheibe unter jeder Kugel (Textur per Canvas, Instanzen). Die Deckkraft sinkt mit der Höhe `z`.
  - **Lochen sichtbar:** Wird eine Kugel `potted`, fällt sie über 0,25 s in die Tasche (unter die Tuchebene, leicht ausgeblendet). Bei `offTable` fliegt sie weiter, bis sie den Bildausschnitt verlassen hat.
- [ ] **Step 1: Failing tests** `balls.test.ts` (reine Logik ohne WebGL):
  - Quaternion-Integration: ω entlang z mit 2π rad/s ergibt nach 1 s die Ausgangsorientierung (Toleranz 1e-3)
  - Rollen ohne Gleiten: Die Bogenlänge eines Oberflächenpunkts entspricht der Laufstrecke
  - Zuordnung der Farben und Nummern je id
  - Lochen sichtbar: Die Fallkurve endet unter der Tuchebene
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.** Ein Sandkasten-Abspiel in `main.ts`: `?demo=break` spielt einen festen Break ab.
- [ ] **Step 4:** Tests, Typecheck, Build. Screenshots (Pool-Break in der Mitte der Bewegung, Snooker-Aufstellung).
- [ ] **Step 5: Commit** `feat(client): balls with rolling spin, contact shadows, pocket drop`

### Task 4: Licht und Raum („dunkler Club“)

**Files:**
- Create: `client/src/render/lighting.ts`, `client/src/render/room.ts`, `client/src/render/quality.ts` (aus Netzroller übernommen und angepasst), `client/src/render/gpu.ts` (übernommen)
- Test: `tests/client/quality.test.ts` (übernommene Tests angepasst), `tests/client/lighting.test.ts`

**Interfaces:**
- Produces:
  - `buildLighting(t: Table, q: Quality): { group: THREE.Group; shadowLight: THREE.Light }`.
    - Hauptlicht: eine rechteckige Tischlampe (Lampenschirm-Geometrie mit emissiver Unterseite) über der Tischmitte. Dazu ein `SpotLight` oder `DirectionalLight` mit weichem Schatten (PCFSoft), Schattenkamera eng um die Tischfläche, Farbe warmweiß (~3200 K), Stärke so, dass das Tuch ohne Überbelichtung leuchtet.
    - Ergänzend `RectAreaLight` (ab `high`) für die breiten, weichen Glanzlichter auf den Kugeln.
    - Umgebung: kleines HDRI eines dunklen Innenraums (Poly Haven, z. B. `brown_photostudio_01` oder ein Barraum), nur für Reflexionen. `environmentIntensity` niedrig, damit der Raum dunkel bleibt.
  - `buildRoom(t: Table, q: Quality): THREE.Group`:
    - Boden (dunkles Holz) und Wände im Halbdunkel.
    - Im Hintergrund eine Bar als einfache Formen mit warmen, emissiven Lichtpunkten (Flaschenregal, Thekenleuchten). Ab `ultra` per Tiefenunschärfe weich, sonst durch Größe und Bloom.
    - Keine Schrift, keine Logos.
  - `AutoQuality`, `startLevel` und `QUALITY` mit den Stufen aus den Global Constraints.
  - **Licht skaliert mit dem Tisch:** Lampengröße und Schattenkamera richten sich nach `t.length`/`t.width`.
- [ ] **Step 1: Failing tests:**
  - `quality.test.ts`: übernommene Netzroller-Fälle (Abstieg bei langsamen Fenstern, Aufstieg nach 8 s, Deckel-Erkennung) mit den neuen Stufenwerten
  - `lighting.test.ts`: Die Grenzen der Schattenkamera umfassen den Tisch plus 0,1 m, für Pool **und** Snooker; die Lampe ist mindestens so lang wie 60 % der Tischlänge
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren**, Assets ergänzen, `LICENSES.md`.
- [ ] **Step 4:** Tests, Typecheck, Build, Screenshots in vier Ansichten je Tisch. Die Bilder auf Stimmung prüfen: Raum dunkel, Tuch hell, Glanzlichter auf den Kugeln, weiche Schatten. Bei Bedarf anpassen und die Werte im Bericht nennen.
- [ ] **Step 5: Commit** `feat(client): dark club lighting, room and quality levels`

### Task 5: Nachbearbeitung

**Files:**
- Create: `client/src/render/post.ts`
- Test: `tests/client/post.test.ts`

**Interfaces:**
- Produces: `class Post { constructor(renderer, scene, camera); configure(q: QualitySettings): void; setFocus(distance: number): void; setSize(w, h): void; render(): void }`
  - Kette: `RenderPass` → `GTAOPass` (ab `high`) → `UnrealBloomPass` (ab `medium`, Schwelle so, dass nur Lampe, Glanzlichter und Barlichter blühen) → `BokehPass` (nur `ultra` und nur in der Zuschauerkamera) → `SMAAPass` (ab `high`) → `OutputPass` (ACES Filmic, sRGB).
  - Eine leichte Vignette (eigener kleiner `ShaderPass`).
  - `low` zeichnet direkt ohne Composer.
- [ ] **Step 1: Failing tests** `post.test.ts`: `passesFor(q)` (rein, ohne WebGL) liefert für jede Stufe die erwartete Liste der Passes. `Stufenwechsel`: Ein Wechsel von `high` auf `low` und zurück baut den Composer nur einmal je Wechsel neu und gibt den alten frei (`dispose` wird gezählt).
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4:** Tests, Typecheck, Build. Screenshots je Stufe nebeneinander (`low`/`medium`/`high`/`ultra`). Bildrate mit `e2e/perf.mjs` (Muster Netzroller): `high` in Chromium, `low` mit `CPU throttling 4×`. Zahlen im Bericht.
- [ ] **Step 5: Commit** `feat(client): post-processing chain per quality level`

### Task 6: Kameras, Sandkasten-Stoß, Robustheit

**Files:**
- Create: `client/src/render/camera.ts`, `client/src/sandbox.ts`
- Modify: `client/src/main.ts`
- Create: `e2e/run.mjs` (Rauchtest, Muster Netzroller), `e2e/shots.mjs` (ergänzen)
- Test: `tests/client/camera.test.ts`

**Interfaces:**
- Produces:
  - `class CameraRig { mode: 'top' | 'aim' | 'tv'; fit(t: Table, aspect: number): void; follow(target: Vec3): void; update(dt: number): void }`.
    - `top`: ganzer Tisch von oben, passt sich dem Seitenverhältnis an (Hochformat: Tisch quer gedreht).
    - `aim`: hinter dem Spielball in Stoßrichtung, 25° geneigt.
    - `tv`: schräge Zuschauerkamera, folgt sanft dem Geschehen.
    - Übergänge per gedämpfter Feder; bei `prefers-reduced-motion` springen.
  - **Sandkasten-Stoß** (vorläufig, wird in Schritt 5 ersetzt): Ziehen vom Spielball weg gibt Richtung (entgegen der Zugrichtung) und Kraft (Zuglänge, bis 8 m/s). Loslassen stößt mittig mit `elev 0.087`. Ein Menüknopf wechselt zwischen 8-Ball und Snooker, Taste `C` wechselt die Kamera. Liegt Ball in Hand an, setzt der Sandkasten den Spielball automatisch auf eine gültige freie Stelle.
  - Kontextverlust: `webglcontextlost` / `restored` → Szene und Composer neu aufbauen.
- [ ] **Step 1: Failing tests** `camera.test.ts`:
  - `fit` für 16:9, 4:3, 9:19,5 (Handy hochkant) — die vier Tischecken liegen projiziert innerhalb des Bildes mit ≥ 2 % Rand, für Pool **und** Snooker
  - `aim`-Kamera steht hinter dem Spielball, entgegengesetzt zur Stoßrichtung
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4:** `e2e/run.mjs` (Build + `vite preview`, Chromium, je Prüfung eigener Kontext):
  - Seite lädt ohne Konsolenfehler, die Leinwand zeichnet. Prüfung: Pixel in der Bildmitte haben die Tuchfarbe ± Toleranz.
  - Sandkasten-Stoß per Maus-Zug → nach 3 s haben sich Kugeln bewegt (über einen Test-Hook `window.__billard.state()`).
  - `Seitenverhältnisse`: 1280×800 und 390×844 ohne horizontales Überlaufen. Der ganze Tisch ist im Bild (Test-Hook liefert die projizierten Ecken).
  - `Kontextverlust` über `WEBGL_lose_context`: Danach wird wieder gezeichnet.
  - `--counter`-Modus (Muster Netzroller): Jede Prüfung muss gegen eine absichtlich kaputte Variante scheitern.
- [ ] **Step 5:** Screenshots aller drei Kameras für beide Tische nach `temp/shots/`. In `CLAUDE.md` Befehle (`npm run dev`, `build`, `e2e`) und Render-Regeln eintragen.
- [ ] **Step 6: Commit + Push** `feat(client): cameras, sandbox stroke, robustness checks`

## Abschluss von Schritt 4

- `npm test`, `npm run typecheck`, `npm run build` (Größe ≤ 15 MB), `npm run e2e`, `npm run e2e:determinism` grün.
- Der Controller sichtet die Screenshots selbst und schickt dem Nutzer eine Auswahl.
- Nächster Schritt: Bedienung, Kameras im Spielablauf, Hilfslinien, UI, Ton (Schritt 5).
