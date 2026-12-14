# Android: einfache Touch-Steuerung (Queue-Leiste + Feinrad)

Stand 2026-12-14, freigegeben im Gespräch mit Martin.

## Warum

Die Steuerung in der Android-App (seit 1.25.0, „sicherere Touch-Steuerung“) ist zu kompliziert: Für einen Stoß
braucht man zwei Finger und drei Schritte (ein Finger auf „Halten“, zweiter Finger zieht den Kraftregler, abheben,
mit demselben Finger „Stoßen“ tippen; Haltefinger zu früh abheben bricht ab). Dazu versteckte Gesten (Seitwärts-
schieben am Regler = feinere Kraft), ein „⋯“-Menü mit Einhand-Modus und Seitenwechsel und ein Fadenkreuz-Schalter
fürs Feinzielen. Ziel: ein Stoß mit einem Finger und einer Bewegung, alles sichtbar, nichts zu merken.

## Ziele

- Stoßen mit **einem Finger in einer Bewegung**: Queue-Leiste herunterziehen = Kraft, loslassen = Stoß.
- Abbrechen ohne Stoß ist leicht und sichtbar: Leiste wieder ganz nach oben schieben und loslassen.
- Feinzielen ohne Modus: grob = über den Tisch wischen (wie heute), fein = Feinrad am unteren Rand (immer sichtbar).
- Feine Kraft ohne Zusatzgeste: lange Leiste, Prozent groß neben dem Finger, Vibrations-Tick alle 5 %, der Queue im
  Spiel zieht sichtbar mit.
- Funktioniert hochkant und quer, für Rechts- und Linkshänder.

## Nicht-Ziele

- Keine Änderung an der Browser-Version (deren Handy-Steuerung `client/src/ui/touch-power.ts` bleibt, wie sie ist).
- Keine Änderung an Effet/Neigung (Kugel unten rechts), Kamera, Zoom, Kugel-Setzen, Ansage, Controller-Steuerung.
- Keine neue Physik und keine andere Kraftkurve: die Leiste stellt den **Queue-Zug** ein, daraus rechnet das Spiel die
  Kraft wie bei Maus und Controller (`aimToShot`), gleicher Zug = gleicher Stoß.

## Anti-Ziele (wäre ein Fehlschlag, auch wenn es technisch läuft)

- Ungewollte Stöße: ein Antippen der Leiste, ein Abrutschen beim Zielen oder ein Wisch über den Tisch, der auf der
  Leiste endet, darf **nie** stoßen.
- Bedienelemente, die Ball, Ziellinie oder Spielstand verdecken.
- Neue versteckte Gesten oder Modi, die man kennen muss.

## Ansätze (betrachtet)

- **A) Queue-Leiste am Rand + Feinrad — gewählt.** Ein Finger, eine Bewegung, wie in bekannten Billard-Apps.
  Risiko „loslassen = Stoß“ wird über klare Abbruchzone und Mindestzug abgefangen.
- B) Am Ball zurückziehen (wie die Browser-Version mit Maus): Finger verdeckt Ball und Ziel, kollidiert mit Zielen,
  wenn der Ball klein im Bild ist. Verworfen.
- C) Kraft per Regler einstellen, dann Stoß-Knopf: sicher, aber zwei Schritte und wenig Billard-Gefühl. Verworfen.

## Entscheidungen

### Queue-Leiste (Kraft und Stoß)
- Gezeichneter Queue in einer senkrechten Leiste am Rand (Standard rechts; Einstellung „Leiste links“ für
  Linkshänder in den App-Einstellungen, ersetzt das „⋯“-Menü). Sichtbar nur, wenn man zielen darf (`state.canAim`).
- **Griff:** Ein Zug beginnt nur, wenn der Finger auf dem Griff oben auf der Leiste (der Queue-Spitze) aufsetzt.
  Berührungen weiter unten auf der Leiste tun nichts. So kann ein Abrutschen auf die Leiste nie einen tiefen,
  scharfen Zug erzeugen.
- **Messung:** Gemessen wird die Fingerposition von der Oberkante der Leiste aus (absolut). Weil der Zug immer oben
  beginnt, ist das zugleich der Fingerweg.
- **Abbruchzone:** Die oberen 10 % der Leiste (mindestens 40 dp, sichtbar markiert, Text „loslassen = abbrechen“,
  solange der Finger dort ist). Loslassen dort ruft `touchCancel` statt zu stoßen.
- **Abbildung:** Unterhalb der Abbruchzone wird linear von der Mindestmenge (`CANCEL_PULL`) bis zum vollen Zug
  (`PULL_MAX`) abgebildet. Die Prozentanzeige zeigt diesen Zug-Anteil. Der Queue im Spiel zieht live mit
  (`touchLock` → `touchPower(ratio)`).
- **Stoß mit der aktuellen Position:** Loslassen stößt mit dem Zug **an der Stelle, wo der Finger jetzt ist**, nicht
  mit dem tiefsten Punkt des Zugs. Man darf hoch und runter korrigieren, was man sieht, wird gestoßen.
  - Das Spiel stößt heute mit dem tiefsten Punkt (`PullGesture.release()` nutzt `max`).
  - Deshalb braucht die Brücke einen eigenen Abschluss: `touchFire(ratio)`, die Engine setzt vor dem Stoß den Zug auf
    diesen Wert, z. B. über eine neue `PullGesture`-Option oder eine eigene `touchPull.release(ratio)`.
  - Maus, Tastatur, Controller und die Browser-Version bleiben unverändert; ihre Tests auch.
- Ein Finger, der auf dem Tisch beginnt (Zielen) und über die Leiste wandert, bewegt die Leiste nicht. Nur ein Finger,
  der auf der Leiste aufsetzt, zieht.
- Rückmeldung: große Prozentzahl neben dem Finger (Zug-Anteil, wie die Controller-Anzeige), Vibrations-Tick bei jeder
  vollen 5 %, der gezeichnete Queue in der Leiste wandert mit.
- Länge: hochkant fast die ganze Höhe zwischen oberer Leiste und Effet-Kugel; quer die volle verfügbare Höhe.
- Leichte Stöße fein dosierbar: die Kraftkurve des Spiels (Kraft wächst mit Zug^1,4) gibt leichten Stößen schon mehr
  Fingerweg. Keine zusätzliche Kurve in der App.

### Feinrad (Feinzielen)
- Schmale, gerippte Leiste am unteren Rand (zwischen den Aktions-Knöpfen links und der Effet-Kugel rechts bzw. knapp
  darüber, wo Platz ist), Berührfläche mindestens 44 dp hoch. Die Rippen laufen beim Wischen mit (sieht aus wie ein
  Drehrad).
- Waagerechtes Wischen dreht das Ziel um ein Zehntel dessen, was dieselbe Strecke auf dem Tisch drehen würde (der
  bestehende Faktor `FINE` = 0,1).
- Dafür braucht die Brücke eine neue Methode, die das Ziel um einen Winkel dreht (`aimTurn(rad)` o. ä., auf die
  bestehende `aim.rotate` mit `fine`).
- In Draufsicht und TV-Kamera gilt derselbe Drehfaktor je dp wie in der Zielkamera (ein fester Wert, nicht von der
  Kamera abhängig).
- Fadenkreuz-Schalter und `toggleFineAim` fallen in der App weg (die Browser-Version behält sie).

### Was wegfällt (App)
- „Halten“-Knopf, „Stoßen“-Knopf, „⋯“-Menü, Einhand-/Zwei-Finger-Modus, Seitwärts-Feinkraft, Fadenkreuz.
- Die alten Einstellungen `touch_right`/`touch_one_hand` werden ignoriert; `touch_right` darf als Startwert für
  „Leiste links“ übernommen werden (Builder-Entscheid).

### Hilfe
- Die „So spielst du“-Texte (ControlsTour, Touch: „Zielen“, „Stoßen“) und die Übung `NativeTouchPractice` werden auf
  die neue Bedienung umgeschrieben. Die aufgenommenen Touch-Clips zeigen die alte Bedienung; bis neue aufgenommen
  sind, zeigt der Schritt „Stoßen“ die Übung statt des Clips (Builder-Entscheid, wie genau).

## Rahmen

- Android-App: Compose-Oberfläche (`android/app/src/main/kotlin/io/celox/billard/ui/`) über der gebündelten
  Spiel-Engine (`assets/game`, Brücke `GameState.kt` ↔ `client/src/app/native-bridge.ts`).
- Änderungen an der Engine nur additiv über die Brücke (Drehen, Stoß mit aktuellem Zug); Browser-Verhalten unverändert.
- Ausgeliefert mit der nächsten Minor-Version (1.28.0), damit `deploy.sh` die App mitbaut.
- Kein Test auf dem echten Handy durch Claude (Geräteregel); geprüft wird mit Tests und im Emulator, sofern einer
  ausdrücklich gewählt wird.

## Dem Builder überlassen

- Genaue Maße, Farben, Zeichnung des Queues und der Rippen (im Stil von `LocalBillardPalette`).
- Wo das Feinrad im Hochformat genau sitzt, solange es nichts verdeckt und 44 dp Berührhöhe hat.
- Wie Tests die Gesten prüfen (Compose-UI-Tests, reine Funktionen für Zug-Anteil, Abbruch, Ticks, Drehwinkel).
