# Billard

8-Ball und Snooker im Browser: eigene, deterministische Billard-Physik, Regeln nach WPA und WPBSA und eine Three.js-Szene in einem dunklen Club. Live unter **https://billard.celox.io** – gegen den Computer, zu zweit an einem Gerät oder online mit Raumcode. Lässt sich als App installieren und läuft offline gegen den Computer.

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
| 5 | Bedienung, Hilfslinien, Oberfläche, Ton, Kamera im Spielablauf | fertig |
| 6 | Computergegner in vier Stärken | fertig |
| 7 | Online-Duell mit Raumcode, Server rechnet nach | fertig |
| 8 | PWA, Handy-Leistung, Deploy auf billard.celox.io | fertig (live seit 2026-11-23) |

## Starten

```bash
npm install
npm run dev        # Spiel im Browser, z. B. http://localhost:5173/?table=snooker
```

Fürs Online-Spiel braucht es den Server, der das gebaute Spiel und die Räume ausliefert:

```bash
npm run server     # baut Spiel und Server, dann http://127.0.0.1:4279/
```

Spiel und Server tragen dieselbe Version (Git-Stand plus Prüfsumme des Codes); ein Browser mit anderer Version wird zum Neuladen aufgefordert. Wer online aus `npm run dev` heraus spielen will (Version `dev`), baut den Server mit `BILLARD_BUILD=dev npm run build:server` und startet ihn mit `node dist-server/index.js`.

Ohne Parameter öffnet das Startmenü (Spiel, Modus, Stärke, Namen). Nützliche URL-Parameter: `table=pool|snooker` (startet sofort zu zweit), `ai=0|1|2|3` (dazu: Spieler 2 ist der Computer in dieser Stärke), `q=low|medium|high|ultra` (fest statt automatisch), `cam=aim|top|tv`, `demo=break`.

## Bedienung

**Gegner wählen**
- Im Startmenü unter „Modus“: „Zu zweit“ (abwechselnd am selben Gerät), „Gegen Computer“ oder „Training“.
- Gegen den Computer wählt „Stärke“ zwischen Anfänger, Amateur, Fortgeschritten und Profi. Der Anfänger verfehlt oft und spielt ohne Plan, der Amateur trifft die einfachen Bälle und kennt Sicherheitsstöße, der Fortgeschrittene achtet auf die Lage des Spielballs, der Profi trifft fast alles und denkt einen Stoß voraus. Menü und Stärke merkt sich das Spiel.
- Man selbst ist Spieler 1 und stößt im ersten Spiel an, „Nochmal“ wechselt den Anstoß. Während der Computer am Stoß ist, steht „Computer denkt …“ über dem Tisch und der Tisch nimmt keine Eingabe an; das Pausenmenü hält ihn an.

**Online spielen**
- Startmenü → Modus „Online“ → „Raum erstellen“ (Spiel vorher wählen). Es erscheint ein Raumcode aus sechs Zeichen und ein Link; „Link kopieren“ legt ihn in die Zwischenablage. Der Link öffnet beim Gegner das Menü auf „Beitreten“ mit dem Code; man kann den Code auch selbst unter „Beitreten“ eintippen.
- Sobald beide im Raum sind, beginnt das Spiel; wer den Raum erstellt hat, stößt an. Ist der Gegner am Stoß, steht „<Name> ist am Zug“ über dem Tisch und der Tisch nimmt keine Eingabe an.
- Stoßuhr: 60 Sekunden je Stoß, 30 je Entscheidung, sichtbar unter der Anzeigetafel, ab 10 Sekunden als „Noch 10 s“. Läuft sie ab, stößt der Server einen einfachen Stoß für den Spieler; nach dreimal in Folge hat dieser aufgegeben.
- Verbindung weg: der Raum wartet 60 Sekunden („<Name> ist weg – wartet noch 45 s“), die Uhr des Weggegangenen steht so lange. Neu laden im selben Tab bringt einen auf den eigenen Platz zurück, mit vollständiger Ablage der versenkten Kugeln (der Server merkt sich, wer was versenkt hat). Nach 60 Sekunden hat der Weggebliebene aufgegeben.
- Browser und Server müssen dieselbe Version haben: Ist das Spiel neuer geworden, erscheint „Neue Version – bitte neu laden“ mit einem Knopf, statt mit unterschiedlichen Regeln oder Physik weiterzuspielen. Während eines Updates kann kurz „Server wird gerade aktualisiert – gleich nochmal versuchen“ stehen; der Browser versucht es nach drei Sekunden von selbst noch einmal.
- Am Ende: „Nochmal“ fragt den Gegner nach einem weiteren Spiel (es beginnt, wenn beide wollen, mit gewechseltem Anstoß); „Menü“ verlässt den Raum. Während eines laufenden Spiels heißt das Verlassen Aufgeben.
- Der Server rechnet jeden Stoß nach; weicht das Bild im Browser ab, übernimmt der Browser den Stand des Servers.
- Ein Raum, dem niemand beitritt, verfällt nach 5 Minuten; ein beendetes Spiel nach 5 Minuten, ein Raum ohne Bewegung nach 10.

**Zielen und Stoßen**
- Zielen: übers Tuch ziehen (Maus) oder wischen (Touch). In der Zielkamera dreht seitliches Ziehen die Queue, in den Übersichtskameras dreht sie sich um den Spielball. Umschalttaste oder zwei Finger: fein.
- Stoßen: auf dem Spielball (oder der Queue) drücken, zurückziehen und loslassen. Die Kraft folgt allein der Länge des Auszugs; zurückschieben unter die Mindestlänge bricht ab.
- Effet und Erhöhung: Scheibe und Schieber unten rechts (Erhöhung bis 71°). Liegt eine Kugel oder die Bande im Weg, hebt das Spiel die Queue selbst so weit an, dass sie darüber passt.
- Zurücksetzen: der runde ↺-Knopf oben links an Scheibe und Schieber, die Taste `0` oder am Gamepad der rechte Stick gedrückt (R3) setzt Effet auf die Mitte und die Erhöhung auf 5°. Das geht nur beim Zielen: Taste, Gamepad und Knopf gleichermaßen; solange nicht gezielt werden kann (Stoß läuft, Kugel in der Hand, Gegner oder Computer am Zug, Dialog offen), ist der Knopf mit dem ganzen Feld ausgeblendet. Mit dem Schieber im Fokus gehen `↑`/`↓` vom eigenen Wunschwert aus, nicht von der angehobenen Anzeige.
- Die Anzeige am Schieber zeigt immer die Erhöhung, mit der gestoßen wird. Hebt die Bande die Queue an, merkt sich das Spiel den eigenen Wunschwert und gibt ihn zurück, sobald die Queue wieder frei liegt; ↑/↓ verändern diesen Wunschwert.
- Zu zweit am selben Gerät behält jeder Spieler sein eigenes Effet und seine eigene Erhöhung. Der Computer (und online der Gegner) stößt mit eigenen Werten und verändert die eigenen nicht. Ein neues Spiel beginnt mit den Grundwerten.
- Zielhilfe: `G` schaltet Linie → Geisterkugel → aus (auch in den Einstellungen).
- Der Hinweis zum Zielen steht auf dem Handy nur, bis man zweimal gestoßen hat (das Gerät merkt es sich), am Rechner als kurze Zeile unten links. Alles Weitere steht im Pausenmenü unter „Bedienung“.

**Kamera**
- `C` oder der Kamera-Knopf wechselt Zielen → Oben → TV.
- Zoom: Mausrad, zwei Finger oder `+`/`−`.
- Wiederholung: `R` oder der Knopf zeigt den letzten Stoß aus der TV-Kamera, jede Taste bricht ab. Knappe Momente laufen kurz in Zeitlupe (nicht bei „Bewegung reduzieren“).

**Tastatur und Gamepad**
- Tastatur: `←`/`→` zielen (Umschalt: fein), `↑`/`↓` Erhöhung, `W`/`A`/`S`/`D` Effet, Leertaste halten = Queue zurückziehen, loslassen = Stoß, `0` setzt Effet und Erhöhung zurück, `M` nimmt einen gesetzten Spielball wieder auf (Ball in Hand). `Esc` öffnet das Pausenmenü. Alles ist ohne Maus bedienbar.
- Controller: siehe unten – das ganze Spiel geht auch ohne Maus und Tastatur.

**Controller (PlayStation und Xbox)**
- Jeder angeschlossene Controller (Standardbelegung, also PS4/PS5 und Xbox One/Series im Browser) spielt für den, der gerade dran ist. Zu zweit an einem Gerät reicht damit ein einziger Controller, den man weiterreicht; zwei Controller gehen genauso. Gegen den Computer spielt er nur für den Menschen, online nur für die eigene Seite; während Computer oder Gegner am Zug sind, nimmt der Tisch nichts an (Pause und Menü gehen trotzdem). Der Browser meldet einen Controller oft erst nach dem ersten Tastendruck.
- Die Hinweise zeigen die Tasten des Controllers, der zuletzt benutzt wurde: Sony-Symbole bei einem PlayStation-Controller, sonst die Xbox-Beschriftung. Sobald ein Controller benutzt wurde, nennt die Hinweiszeile am Tisch seine Tasten; das Pausenmenü → „Bedienung“ hat einen Abschnitt „Controller“.

| | PlayStation | Xbox |
|---|---|---|
| Zielen (fein: halten) | linker Stick (L1) | linker Stick (LB) |
| Effet | rechter Stick | rechter Stick |
| Queue anheben / senken | R2 / L2 | RT / LT |
| Ausholen und stoßen | ✕ halten, loslassen | A halten, loslassen |
| Effet und Erhöhung zurück | R3 | R3 (rechten Stick drücken) |
| Zoom | Steuerkreuz ↑ ↓ | Steuerkreuz ↑ ↓ |
| Kamera | □ | X |
| Wiederholung (oder abbrechen) | △ | Y |
| Pause / Menü | Options | Menu |
| Zurück, Dialog schließen | ○ | B |
| Ball in Hand: schieben, setzen | linker Stick (oder Steuerkreuz in kleinen Schritten), ✕ | linker Stick (oder Steuerkreuz), A |
| Ball in Hand neu setzen | R1 | RB |

- Menüs und Dialoge: Steuerkreuz oder linker Stick wählt das nächste Element in dieser Richtung, ✕/A bestätigt, ○/B oder Options/Menu geht zurück. ←/→ auf einem Umschalter (etwa Spiel, Modus, Regeln) oder einem Schieber wirkt wie mit der Tastatur. Die Entscheidung nach einem Foul lässt sich nicht wegdrücken, nur wählen. Gehaltene Richtungen wiederholen nach 400 ms alle 120 ms.
- Ansage (8-Ball): Steuerkreuz wählt die Tasche, ✕/A sagt sie an. Farbwahl (Snooker): Steuerkreuz ←/→ springt in die Farbleiste, ✕/A wählt die Farbe. Ebenso erreicht Steuerkreuz ←/→ die Knöpfe unten links („Zurück“ und „Aufstellen“ im Training, „Ball neu setzen“, „Nochmal ansagen“) und den Hinweis auf eine neue Version; ✕/A drückt den gewählten Knopf. Ohne gewählten Knopf bleibt ✕/A das Ausholen.
- Ein ✕/A, das einen Dialog bedient, wird nie zum Stoß, auch wenn der Dialog dabei schließt; reißt die Verbindung eines Controllers mitten im Ausholen ab, entfällt der Stoß.

**Regeln (8-Ball)**
- Im Startmenü unter „Regeln“: „Offiziell (WPA)“ oder „Kneipe“. Die Wahl gilt zu zweit, gegen den Computer und online (dort wählt, wer den Raum erstellt; der Gegner sieht sie beim Start, im Pausenmenü und – bei Kneipe – auf der Anzeigetafel). Das Spiel merkt sie sich.
- Offiziell (WPA): nach dem Anstoß bleibt der Tisch immer offen; die Gruppe bekommt, wer danach die erste Kugel einer Gruppe korrekt versenkt. Fällt die 8 beim Anstoß, wird sie neu aufgesetzt oder neu aufgebaut.
- Kneipe: nur der Anstoß ist anders. Versenkt ein gültiger Anstoß ohne Foul nur Volle oder nur Halbe, gehört diese Gruppe dem Anstoßenden und er bleibt am Tisch; Kugeln beider Gruppen lassen den Tisch offen. Die 8 beim Anstoß ohne Foul gewinnt sofort, mit Foul (etwa der Spielball fällt mit) verliert sie sofort.
- Alles andere gilt in beiden Varianten gleich, auch die Ansage der Tasche für die 8.

**Regeln am Tisch**
- Ball in Hand: den Spielball auf dem Tuch an seinen Platz ziehen oder dorthin tippen (oder Pfeiltasten, dann `Enter`). Erlaubt ist je nach Lage der ganze Tisch, das Kopffeld (8-Ball, Break) oder das D (Snooker). Ein roter Ring zeigt einen ungültigen Platz, der nicht übernommen wird.
- Danach lässt sich der Spielball bis zum Stoß beliebig oft neu setzen: lang drücken (gut eine halbe Sekunde, ohne zu ziehen), dann ziehen; Alt + Ziehen; `M`, dann Pfeiltasten und `Enter`; oder der Knopf „Ball neu setzen“. Eine Zeile über dem Tisch erinnert daran.
- Ansage (8-Ball): ist die 8 dran, wechselt die Kamera nach oben und die Taschen tragen die Nummern 1–6 – antippen oder Taste drücken.
- Nominieren (Snooker): ist eine Farbe dran (oder ein Free Ball), erscheint die Farbleiste. Ohne Wahl zählt die zuerst berührte Farbe.
- Nach einem Foul fragt ein Dialog nach der Entscheidung (weiterspielen, zurückgeben, neu aufstellen …); er lässt sich mit Tab und `Enter` bedienen.

**Training**
- Im Startmenü „Training“ wählen: freie Stöße ohne Regeln. „Zurück“ nimmt einen Stoß zurück, „Aufstellen“ baut neu auf, Alt-Ziehen oder langes Drücken verschiebt einzelne Kugeln.

**Einstellungen und Ton**
- Pausenmenü → Einstellungen: Grafik (automatisch oder fest), Zielhilfe, Ton an/aus, Hintergrundgeräusche an/aus (Raumgemurmel und Gläserklirren; Kugel-, Banden-, Taschen-, Queue- und Kugelrückgabe-Ton bleiben), Lautstärke, Sprache (Deutsch/Englisch). Gespeichert im Browser.
- Der Ton wird erzeugt, nicht geladen, und startet erst nach der ersten Eingabe.

## Als App und offline

- Im Browser „Zum Startbildschirm hinzufügen“ bzw. „Installieren“ – das Spiel startet dann im Vollbild.
- Nach dem ersten Besuch laufen „Gegen Computer“, „Zu zweit“ und „Training“ auch ohne Netz; „Online“ ist dann ausgegraut.
- Neue Versionen lädt die App im Hintergrund; ein Hinweis „Neue Version – neu laden“ erscheint erst, wenn gerade kein Stoß läuft. Neu geladen wird nur per Klick.
- Icons: `node tools/icons.mjs` zeichnet App-Icon (8-Ball auf Filz-Kachel) und Tab-Icon (`favicon.svg`, `favicon-16/32.png`, `favicon.ico` mit 16/32/48 – die Kugel füllt das Feld, bei 16 px ist die 8 pixelgenau gesetzt) und rendert sie mit Chromium.
- Link-Vorschau (WhatsApp, Telegram, iMessage, Slack, Mail …): `og.jpg` (1200×630, ~120 KB) rendert `npm run build` aus dem Spiel selbst (Blick auf das aufgebaute Dreieck, `?view=og`). Kugeln und Schriftzug „Billard“ liegen im mittleren Quadrat, weil WhatsApp Chat-Vorschauen quadratisch beschneidet; Vorschau des Quadrats: `node tools/og.mjs --out temp/og.jpg --square temp/og-square-preview.jpg`.
- Datenschutz: keine Cookies, kein Tracking, keine externen Anfragen. Online werden IP-Adresse und eingegebener Name nur im Arbeitsspeicher gehalten, solange der Raum besteht (Details: `datenschutz.html` im Spiel). Impressum: celox.io.

## Ausrollen

```bash
deploy/deploy.sh          # sauberer Stand auf main == origin/main: testen, bauen, nach /opt/billard kopieren, Dienst neu starten
deploy/deploy.sh setup    # nur beim ersten Mal: Nutzer, systemd-Dienst und nginx-vHost (läuft certbot gerade, bricht es ab)
```

Ein Node-Prozess (`billard.service`, 127.0.0.1:4279) liefert Spiel und Duell-Server; nginx (`billard.celox.io`, Wildcard-Zertifikat) vermittelt nur. Kein Zustand auf der Platte, also nichts zu sichern – ein Neustart beendet laufende Online-Räume. Die Bundles der vorigen Version bleiben einen Deploy lang liegen, damit offene Tabs weiterlaufen.

## Prüfen

```bash
npm test                  # Vitest: Physik, Regeln, Spielschicht, Client-Logik
npm run typecheck
npm run e2e:determinism   # Node und Chromium rechnen bitgleich
npm run e2e               # Browser-Prüfungen (auch zwei Browser im Online-Duell); --counter beweist, dass jede Prüfung anschlägt
npm run shots             # Screenshots nach temp/shots/
npm run perf              # Bildrate je Qualitätsstufe
```

## Aufbau

- `shared/sim` – Physik ohne DOM und ohne Zufall, nur `+ − × ÷` und `sqrt`, damit Browser und Server bitgleich rechnen
- `shared/rules` – 8-Ball und Snooker als reine Funktionen über die Ereignisliste eines Stoßes
- `shared/game` – Spielschicht für Client, KI und Server; fehlerhafte Eingaben werden mit Grund abgewiesen
- `shared/net` – Nachrichten zwischen Browser und Server, ihre Prüfung und die Raumcodes
- `server/` – Node: liefert das gebaute Spiel aus und führt die Räume (Züge prüfen, Stoßuhr, Weggehen, Rückkehr)
- `client/` – Vite + Three.js: Tisch, Kugeln, Licht, Nachbearbeitung, Kameras
- `docs/superpowers/` – Design, Pläne je Schritt und die dabei getroffenen Entscheidungen

Regeln für die Entwicklung, Messwerte und Prüfsummen stehen in `CLAUDE.md`.

## Lizenzen

Code: privat. Texturen und HDRI sind CC0 von Poly Haven, die Liste steht in `client/public/assets/LICENSES.md`.
