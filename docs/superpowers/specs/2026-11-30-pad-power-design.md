# Controller: Stoßkraft einstellen statt A halten

Kurzes Design, vom Nutzer am 2026-11-30 freigegeben („ja“).

## Anlass
Der Nutzer schreibt: „mit dem A knopf die schusskraft zu bestimmen ist zu ungenau und lässt sich nicht mehr runterregulieren wenn der stock erstmal voll am anschlag ist“.

## Belegung am Tisch, nur im Zielen
| Bedienung | Wirkung |
|---|---|
| Linker Stick links/rechts | Zielen, wie bisher (LB gehalten: fein). |
| Linker Stick hoch/runter | Stoßkraft stufenlos verändern, in beide Richtungen, jederzeit. Volle Auslenkung: ca. 0,6 s von 0 auf 100 %. LB gehalten: ein Viertel davon. Eine Totzone verhindert, dass beim seitlichen Zielen versehentlich die Kraft wandert: der vertikale Anteil zählt nur, wenn er größer als der horizontale ist. |
| Steuerkreuz hoch/runter | Stoßkraft in Schritten von 1 % der Ausholweite. Halten wiederholt nach 400 ms alle 60 ms. |
| LB + Steuerkreuz hoch/runter | Zoom (bisher Steuerkreuz allein). |
| Rechter Stick | Drall, wie bisher. R3 setzt ihn zurück. |
| LT/RT bzw. L2/R2 | Neigung, wie bisher. |
| A bzw. ✕ antippen | Stoß mit der eingestellten Kraft: Der Queue holt bis zur eingestellten Weite aus und stößt, wie ein Loslassen der Zuggeste bei dieser Weite. Halten ist bedeutungslos; ein Halten über den Stoß hinaus löst keinen zweiten aus. |

## Kraft
- Die Kraft ist ein Ausholweg (pull, 0 … `PULL_MAX`). Er geht durch dieselbe Kennlinie wie die Maus (`aimToShot`). Damit sind Maus und Controller bei gleicher Weite gleich stark.
- Untergrenze ist die Mindestweite der Zuggeste: darunter gibt es keinen Stoß, deshalb klemmt die Einstellung dort.
- Die Kraft wird je Spieler gemerkt, wie Drall und Neigungswunsch (`PlayerAims`). Neue Partie: Vorgabe 35 % der Ausholweite. Die Vorgabe ist eine Entscheidung des Planers: ein mittlerer Stoß, nicht der Anstoß.
- Der Computer und der Online-Gegner verändern sie nicht.
- Reset per R3 setzt nur Drall und Neigung zurück, nicht die Kraft.

## Anzeige
- Sobald ein Controller benutzt wurde (`pad.state().used`) und der Tisch zielt, steht der Queue in der eingestellten Ausholweite zurückgezogen.
- Das Drall-Feld zeigt die Kraft in Prozent, als eigene Zeile `#pad-power`.
- Sichtbarkeit nur über `visibility` (DOM-Regel). Geschrieben wird nur in Ruhe und nur bei Änderung.
- Maus, Tastatur und Touch bleiben unverändert. Ohne Controller ist die Zeile unsichtbar und der Queue steht wie bisher.

## Hilfe und Hinweis
`PAD_HELP` (DE/EN) und `hint.pad` werden auf die neue Belegung umgeschrieben. Die Hilfe-Karte zeigt beide Symbolsätze.

## Prüfungen
**Unit-Tests:**
- Kraft rauf/runter per Stick: in beide Richtungen und mit Klemme.
- Totzone gegen seitliches Zielen.
- Steuerkreuz-Schritte mit Wiederholung.
- LB + Steuerkreuz zoomt.
- A-Antippen löst genau einen Stoß mit der eingestellten Weite aus.
- Kraft je Spieler.

**e2e (bestehende Controller-Prüfungen umgestellt, neue dazu):**
- Kraft hoch, dann runter, dann A: Der Stoß im Worker trägt die eingestellte Kraft, beim zweiten Wert kleiner als beim ersten.
- Ein zu zweit geteilter Controller funktioniert wie zuvor.

Gegenprobe: Die alte A-Halten-Steuerung (`&padhold=1`) bleibt per Debug-Schalter erhalten.
