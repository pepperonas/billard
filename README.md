# Billard

8-Ball und Snooker im Browser: eigene, deterministische Billard-Physik, Regeln nach WPA und WPBSA und eine Three.js-Szene in einem dunklen Club. Geplant ist die Veröffentlichung unter `billard.celox.io`, noch ist das Spiel aber nicht ausgerollt.

![Pool im dunklen Club](docs/screenshots/pool-film-ultra.png)

| | |
|---|---|
| ![Snooker](docs/screenshots/snooker-film.png) | ![Dreieck aus der Nähe](docs/screenshots/pool-rack.png) |

## Stand

| Schritt | Inhalt | Status |
|---|---|---|
| 1 | Physikkern: Gleiten, Rollen, Kugel-Kugel mit Throw, Banden, Taschen, Ereignisse, Prüfsumme | fertig |
| 2 | Queue-Stoß (Effet, Squirt, Massé, Sprung, Fehlstoß), Flugphase, Bande nach Mathavan | fertig |
| 3 | Regeln 8-Ball (WPA) und Snooker (WPBSA), Spielschicht `newGame`/`play`/`decide` | fertig |
| 4 | Szene „dunkler Club“, Tische, Kugeln, Licht, Nachbearbeitung, Qualitätsstufen, Kameras | fertig |
| 5 | Bedienung, Hilfslinien, Oberfläche, Ton, Kamera im Spielablauf | offen |
| 6 | Computergegner in vier Stärken | offen |
| 7 | Online-Duell mit Raumcode, Server rechnet nach | offen |
| 8 | PWA, Handy-Leistung, Deploy auf billard.celox.io | offen |

Gestoßen wird vorerst nur über einen vorläufigen Sandkasten: am Spielball ziehen und loslassen, mit `C` die Kamera wechseln. Die richtige Bedienung kommt in Schritt 5.

## Starten

```bash
npm install
npm run dev        # Spiel im Browser, z. B. http://localhost:5173/?table=snooker
```

Nützliche URL-Parameter: `table=pool|snooker`, `q=low|medium|high|ultra` (fest statt automatisch), `cam=aim|top|tv`, `demo=break`.

## Prüfen

```bash
npm test                  # Vitest: Physik, Regeln, Spielschicht, Client-Logik
npm run typecheck
npm run e2e:determinism   # Node und Chromium rechnen bitgleich
npm run e2e               # Browser-Prüfungen; --counter beweist, dass jede Prüfung anschlägt
npm run shots             # Screenshots nach temp/shots/
npm run perf              # Bildrate je Qualitätsstufe
```

## Aufbau

- `shared/sim` – Physik ohne DOM und ohne Zufall, nur `+ − × ÷` und `sqrt`, damit Browser und Server bitgleich rechnen
- `shared/rules` – 8-Ball und Snooker als reine Funktionen über die Ereignisliste eines Stoßes
- `shared/game` – Spielschicht für Client, KI und Server; fehlerhafte Eingaben werden mit Grund abgewiesen
- `client/` – Vite + Three.js: Tisch, Kugeln, Licht, Nachbearbeitung, Kameras
- `docs/superpowers/` – Design, Pläne je Schritt und die dabei getroffenen Entscheidungen

Regeln für die Entwicklung, Messwerte und Prüfsummen stehen in `CLAUDE.md`.

## Lizenzen

Code: privat. Texturen und HDRI sind CC0 von Poly Haven, die Liste steht in `client/public/assets/LICENSES.md`.
