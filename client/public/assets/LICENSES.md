# Grafik-Quellen / Asset sources

Alle Dateien in `tex/` und `env/` sind aus Quellen unter CC0 1.0 (Poly Haven, https://polyhaven.com/license) erzeugt (Verkleinerung, WebP bzw. Radiance-HDR).
Alles Übrige am Tisch (Netze, Abnutzung des Tuchs, Messing, Markierungen) und der ganze Raum (Lampe, Wände, Bar) entsteht zur Laufzeit prozedural.

| Datei | Quelle | Verwendung |
|---|---|---|
| tex/wood-* | https://polyhaven.com/a/lacquered_cherry_wood | Banden, Rahmen, Zarge und Beine (nur Farbe; die Normal-Map ist praktisch flach und wird nicht ausgeliefert) |
| tex/cloth-* | https://polyhaven.com/a/velour_velvet | Tuch: nur die Normal-Map (Faser/Flor), die Farbe setzt das Material |
| tex/leather-* | https://polyhaven.com/a/brown_leather | Taschen: Lederauskleidung |
| tex/floor-* | https://polyhaven.com/a/wood_floor | Raumboden: Eichendielen (Farbe dunkel getönt, Rauheit für den Glanz) |
| env/warm_bar-512.hdr | https://polyhaven.com/a/warm_bar | Umgebung (nur Spiegelungen, geringe Stärke): nächtliche Bar |

## Ton / Sound

Die Dateien in `amb/` sind aus Aufnahmen unter CC0 1.0 von freesound.org erzeugt (ruhige Abschnitte geschnitten, Band 90 Hz–9 kHz, gleiche Lautheit, MP3); gebaut von `tools/ambience/build.mjs`. Alle Spielgeräusche entstehen zur Laufzeit.

| Datei | Quelle | Verwendung |
|---|---|---|
| amb/room-1…3 | https://freesound.org/s/173920/ (Matias44, „Murmur – restaurant“) | Hintergrund: Gemurmel |
| amb/room-4…6 | https://freesound.org/s/275639/ (rbn_yng, „Wine Bar Ambience, Light Talking“) | Hintergrund: Weinbar |
| amb/room-7…8 | https://freesound.org/s/461062/ (Juan.Solo, „Ambiente bar Bizietes“) | Hintergrund: Bar mit Tresen und Geschirr |
| amb/clink-1…4 | https://freesound.org/s/325195/ (EpicWizard, „Drinking Glasses contact“) | Gläserklirren |
| amb/clink-5…7 | https://freesound.org/s/325194/ (EpicWizard, „Wine Glasses on contact“) | Gläserklirren |
| amb/miami/room-1 | https://freesound.org/s/550337/ (Wax_vibe, „Synthwave.wav“) + 178016 | Miami Vice: gedämpfter Club-Synthwave & Raum |
| amb/miami/room-2…3 | https://freesound.org/s/623421/ (szegvari, „Synthwave Electropop Retrowave“) + 178016 | Miami Vice: gedämpfter Club-Synthwave & Raum |
| amb/miami/room-4…5 | https://freesound.org/s/460358/ (Doctor_Dreamchip, „Circuit Synthwave Alt“) + 178016 | Miami Vice: gedämpfter Club-Synthwave & Raum |
| amb/miami/room-6 | https://freesound.org/s/178016/ (LampEight, „NightclubEntrance_quiet“) | Miami Vice: Nachtclub-Raumatmosphäre |
| amb/dive/room-1…2 | https://freesound.org/s/376456/ (domasmo, „Pub in Cambridge“) | Rocker-Kneipe: Kneipen-Gemurmel |
| amb/dive/room-3…4 | https://freesound.org/s/422492/ (aceinet, „E Blues slop more.wav“) + 376456 | Rocker-Kneipe: ferne Blues-Rock-Jukebox & Kneipe |

Die Dateien in `hit/` (Spielgeräusche: Queue-Stoß, Kugel an Kugel, Bande, Taschen) sind kurze Ausschnitte aus Aufnahmen unter CC0 1.0 von freesound.org, je auf −1 dBFS normalisiert, MP3; gebaut von `tools/hits/build.mjs`. Welcher Ausschnitt spielt, hängt von der Aufprallstärke ab. Fehlen sie, werden die Treffer synthetisiert.

| Datei | Quelle | Verwendung |
|---|---|---|
| hit/cue-* | https://freesound.org/s/675330/ (craigsmith, „S02-22 Billiards cue stick hits ball“) | Queue trifft den Spielball |
| hit/ball-* | https://freesound.org/s/245397/ (Cymeon, „Billiard Ball percussive hits“) | Kugel an Kugel |
| hit/cushion-* | https://freesound.org/s/42364/ (mccarthy@bedmas.com, „pool-ball-bounce-off-rail“) | Kugel an der Bande |
| hit/pocket-* | https://freesound.org/s/763601/ (ChloePieterse, „Pool Ball Sinking“) | Kugel fällt in die Pool-Tasche |
| hit/returnRoll-* | https://freesound.org/s/443057/ (AmberdeMeillon, „Inside_Pool_Table“) | Kugel rollt durch die Kugelrückgabe |
| hit/pocketSnooker-* | https://freesound.org/s/365525/ (Caitlin_100, „Potting snooker balls“) | Kugel fällt in die Snooker-Tasche |
