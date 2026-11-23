# Controller (PS4 / Xbox Series), auch geteilt

Kurzes Design, vom Nutzer am 2026-11-24 freigegeben („passt so“).

## Absicht
Der Nutzer will das ganze Spiel mit einem PS4- oder Xbox-Series-Controller spielen. Zwei Spieler sollen sich auch einen Controller teilen können. Heute reagiert nur der erste angeschlossene Controller, und das nur beim Zielen und Stoßen am Tisch (`client/src/input/gamepad.ts`).

## Ziele
- Der Controller bedient alles, ohne Maus und Tastatur:
  - Startmenü, Einstellungen, Pause.
  - Dialoge: Regelentscheidungen nach Fouls, Spielende, Online-Lobby, Hilfe.
  - Ball in Hand: setzen und neu setzen.
  - Taschenansage (8-Ball) und Farbwahl (Snooker).
  - Zielen, Effet, Neigung, Stoß.
  - Kamera, Zoom, Wiederholung.
- Jeder angeschlossene Controller steuert den Spieler, der gerade dran ist. Damit funktionieren ein geteilter und zwei eigene Controller gleich.
  - Online steuert er nur die eigene Seite.
  - Gegen den Computer steuert er nur den Menschen; während der Computer spielt, ist der Tisch gesperrt wie bei Maus und Tastatur.
- Die Hinweise zeigen die Tasten des Controllers, der zuletzt benutzt wurde: PlayStation ✕ ○ □ △ / L1 R1 L2 R2 / Options, oder Xbox A B X Y / LB RB LT RT / Menu. Das gilt für die Zeile am Tisch und für die Karte „Bedienung“.

## Nicht-Ziele
Keine frei belegbaren Tasten, kein Vibrationsfeedback, keine festen Controller pro Spieler.

## Belegung (Entscheidung des Planers, als Vorschlag)
**Am Tisch (wie bisher):**
- Linker Stick: zielen. Rechter Stick: Effet. LT/RT bzw. L2/R2: Neigung. LB/L1 gehalten: fein zielen.
- A/✕ halten: ausholen, loslassen: stoßen.
- R3: Effet zurücksetzen. Steuerkreuz ↑/↓: Zoom.

**Neu:**
- Start bzw. Options: Pause/Menü (wie Esc).
- B/○: zurück, Dialog schließen, Wiederholung überspringen.
- Y/△: Wiederholung (wie R).
- X/□: Kamera wechseln (wie C).
- RB/R1: Ball in Hand neu setzen (wie M). Wenn der Spielball gesetzt ist und keine Taschenansage offen ist, ist RB frei.

**Ball setzen:** Linker Stick bewegt den Spielball (wie die Pfeiltasten), A/✕ setzt ihn (wie Enter).

**Menüs, Dialoge, Taschenansage, Farbwahl:** Steuerkreuz bzw. linker Stick bewegen den Fokus räumlich zum nächsten bedienbaren Element in dieser Richtung, innerhalb des obersten Dialogs oder der sichtbaren Tisch-Bedienelemente. A/✕ löst es aus. Regler und Segmentschalter folgen dabei ←/→ wie mit der Tastatur.

Wiederholung beim Halten: nach 400 ms alle 120 ms.

## Prüfungen
- Unit-Tests für das Zusammenführen mehrerer Controller, die Flankenerkennung, die räumliche Fokuswahl und die Herstellererkennung (Sony über die Vendor-ID 054c oder Namen wie DualShock, DualSense, Wireless Controller; sonst Xbox-Symbole).
- e2e mit einem per Init-Skript vorgetäuschten `navigator.getGamepads`:
  - eine Partie zu zweit über einen Controller: Menü starten, setzen, Anstoß, Wechsel, der andere Spieler stößt mit demselben Controller;
  - der Foul-Dialog per Controller;
  - die 8-Ball-Ansage per Controller;
  - die Symbole wechseln mit dem Controller-Typ.
  - Jede Prüfung bekommt eine Gegenprobe.
