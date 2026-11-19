# Billard: Pool + Snooker im Browser, AAA-Optik, billard.celox.io

## Context
Der Nutzer wünscht sich ein Billardspiel, das sich möglichst echt anfühlt, Spaß macht und wie ein AAA-Titel aussieht. Es soll im Browser laufen und auf dem VPS bereitstehen. Entschieden ist:
- Varianten: **8-Ball-Pool und Snooker**, gemeinsame Physik- und Grafik-Engine, zwei Regelwerke und Tische.
- Gegner: **KI in mehreren Stärken, zu zweit an einem Gerät und online per Raumcode**.
- Technik: **Three.js (WebGL2) mit eigener, deterministischer Billard-Physik** (Ansatz A).
- Adresse: **billard.celox.io**.

`/Users/martin/claude/pool` ist leer. Aufbau, Werkzeuge und Deploy-Weg übernehmen wir von **Netzroller** (`/Users/martin/claude/world-of-tennis`): Vite + TS + Three.js, `shared/` ohne DOM, `Date` und `Math.random`, festes Zeitraster, Vitest, playwright-core-E2E, ein Node-Prozess für Spiel und WebSocket-Server, `deploy/deploy.sh` + systemd-Unit + nginx-vHost mit Wildcard-Zertifikat.

## Ziele / Nicht-Ziele / Anti-Ziele
- **Ziele:** Die Kugeln verhalten sich glaubwürdig (Gleiten → Rollen, Effet, Massé light, Bandenverhalten, Throw). Das Spiel sieht fotoreal aus (Tuch, lackiertes Holz, Messing, spiegelnde Phenolharz-Kugeln, Raumlicht). Die Steuerung fühlt sich gut an (Zielen, Stoßstärke ziehen, Effet-Punkt auf dem Spielball). Snooker- und 8-Ball-Regeln (WPA bzw. WPBSA) sind vollständig. Die KI ist glaubwürdig, das Online-Duell stabil. Das Spiel läuft am Desktop mit 60 fps und auf einem Mittelklasse-Handy flüssig.
- **Nicht-Ziele:** Konten, Ranglisten und Turniere (vorerst), 9-Ball und Karambolage, Matchmaking ohne Raumcode, Ingame-Shop.
- **Anti-Ziele:** Physik, die „spielig“ statt billardig wirkt, Online-Partien, die auseinanderlaufen, ein Download über ca. 15 MB beim ersten Laden, und Markennamen oder Grafiken echter Hersteller oder Turniere.

## Architektur (übernommen von Netzroller)
```
pool/
  shared/            # render-frei, deterministisch, läuft in Browser + Node
    sim/             # physics.ts, contact.ts (Kugel-Kugel, Bande, Tasche), events.ts, table.ts (Geometrie je Variante)
    rules/           # eightball.ts, snooker.ts  (rein: Zustand + Ereignisliste → Ergebnis/Foul/Punkte/wer dran)
    ai/              # shot-search.ts (Kandidaten + Simulation + Bewertung), Stärken = Rauschen auf Winkel/Kraft/Effet
    net/             # protocol.ts (Raum, Stoß {aim, power, spinX, spinY, elevation, ballInHand?}, Zustands-Hash)
    rng.ts, meta.ts
  client/src/        # Three.js-Szene, Kamera, Eingabe (Maus/Touch/Gamepad), UI, Audio, Einstellungen, PWA
  server/            # ws-Räume, autoritative Nachrechnung jedes Stoßes, Zeitlimit, Reconnect
  tests/  e2e/  deploy/  docs/superpowers/{specs,plans}/
```

### Physik (`shared/sim`)
- SI-Einheiten, Kugeln: Pool 57,15 mm/170 g, Snooker 52,5 mm/142 g. Tische: 9-Fuß-Pool und 12-Fuß-Snooker, Taschengeometrie (Schnabel, Kehle, Fallkante) je Variante.
- **Integrator mit festem Schritt** (`DT = 1/1000`, Substeps bei schnellen Kugeln). Zustand je Kugel: Position, v, ω. Die Phasen Gleiten, Rollen, Drehen und Ruhe folgen dem Standardmodell (Gleitreibung μs≈0,2, Rollreibung μr≈0,01, Drehreibung). Darauf aufbauend vereinfachtes Kurvenlaufen über die Kopplung der vertikalen Spinachse.
- **Kugel-Kugel:** Impuls mit Restitution e≈0,95 und Tangentialreibung → Throw (cut-induced + spin-induced).
- **Bande:** Modell nach Han (2005) bzw. Mathavan, mit Kontakthöhe über dem Kugelmittelpunkt, Restitution und Reibung. So entstehen echte Laufwinkel mit Effet.
- **Queue-Stoß:** Treffpunkt (a, b) und Erhöhung ergeben v und ω. Dazu kommen Squirt (Ablenkung bei seitlichem Effet) und ein Kicks-/Miscue-Limit bei zu weit außen getroffenem Ball.
- Taschen: Fang über die Geometrie der Fallkante sowie Abprallen an den Schnäbeln (Kanten-Kontakte als Zylinder).
- Ausgabe: Ereignisliste (erste Berührung, Bandenkontakte, gelochte Kugeln, Sprung vom Tisch). Diese Liste ist die einzige Schnittstelle zu den Regeln.
- **Determinismus:** nur `+ - * /` und `Math.sqrt` im Kern (keine trig in heißen Pfaden, eigene Tabellen/Polynome wo nötig). Ein Test vergleicht den Zustands-Hash zwischen Node und Chromium.

### Regeln (`shared/rules`)
- 8-Ball (WPA): Break-Regeln, offene Partie, Gruppenwahl, Ball in Hand nach Foul, Ansagen der 8 per Klick auf die Tasche, Sieg und Niederlage.
- Snooker (WPBSA): Rot und Farbe im Wechsel, Farben in Reihenfolge, Farben nachlegen inkl. Spot-Belegung, Foulwerte (min. 4), „Foul and a Miss“ (vereinfacht), Free Ball, Re-spotted Black, Frame und Break-Anzeige.

### KI (`shared/ai`)
Für jede Zielkugel und jede Tasche erzeugt die KI Kandidatenstöße (direkt, Bande, Sicherheit) und simuliert sie mit der echten Physik. Bewertet werden Erfolg, Stellung des Spielballs für den nächsten Stoß und Risiko. Die Stärken (Anfänger bis Profi) entstehen über das Rauschen auf Winkel, Kraft und Effet und über die Suchtiefe, nicht über gewürfelte Ergebnisse. Die Suche läuft in einem Web Worker, die Denkzeit ist begrenzt.

### Grafik (`client`), Zielbild AAA
- `WebGLRenderer` mit physikalisch korrektem Licht, ACES-Tonemapping und sRGB. HDRI-Umgebung (Poly Haven, CC0, verkleinert auf 1k oder 2k als `.hdr`/KTX2).
- Tisch prozedural modelliert: Rahmen aus lackiertem Holz (Clearcoat), Messingecken, Tuch mit Faser-Normal-Map, Sheen-Material und leichter Abnutzung beim Break. Taschen mit Lederoptik und Netz bzw. Rinne.
- Kugeln: `MeshPhysicalMaterial` mit Clearcoat, Nummern- und Streifentexturen werden zur Laufzeit per Canvas erzeugt, Snooker-Kugeln einfarbig. Die Rotation stammt aus ω, damit Effet und Rollen sichtbar sind.
- Licht: Tischlampe als RectAreaLight bzw. Spot mit weichen Schatten (PCSS oder Kontaktschatten unter jeder Kugel), Raum in gedämpftem Licht (Club-Atmosphäre, Bar im Hintergrund unscharf).
- Nachbearbeitung (pmndrs `postprocessing`): SSAO/N8AO, Bloom auf den Glanzpunkten, Tiefenunschärfe in der Zuschauerkamera, SMAA, Vignette.
- Kameras: Ansicht von oben, Kamera hinter dem Queue beim Zielen (mit Zoom), danach eine Verfolgungs- bzw. TV-Kamera. Bei knappen Stößen Zeitlupe und Wiederholung des letzten Stoßes.
- Hilfslinien je Stufe (aus, nur Stoßlinie, Ghost Ball mit Abprall-Linie).
- **Qualitätsstufen** (Niedrig/Mittel/Hoch/Ultra) mit Automatik nach gemessener Bildrate; auf dem Handy ohne SSAO und Tiefenunschärfe, mit kleineren Schatten.

### Bedienung und UI
- Maus und Touch: Mit Ziehen um den Spielball zielen, Feinzielen mit gedrückter Umschalttaste bzw. Zwei-Finger-Geste. Kraft per Rückzieh-Geste (Queue folgt) oder Leiste. Effet-Scheibe für den Treffpunkt. Gamepad wird unterstützt.
- Menü: Variante, Gegner (KI-Stufe, lokal, online mit Raumcode und Link), Einstellungen (Grafik, Ton, Hilfslinien, Sprache DE/EN).
- Ton: Samples (CC0) für Kugel-Kugel, Bande, Tasche und Queue, Lautstärke nach Aufprallimpuls, dazu Raumhall und leise Clubatmosphäre.
- PWA (offline gegen KI spielbar), Service-Worker-Cache versioniert.

### Online (`server` + `shared/net`)
- Der WebSocket-Server stellt Räume mit Code bereit (wie Netzroller `rooms.ts`). Der aktive Spieler sendet den Stoß, der Server simuliert ihn mit dem gemeinsamen Kern, wendet die Regeln an und schickt Stoß, Ergebnis und Zustands-Hash an beide Spieler. Die Clients spielen die Animation lokal deterministisch ab und prüfen den Hash. Bei Abweichung übernehmen sie den Zustand des Servers.
- Zeitlimit pro Stoß, Reconnect mit Token, Raum verfällt nach Inaktivität. Kein Speicher auf der Platte.

### Deploy
- systemd `billard` (Nutzer `billard`, `127.0.0.1:4279` — frei laut `ss` am 2026-11-19, Sandbox, MemoryMax 512M), Node 20 (VPS).
- nginx-vHost `billard.celox.io` mit Wildcard-Zertifikat (kein DNS, kein certbot), `/ws` mit Upgrade und `proxy_read_timeout 3600s`, gehashte Assets 1 Jahr immutable, HTML no-cache, Header-Snippet. ⚠️ nginx 1.24 → `listen 443 ssl http2;`.
- `deploy/deploy.sh [setup]` nach Netzroller-Muster (nur sauberer Git-Stand). Privates Repo `pepperonas/billard`.
- Danach Einträge in Projekt-Index (`/Users/martin/claude/CLAUDE.md`) und VPS-Tabelle (`/Users/martin/CLAUDE.md`).

## Wiederverwendung aus Netzroller
`server/rooms.ts`, `send.ts` und `address.ts` (Raumcodes, Senden, IP hinter Proxy), `shared/rng.ts`, die Konfiguration von Vite und Vitest, `e2e/run.mjs` (playwright-core-Läufer), `deploy/*` als Vorlage, Einstellungen, Tastenbelegung, Menü-Fokus-Regeln und das PWA-Gerüst. Vor dem Kopieren jeweils lesen und anpassen.

## Schritte (je Schritt ein eigener Plan unter `docs/superpowers/plans/`)
1. **Gerüst + Physikkern:** Ruhe, Gleiten und Rollen, Kugel-Kugel, Bande, Taschen. Tests prüfen gegen analytische Werte (Übergang Gleiten→Rollen bei 5/7 v₀, 30°-Regel und Throw-Winkel im Rahmen der Literatur) und den Determinismus zwischen Node und Chromium.
2. **Queue-Stoß:** Effet, Squirt, Miscue, Kurvenlauf, Massé light. Testfälle: Nachläufer, Rückläufer und Stopp.
3. **Regeln 8-Ball und Snooker** als reine Funktionen über Ereignislisten, mit umfangreichen Regeltests.
4. **Szene + Grafik:** Tisch, Material, Licht, Postprocessing und Qualitätsstufen. Sichtprüfung über Screenshots.
5. **Bedienung, Kameras, Hilfslinien, UI, Ton, DE/EN.**
6. **KI** im Worker mit vier Stufen. Ein Balance-Test prüft, dass die Stufen geordnet sind.
7. **Online-Duell:** Server, Raumcodes, Hash-Prüfung, Reconnect.
8. **PWA, Leistung auf dem Handy, Deploy auf billard.celox.io, Doku** (README, CLAUDE.md).

## Verifikation
- `npm test` (Vitest): Physik-Referenzwerte, Determinismus (Hash nach 1000 Zufallsstößen, gleicher Seed in Node und Chromium), Regelsuiten, KI-Ordnung, echter Server mit echten WebSockets (wie Netzroller). Jeder neue Pin wird einmal mutationsgeprüft.
- `npm run e2e` (playwright-core): Partie starten, Stoß ausführen, Kugel fällt, Foul wird erkannt; Online-Duell mit zwei Browserkontexten bis zum Frame-Ende; Konsole ohne Fehler; 390-px-Ansicht ohne horizontalen Überlauf.
- Leistung: fps-Messung in Chromium auf Hoch und auf Niedrig mit 4-facher CPU-Drosselung. Die Grafik wird anhand von Screenshots in mehreren Kameraeinstellungen begutachtet.
- Live: `curl -sI https://billard.celox.io` (200, Header), WebSocket-Handshake über `/ws`, eine Online-Partie zwischen Mac und Handy.

## Nach Freigabe als Erstes
Repo anlegen, dieses Design als `docs/superpowers/specs/2026-11-19-billard-design.md` committen, dann über `superpowers:writing-plans` den Plan für Schritt 1 schreiben.
