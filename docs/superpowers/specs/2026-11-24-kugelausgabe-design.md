# Kugelausgabe und echte Löcher (Pool), tiefe Netze (Snooker)

Kurzes Design, vom Nutzer am 2026-11-24 freigegeben („ja“).

## Absicht
- Nutzer: „hier sehe ich wieder loch nicht. kugeln sollen aus löchern weg, in die ausgabe rollen, wie in echt halt auch.“
- Runde 2 hat die Taschen zu flachen Schalen gemacht, damit eine versenkte Kugel sichtbar bleibt. Seitdem wirkt die Tasche wie ein Teller, nicht wie ein Loch.
- Ziel: Das Loch ist wieder ein Loch, und die Kugel bleibt trotzdem sichtbar, nämlich da, wo sie am echten Tisch auch landet.

## Ziele
- **Pool:**
  - Jede Tasche ist ein dunkles, tiefes Loch. Die Kugel fällt mit echter Schwerkraft hinein und verschwindet.
  - Danach erscheint sie in der Kugelausgabe. Die Ausgabe ist eine offene Rinne an der Kopfseite (Anstoßseite, Sim-x < 0) am Kabinett, unterhalb der Bande, wie bei Münztischen.
  - Die Kugel rollt in der Rinne an ihren Platz, ungefähr eine Sekunde nach dem Fall, mit leisem Rollgeräusch.
  - Die Kugeln reihen sich in der Reihenfolge auf, in der sie gefallen sind.
- **Snooker:**
  - Tiefe Netztaschen mit sichtbarem Loch. Die Kugel fällt hinein und bleibt im Netz liegen; das Netz ist durchbrochen, damit man sie durch die Maschen sieht.
  - Keine Ausgabe. Farben werden wie bisher wieder auf ihre Punkte gelegt.
- **Gemeinsam:**
  - Die Leiste der versenkten Kugeln im Kopf bleibt unverändert.
  - Die Kamera schwenkt nicht eigens zur Ausgabe. Die Ausgabe ist in der TV-Ansicht und der Ansicht von oben sichtbar.
  - Eine neue Partie, ein Neuaufbau (re-rack) und das Rückgängigmachen im Training stellen den Inhalt der Ausgabe passend zum Spielstand her.

## Nicht-Ziele
- Keine Physiksimulation von Rinne oder Netz in `shared/sim`: das ist reine Darstellung im Client, und `shared/sim` bleibt unberührt (`OK baa02a3630e9fe4c`).
- Kein eigener Kameraschwenk und keine Zeitlupe zur Ausgabe.

## Anti-Ziele
- Kugeln, die schweben, durch Holz fahren oder springen.
- Eine Ausgabe, die nach dem Neuladen, nach einer Wiederholung (Replay) oder nach dem Online-Abgleich etwas anderes zeigt als der Spielstand.
- Ruckeln: Die Ausgabe darf das Bildbudget nicht spürbar belasten. Das Handy-Tor (Phone Gate) bleibt grün, und der Mehraufwand liegt unter 1 ms pro Bild.

## Ansätze
- **(gewählt) A: Fall plus Rinnen-Animation im Client.**
  - Der vorhandene Fall (`dropPath`/`dropPose`) läuft weiter, bis zu einem tiefen Loch.
  - Danach wird die Kugel ausgeblendet, sobald sie unter der Lochkante ist.
  - Dann gleitet sie als vorberechnete Bahn in die Rinne an der Kopfseite: Sie erscheint am oberen Ende der Rinne, rollt auf der Rinnenneigung mit sichtbarer Rotation und stößt sanft an die Vorderkugel an.
  - Der Inhalt der Ausgabe wird aus derselben Quelle abgeleitet wie die Leiste (`PotLog` bzw. Spielstand): Liegt eine Kugel ohne laufende Animation schon im Spielstand als versenkt vor (Neuladen, Online, Undo), erscheint sie ruhend in der Ausgabe.
- **(verworfen) B:** Die Rinne als Physik in `shared/sim`. Das wäre teuer, würde den Determinismus-Hash ändern und dem Spiel nichts bringen.
- **(verworfen) C:** Die Ausgabe nur als Bild im HUD. Das ist nicht „wie in echt“.

## Entscheidungen, die beim Bauer liegen
- Genaue Maße, Neigung und Material der Rinne (ein dunkles Metall- oder Holzprofil, passend zum Kabinett) und die Lochfarbe bzw. Tiefe bis zur Schwärze.
- Wie die Kugel in der Rinne rollt (Geschwindigkeit, Abbremsen, Anstoßen). Bedingungen: Sie ist in rund 1 s an ihrem Platz und kehrt bei `prefers-reduced-motion` sofort an ihren Platz zurück.
- Die Qualitätsstufen dürfen Details weglassen, die Ausgabe selbst aber nie.
- Die Debug-Variante `&oldpocket=1` bleibt als Gegenprobe, oder wird durch eine neue ersetzt, die zur neuen Prüfung passt.

## Prüfungen
- **Unit-Tests:**
  - Die Platzreihenfolge in der Rinne.
  - Ein Neuaufbau aus dem Spielstand ergibt dieselbe Reihe wie die Animation.
  - Pool und Snooker werden je nach Tischart richtig gewählt.
- **e2e:**
  - Pool: Eine Kugel fällt in eine Ecktasche. Danach ist sie im Loch nicht mehr sichtbar, und in der Ausgabe zeigt ihre Farbe auf mindestens 20 % ihrer Scheibe (TV-Kamera).
  - Nach dem Neuladen bzw. Online-Abgleich liegt sie wieder in der Ausgabe.
  - Snooker: Eine Kugel liegt sichtbar im Netz.
  - Jede Prüfung hat eine Gegenprobe.
- **Bilder:** Bildschirmfotos der Taschen (Pool-Loch, Snooker-Netz) und der Ausgabe bei 1440 px und 390 px; mindestens das Pool-Bild geht an den Nutzer.
