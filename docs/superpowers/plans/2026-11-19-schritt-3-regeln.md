# Schritt 3: Regeln für 8-Ball und Snooker – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Beide Regelwerke als reine, deterministische Funktionen über die Ereignisliste der Simulation, dazu eine Spielschicht, die Stoß, Simulation, Regelentscheid, Wiedereinsetzen von Kugeln und Wahlmöglichkeiten des Gegners zu einem spielbaren Ablauf verbindet. Diese Schicht nutzen später Client, KI und Server.

**Architecture:** `shared/rules/facts.ts` verdichtet die Ereignisse eines Stoßes zu Fakten (erste Berührung, Bande nach Kontakt, gelochte Kugeln mit Tasche, Kugeln vom Tisch). `shared/rules/geometry.ts` kennt die Tischgeometrie, die die Regeln brauchen (Kopflinie, D, Spots, freie Linie, „gesnookert“, Wiedereinsetzen). `eightball.ts` und `snooker.ts` sind reine Zustandsübergänge `judge(state, facts, ctx) → Verdict`. `shared/game/game.ts` führt eine Partie, ist selbst deterministisch und hat keine Abhängigkeit vom DOM.

**Tech Stack:** TypeScript (strict), Vitest; die Simulation aus `shared/sim`.

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md` (Abschnitt „Regeln“). Regelquellen: WPA World Standardized Rules (8-Ball) und WPBSA Rules of Snooker (Stand Mai 2022 mit Änderungen August 2024). Hinweise aus `docs/superpowers/plans/2026-11-19-schritt-1-offene-punkte.md` und `…-schritt-2-offene-punkte.md`: Ereignisse sind Einsatz-Ereignisse, höchstens eines je Paar und Teilschritt; ein zu Stoßbeginn eingefrorenes Paar meldet beim ersten Kontakt ein Ereignis.

## Global Constraints

- Für `shared/rules` und `shared/game` gelten dieselben Regeln wie für `shared/` insgesamt: kein DOM, kein `Math.random`, kein `Date`. Die einzige Zufallsquelle ist `rng()` mit Seed im Zustand. Der Reinheitstest wird auf beide Ordner erweitert. Die Rechenregel „nur `+ - * /` und `Math.sqrt/abs/min/max/ceil/floor/sign`“ gilt nur für `shared/sim`. Die Regeln dürfen außerdem `Math.round` nutzen, aber keine Trigonometrie, damit Server und Clients bitgleich entscheiden.
- Regelfunktionen verändern weder ihre Eingaben noch die Welt. Sie liefern einen neuen Zustand und eine Liste von **Platzierungen** (Kugel-id → Position), die die Spielschicht anwendet.
- Texte stehen nicht in den Regeln. Fouls und Hinweise sind Codes (siehe `FoulCode`, `NoteCode`), die der Client übersetzt.
- Kugel-ids: Pool `0` Spielball, `1–7` Volle, `8`, `9–15` Halbe. Snooker `0` Spielball, `1–15` Rote, `16` Gelb (2), `17` Grün (3), `18` Braun (4), `19` Blau (5), `20` Pink (6), `21` Schwarz (7).
- Spots und Linien (Ursprung = Tischmitte, x zur Fußseite bzw. zum Schwarzen):
  - Pool: Kopflinie `x = −L/4`, Kopfpunkt `(−L/4, 0)`, Fußpunkt `(+L/4, 0)`.
  - Snooker: Baulk-Linie `x = −L/2 + 0.737`; D-Radius `0.292` um `(Baulk, 0)` zur Baulk-Bande hin; Gelb `(Baulk, −0.292)`, Grün `(Baulk, +0.292)`, Braun `(Baulk, 0)`, Blau `(0, 0)`, Pink `(+L/4, 0)`, Schwarz `(+L/2 − 0.324, 0)`.
  - Diese Werte stehen bereits in `shared/sim/racks.ts` und werden von dort in eine gemeinsame Konstante gezogen.

## Review Focus

1. **Zwei Kugeln zugleich als erste berührt** (Kontakt im selben Teilschritt): Die Entscheidung ist deterministisch und spielerfreundlich (siehe Task 1, Regel „erste Berührung“), und dasselbe Ergebnis entsteht in Node und Browser. → Task 1, `gleichzeitige erste Berührung`.
2. **Spielball und Objektkugel fallen im selben Stoß**: 8-Ball → Foul, die Objektkugel bleibt gelocht (außer der 8). Snooker → Foul, Farben werden wiedereingesetzt, Rote nicht. → Task 2 `Scratch mit Kugel`, Task 3 `Spielball mit Farbe gelocht`.
3. **Spot einer Farbe ist belegt**: Snooker-Wiedereinsetzen folgt der WPBSA-Reihenfolge, auch wenn alle Spots belegt sind (dann so nah wie möglich auf der Längsachse zur oberen Bande hin). → Task 1 `Wiedereinsetzen bei belegtem Spot`.
4. **Ball in Hand auf belegtem Platz oder außerhalb der Zone**: Die Spielschicht weist die Platzierung ab, es gibt keinen stillen Fehler. → Task 4 `ungültige Platzierung`.
5. **Partie endet mitten im Ablauf** (8 auf dem Break, Gleichstand beim letzten Schwarzen): Der Zustand ist eindeutig `over` oder `respottedBlack`, und ein weiterer Stoß wird abgewiesen. → Task 2 und 3, Task 4 `nach Spielende kein Stoß`.

---

### Task 1: Fakten aus den Ereignissen und Regelgeometrie

**Files:**
- Modify: `shared/sim/simulate.ts` (`pocket`-Ereignis bekommt `pocket: number` = Index in `table.pockets`; die Bahnen ändern sich nicht, der Determinismus-Hash bleibt `baa02a3630e9fe4c`)
- Create: `shared/rules/types.ts`, `shared/rules/facts.ts`, `shared/rules/geometry.ts`, `shared/rules/spots.ts`
- Modify: `shared/sim/racks.ts` (Spots aus `spots.ts`), `tests/sim/purity.test.ts` (auch `shared/rules`, `shared/game`)
- Test: `tests/rules/facts.test.ts`, `tests/rules/geometry.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `type Player = 0 | 1`
  - `type ShotFacts = { firstHit: number | null; firstHitTie: number[]; railAfterContact: boolean; railBallsOnBreak: number; potted: { id: number; pocket: number }[]; offTable: number[]; cueGone: boolean; cueLandedBeforeContact: boolean }`
  - `type Placement = { id: number; p: Vec2 }`
  - `type FoulCode = 'cueBallPotted' | 'cueBallOffTable' | 'noBallHit' | 'wrongBallFirst' | 'noRailAfterContact' | 'objectBallOffTable' | 'eightOnFoul' | 'eightWrongPocket' | 'eightEarly' | 'kitchenViolation' | 'colourPotted' | 'wrongColour' | 'jumpShot'`
- Produces (`facts.ts`): `factsFrom(events: SimEvent[], before: World): ShotFacts`.
  - `firstHit`: Objektkugel des ersten `ball`-Ereignisses mit dem Spielball.
  - `firstHitTie`: alle Objektkugeln, die zum selben `t` erstmals berührt wurden.
  - `railAfterContact`: irgendein `cushion`-Ereignis (beliebige Kugel) mit `t` ≥ dem der ersten Berührung, oder eine Kugel gelocht.
  - `railBallsOnBreak`: Anzahl verschiedener Objektkugeln mit `cushion`-Ereignis.
  - `cueLandedBeforeContact`: `land`-Ereignis des Spielballs vor der ersten Berührung.
- Produces (`spots.ts`): `poolSpots(t: Table)`, `snookerSpots(t: Table)`. Werte wie in den Global Constraints; Snooker-Spots je Farb-id als `Record<number, Vec2>`.
- Produces (`geometry.ts`):
  - `inKitchen(t, p): boolean` (x < Kopflinie, ganz auf dem Tisch)
  - `inD(t, p): boolean`
  - `placementFree(w, id, p): boolean` (kein Überlapp mit einer liegenden Kugel, innerhalb der Spielfläche um R)
  - `clearPath(w, from: Vec2, to: Vec2, ignore: number[]): boolean` (Korridor der Breite 2R frei von anderen Kugeln)
  - `snookered(w, onIds: number[]): boolean` (WPBSA: gesnookert, wenn **keine** Kugel „on“ an **beiden** äußersten Rändern direkt getroffen werden kann; geprüft über Geraden vom Spielball zu den beiden Tangentialpunkten)
  - `respotColour(w, id, spots): Vec2`
    - Reihenfolge: eigener Spot, wenn frei.
    - Sonst der höchstwertige freie Spot (Schwarz → Gelb).
    - Sind alle belegt: auf der Längsachse von der eigenen Spotposition in Richtung oberer Bande (+x), so nah wie möglich, frei.
    - Ist auch das unmöglich: von der eigenen Spotposition zur Baulk-Bande (−x).
- Erste-Berührung-Regel bei Gleichstand: Liegt unter den gleichzeitig getroffenen Kugeln eine regelgerechte, zählt sie (Vorteil für den Stoßenden, WPBSA 3.13 „simultaneous hit“). Dafür liefert `factsFrom` beide Felder, die Regeln entscheiden.

- [ ] **Step 1: Failing tests:**
  - `facts.test.ts`:
    - aus handgebauten Ereignislisten: `firstHit`, `firstHitTie`, `railAfterContact` (mit und ohne Bande nach Kontakt), `railBallsOnBreak` zählt Kugeln nicht doppelt, `potted` samt Tasche, `cueGone` bei gelochtem bzw. vom Tisch gesprungenem Spielball, `cueLandedBeforeContact`
    - `gleichzeitige erste Berührung` (zwei `ball`-Ereignisse mit demselben `t`) → beide in `firstHitTie`
    - echter Simulationslauf: gerader Stoß in die Ecktasche → `potted[0].pocket` ist der Index dieser Tasche
  - `geometry.test.ts`:
    - `inKitchen`, `inD` (Randfälle direkt auf der Linie bzw. dem Kreis)
    - `placementFree` lehnt Überlappung und Platz außerhalb ab
    - `clearPath` mit Hindernis im Korridor bzw. knapp daneben
    - `snookered`: freie Sicht → false; eine Kugel verdeckt beide Ränder → true; eine Kugel verdeckt nur einen Rand → false
    - `Wiedereinsetzen bei belegtem Spot`: Pink auf eigenem Spot, Pink belegt → Schwarz-Spot, alle belegt → Achse Richtung +x, auch die belegt → Richtung −x
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.** `pocket`-Index im `pocket`-Ereignis, JSDoc dazu. Spots nach `spots.ts`, `racks.ts` nutzt sie.
- [ ] **Step 4:** Tests, Typecheck, `npm run e2e:determinism` → Hash unverändert `baa02a3630e9fe4c`.
- [ ] **Step 5: Commit** `feat(rules): shot facts, spots and rules geometry`

### Task 2: 8-Ball (WPA)

**Files:**
- Create: `shared/rules/eightball.ts`
- Test: `tests/rules/eightball.test.ts`

**Interfaces:**
- Produces:
  - `type Group = 'solids' | 'stripes'`
  - `type EightState = { kind: '8ball'; turn: Player; phase: 'break' | 'open' | 'groups' | 'decision' | 'over'; groups: [Group | null, Group | null]; ballInHand: 'none' | 'kitchen' | 'anywhere'; winner: Player | null; options: EightOption[] }`
  - `type EightOption = 'acceptTable' | 'reBreakSelf' | 'reBreakOpponent' | 'spotEightAndShoot' | 'reRack' | 'bihKitchen'`
  - `type EightShot = { call?: number /* Taschenindex, nötig wenn die 8 gespielt wird */ }`
  - `type Verdict<S> = { state: S; foul: FoulCode | null; continues: boolean; placements: Placement[]; notes: NoteCode[] }` (in `types.ts`); `NoteCode = 'groupAssigned' | 'legalBreak' | 'illegalBreak' | 'eightOnBreak' | 'won' | 'lost' | 'frameOver' | 'respottedBlack' | 'freeBall' | 'miss' | 'threeMissWarning'`
  - `newEight(first: Player): EightState`
  - `judgeEight(s: EightState, f: ShotFacts, shot: EightShot, ctx: { before: World; after: World }): Verdict<EightState>`
  - `decideEight(s: EightState, o: EightOption): EightState`
- Regeln (WPA, in dieser Fassung verbindlich):
  - **Break:**
    - Legal = mindestens eine Objektkugel gelocht oder `railBallsOnBreak ≥ 4`.
    - Illegaler Break (kein Foul): `phase: 'decision'` für den Gegner mit `acceptTable | reBreakSelf | reBreakOpponent`.
    - Scratch auf dem legalen Break: Foul, Gegner bekommt `ballInHand: 'kitchen'`, gelochte Kugeln bleiben gelocht, Tisch offen.
    - 8 auf dem Break ohne Foul: Der Stoßende wählt `spotEightAndShoot | reRack`. Die 8 gilt als gefallen, der Stoß zählt als legal.
    - 8 auf dem Break mit Scratch: Der Gegner wählt `reRack | spotEightAndShoot` und spielt mit `ballInHand: 'kitchen'`.
    - Objektkugel auf dem Break vom Tisch: Foul. Der Gegner wählt `acceptTable | bihKitchen`. Vom Tisch gesprungene Kugeln bleiben draußen, außer der 8 (die wird auf den Fußpunkt gesetzt, mit `respotColour`-Logik auf der Längsachse).
  - **Offener Tisch:** Die 8 darf nicht als erste Kugel berührt werden (`wrongBallFirst`). Die Gruppe bestimmt die erste in diesem Stoß legal gelochte Objektkugel (Reihenfolge der `pocket`-Ereignisse). Der Spieler bekommt diese Gruppe, der Gegner die andere (`groupAssigned`).
  - **Fouls** (danach Gegner `ballInHand: 'anywhere'`, außer beim Break):
    - `cueBallPotted`
    - `cueBallOffTable`
    - `noBallHit`
    - `wrongBallFirst`: nicht die eigene Gruppe, oder die 8, bevor die eigene Gruppe abgeräumt ist; bei Gleichstand zählt, wenn eine der Kugeln aus `firstHitTie` legal ist
    - `noRailAfterContact`
    - `objectBallOffTable`: Kugel bleibt draußen, außer der 8
    - `kitchenViolation`: bei `ballInHand: 'kitchen'` war die erste berührte Kugel vor dem Stoß selbst in der Kitchen (`x < −L/4`)
  - **Verlust:** die 8 gelocht bei einem Foul (`eightOnFoul`), in einer anderen Tasche als angesagt (`eightWrongPocket`), bevor die eigene Gruppe abgeräumt ist (`eightEarly`), oder die 8 vom Tisch.
  - **Sieg:** die 8 legal in der angesagten Tasche, nachdem die eigene Gruppe abgeräumt ist (`won`).
  - **Weiter am Tisch:** kein Foul und mindestens eine Kugel der eigenen Gruppe gelocht (am offenen Tisch: irgendeine Objektkugel außer der 8).
  - Ein eingelochter Spielball wird von der Spielschicht wieder eingesetzt, nicht von den Regeln.

- [ ] **Step 1: Failing tests** (`eightball.test.ts`, mit handgebauten `ShotFacts` und kleinen Welten):
  - jeder Punkt der Regelliste als eigener Test, mit Namen nach der Regel (z. B. `legaler Break durch vier Banden`, `Scratch mit Kugel`, `8 auf dem Break: Optionen`, `Gruppenwahl offener Tisch`, `8 zu früh verliert`, `8 in falsche Tasche verliert`, `Sieg mit angesagter 8`, `Kitchen-Verstoß`, `gleichzeitige Berührung zählt zugunsten`)
  - `decideEight` für jede Option: Ergebniszustand (`turn`, `phase`, `ballInHand`)
  - `nach Spielende`: `judgeEight` auf `phase: 'over'` wirft
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4: Tests + Typecheck grün.**
- [ ] **Step 5: Commit** `feat(rules): eight-ball (WPA)`

### Task 3: Snooker (WPBSA)

**Files:**
- Create: `shared/rules/snooker.ts`
- Test: `tests/rules/snooker.test.ts`

**Interfaces:**
- Produces:
  - `type SnookerState = { kind: 'snooker'; turn: Player; scores: [number, number]; breakPoints: number; on: 'red' | 'colour' | 16 | 17 | 18 | 19 | 20 | 21; phase: 'play' | 'decision' | 'respottedBlack' | 'over'; ballInHand: 'none' | 'd'; freeBall: boolean; misses: [number, number]; options: SnookerOption[]; seed: number; winner: Player | null }`
  - `type SnookerOption = 'playOn' | 'putBack' | 'replace' | 'freeBall'`
  - `type SnookerShot = { nominate?: number /* Farb-id, wenn Farbe on bzw. Free Ball */ }`
  - `newSnooker(first: Player, seed: number): SnookerState`
  - `judgeSnooker(s, f, shot, ctx: { before: World; after: World }): Verdict<SnookerState>`
  - `decideSnooker(s, o): SnookerState`
  - `pointsRemaining(s, after: World): number`
- Regeln (WPBSA, in dieser Fassung verbindlich):
  - Werte: Rot 1, Gelb 2, Grün 3, Braun 4, Blau 5, Pink 6, Schwarz 7.
  - **Ball on:**
    - Liegen Rote auf dem Tisch, gilt im Wechsel Rot, dann eine Farbe.
    - Ist die Farbe nicht angesagt (`nominate` fehlt), gilt die zuerst berührte Farbe als angesagt (vereinfachte Ansage).
    - Nach der letzten Roten noch eine Farbe, danach die Farben in Reihenfolge Gelb → Schwarz.
  - **Punkte:** Rote zählen je 1 (mehrere Rote in einem Stoß zählen alle). Eine legal gelochte Farbe zählt ihren Wert.
  - **Wiedereinsetzen:** Farben werden wiedereingesetzt, solange Rote auf dem Tisch liegen oder die Farbe nicht die gerade „on“ war (`respotColour`). In der Farbsequenz bleibt eine legal gelochte Farbe draußen. Rote werden nie wiedereingesetzt.
  - **Fouls:**
    - Punkte an den Gegner: max(4, Wert der Kugel on, Wert der falsch zuerst berührten oder falsch gelochten Kugeln).
    - Danach wählt der Gegner `playOn | putBack`.
    - Bei einem Miss zusätzlich `replace`: die Lage vor dem Stoß wiederherstellen, und der Verursacher spielt erneut.
    - Spielball gelocht → `ballInHand: 'd'`.
  - **Foul and a Miss** (vereinfacht): Ein Miss wird gegeben, wenn keine Kugel on zuerst getroffen wurde und **nicht** gilt:
    - Der Spieler braucht Snooker, d. h. `pointsRemaining < Rückstand`.
    - Oder nur noch Schwarz liegt auf dem Tisch.

    Hatte der Spieler vor dem Stoß freie Sicht auf eine Kugel on (`!snookered(before, on)`), zählt der Miss in `misses[turn]`. Beim dritten Miss in Folge mit freier Sicht verliert er den Frame. Beim zweiten gibt es `threeMissWarning`.
  - **Free Ball:** Nach einem Foul darf der Gegner, wenn er auf alle Kugeln on gesnookert ist, `freeBall` wählen. Danach gilt die angesagte Kugel als Kugel on, mit dem Wert der eigentlichen Kugel on. Wird sie gelocht, wird sie wiedereingesetzt (außer es ist eine Rote, solange Rote on sind, dann zählt sie 1 und wird **nicht** eingesetzt).
  - **Sprung:** `cueLandedBeforeContact` → Foul `jumpShot`.
  - **Frame-Ende:** Wird der letzte Schwarze gelocht oder entsteht ein Foul auf den letzten Schwarzen, endet der Frame.
    - Steht es dann unentschieden: `phase: 'respottedBlack'`, Schwarz auf seinen Spot, `ballInHand: 'd'`. Wer beginnt, entscheidet `rng(seed)`.
    - Danach beendet das erste Lochen oder das erste Foul den Frame.
  - **Sieger:** die höhere Punktzahl bei `over`.

- [ ] **Step 1: Failing tests** (`snooker.test.ts`): je Regelpunkt ein Test, u. a.
  - `Rot dann Farbe`, `mehrere Rote zählen`
  - `Farbe wird wiedereingesetzt`, `Farbsequenz: Farbe bleibt draußen`
  - `Foulwert mindestens 4`, `Foulwert Schwarz 7`, `Spielball mit Farbe gelocht`
  - `Miss mit freier Sicht → replace angeboten`, `kein Miss wenn Snooker benötigt`, `dritter Miss verliert den Frame`
  - `Free Ball nur wenn gesnookert`, `Free Ball zählt als Kugel on`
  - `Sprungstoß ist Foul`
  - `Gleichstand → Re-spotted Black`, `Re-spotted Black: erstes Lochen entscheidet`
  - `nach Frame-Ende kein Stoß`
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4: Tests + Typecheck grün.**
- [ ] **Step 5: Commit** `feat(rules): snooker (WPBSA)`

### Task 4: Spielschicht

**Files:**
- Create: `shared/game/game.ts`, `shared/game/index.ts`
- Test: `tests/game/game.test.ts`

**Interfaces:**
- Consumes: `strikeCue`, `simulate`, `respotCue`, `hashWorld`, `factsFrom`, `judgeEight`, `decideEight`, `judgeSnooker`, `decideSnooker`, `placementFree`, `inKitchen`, `inD`, `rackPool`, `rackSnooker`, `makeTable`, `rng`.
- Produces:
  - `type GameKind = '8ball' | 'snooker'`
  - `type Game = { kind; world: World; rules: EightState | SnookerState; seed: number; shotNo: number; before: World | null /* Lage vor dem letzten Stoß, für replace */ }`
  - `newGame(kind: GameKind, seed: number, first: Player): Game` (Racks mit `rng(seed)`, Pool-Jitter wie im Bench)
  - `type PlayInput = { shot: Shot; place?: Vec2; call?: number; nominate?: number }`
  - `type PlayResult = { ok: true; events: SimEvent[]; verdict: Verdict<…>; frames?: … } | { ok: false; reason: 'gameOver' | 'decisionPending' | 'placementRequired' | 'placementInvalid' | 'callRequired' }`
  - `play(g: Game, input: PlayInput, onFrame?: (t: number, w: World) => void): PlayResult`
    1. Prüfen: `phase` erlaubt einen Stoß. Ball in Hand verlangt `place`, gültig je Zone (`anywhere`/`kitchen`/`d`) und `placementFree`. Bei 8-Ball und eigener Gruppe abgeräumt oder offenem Spiel auf die 8 gilt `call` als Pflicht, sobald die 8 die Kugel on ist.
    2. Lage sichern (`before` = tiefe Kopie).
    3. `strikeCue`, `simulate`, `factsFrom`.
    4. Regeln anwenden. Platzierungen und Wiedereinsetzen setzen (`respotCue` bzw. Ball in Hand erst beim nächsten `play`).
    5. Zustand fortschreiben.
  - `decide(g: Game, o: EightOption | SnookerOption): void`: Optionen mit Weltänderung erledigt die Spielschicht. `reRack` legt neu auf, `replace` stellt `before` wieder her, `spotEightAndShoot` setzt die 8.
  - `gameHash(g: Game): string` = `hashWorld` + kanonisch serialisierter Regelzustand (für den Online-Abgleich in Schritt 7)
- Ball in Hand beim Snooker heißt immer „im D“. Beim 8-Ball folgt die Zone aus dem Zustand.

- [ ] **Step 1: Failing tests** (`game.test.ts`, echte Simulation):
  - `8-Ball-Break ist legal oder bietet Optionen`: `newGame('8ball', 1, 0)`, kräftiger mittiger Break → `ok`, Phase nach Regel.
  - `ungültige Platzierung`: Ball in Hand auf belegtem Platz bzw. außerhalb von Kitchen/D → `placementInvalid`.
  - `fehlende Ansage der 8` → `callRequired`.
  - `replace stellt die Lage wieder her`: Snooker-Miss provozieren (Stoß ins Leere) → `decide('replace')` → `hashWorld` = Lage vor dem Stoß.
  - `nach Spielende kein Stoß`: Spiel auf `over` setzen → `gameOver`.
  - `geskriptete Partie 8-Ball`: Die Testhilfe setzt Kugeln gezielt vor Taschen (direkt in `world`) und spielt gerade Stöße, bis eine Seite die 8 versenkt → Sieger gesetzt. Läuft zweimal, beide Male mit identischem `gameHash`.
  - `geskriptete Partie Snooker`: Rot-Farbe-Folgen, bis der Frame endet → Punkte entsprechen der Summe der gelochten Kugeln.
- [ ] **Step 2: FAIL bestätigen.**
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4:** Alle Tests, Typecheck, `npm run e2e:determinism` (Hash `baa02a3630e9fe4c` unverändert). In `CLAUDE.md` die Regeln für `shared/rules`/`shared/game` und die bewussten Vereinfachungen eintragen: Farbe zuerst berührt gilt als angesagt; Miss vereinfacht; Sprungstöße beim Snooker immer Foul; vom Tisch gesprungene Objektkugeln bleiben beim 8-Ball draußen, außer der 8.
- [ ] **Step 5: Commit + Push** `feat(game): game layer for eight-ball and snooker`

## Abschluss von Schritt 3

- `npm test`, `npm run typecheck`, `npm run e2e:determinism` grün.
- Nächster Schritt: Szene und Grafik (Schritt 4). Der Client nutzt `newGame`/`play`/`decide` und `onFrame` (inklusive `z` der Kugeln).
