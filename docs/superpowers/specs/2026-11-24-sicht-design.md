# Sicht: Anzeige über Taschen, echteres Einlochen, höhere Lampe

Kurzes Design, vom Nutzer am 2026-11-24 freigegeben („ja“ zum Vorschlag, dazu „hänge die lampe höher, sie hat eben die kamera beim anzeigen des schusses verdeckt“).

## 1. Spielstandsanzeige über Taschen
- **Befund:** Die Spielstandsanzeige oben verdeckt ab und zu eine Tasche.
- **Ziel:** Liegt eine Tasche unter der Anzeige, wird die Anzeige genau dort durchsichtig, als weich auslaufendes, rundes Fenster um die Tasche. Der Rest der Anzeige bleibt lesbar.
- **Umsetzung:**
  - Eine CSS-Maske (radial-gradient je verdeckter Tasche, Radius etwa 1,6 × der Taschenradius auf dem Bildschirm, weicher Rand), deren Werte als Custom Properties gesetzt werden.
  - Neu berechnet wird nur, wenn die Kamera zur Ruhe kommt, die Ansicht wechselt, sich die Fenstergröße ändert oder die Anzeige neu aufgebaut wird. Nie in jedem Bild, und während eines Stoßes nicht (DOM-Regel).
- **Bewusst ausgenommen:** Text, der durch das Fenster fällt, darf durchscheinen. Die Taschenansage und die Farbwahl bleiben, wie sie sind.

## 2. Echteres Einlochen
- **Befund:** Im Pool blendet die Kugel im Loch aus (`holeSight`, `HOLE_SIGHT`). Das wirkt künstlich.
- **Ziel, für Pool und Snooker:**
  - Kein Ausblenden.
  - Die Kugel rollt mit ihrer Geschwindigkeit und ihrem Drall über die Kante, kippt hinein und fällt im Bogen. Ihre Vorwärtsgeschwindigkeit bleibt dabei erhalten, und die Schwerkraft ist echt.
  - Eine schnelle Kugel trifft die hintere Taschenwand (bei Pool die Lochwand, bei Snooker das Leder bzw. Netz), verliert dort ihre Vorwärtsgeschwindigkeit mit kleinem Rückprall und fällt dann. Eine langsame tropft vorne über die Kante.
  - Pool: Sie verschwindet durch die Dunkelheit des Lochs. Das Licht nimmt mit der Tiefe ab, über das Material oder eine dunkle Röhre. Danach rollt sie wie bisher in die Ablage.
  - Snooker: Sie landet sichtbar im Netz.
  - Ton: Ein dumpfer Aufprall beim Wandkontakt bzw. am Boden, laut nach Tempo, über den bestehenden Stimmen-Pool.
- **Grenzen:** Alles bleibt reine Darstellung im Client, `shared/sim` bleibt unberührt. Die Bahn entsteht aus `dropPath`/`dropPose` (balls.ts), bleibt kurz (unter etwa 0,6 s bis außer Sicht) und darf keine Wand durchdringen.

## 3. Höhere Lampe
- **Befund:** Die Tischlampe hängt 0,92 m (Pool) bzw. 1,0 m (Snooker) über dem Tuch (`lampSize`). Bei der Stoßkamera hat sie die Sicht verdeckt.
- **Ziel:**
  - Die Lampe hängt höher, die Unterkante etwa 1,2 m (Pool) bzw. 1,3 m (Snooker) über dem Tuch.
  - Zusätzlich blendet sie aus, wenn sie zwischen der Kamera und dem gezeigten Bereich liegt (Stoßkamera, TV, Zielen), mit derselben weichen Überblendung wie heute bei hohen Kameras.
  - Die Lichtstimmung bleibt gleich: Licht und Schatten werden an die neue Höhe angepasst, sodass Tuchhelligkeit und Schattenweichheit in Bildern vorher und nachher etwa gleich wirken.
- **Prüfung:** In der Stoßkamera ist bei keinem Stoß der Prüfmenge die Sicht auf die bewegten Kugeln durch die Lampe verdeckt.
