# Changelog

All notable changes to Billard are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/). The game shows this file in its About dialog.

## [1.6.0] - 2026-12-01

### Changed
- The background sounds are real bar recordings now: a random mix of three calm bars (quiet talking, glasses, cutlery) with six-second cross-fades, so no seam and no gap is heard, and real glass clinks instead of the synthetic ones. The recordings load only once the sound plays and are kept offline afterwards; without them the old synthetic room plays.

### Fixed
- The changelog opens at its top instead of somewhere in the middle.

## [1.5.0] - 2026-11-30

### Added
- "How to play" in the start menu: the game, the controls, the cameras, 8-ball, snooker and every mode explained in short sections, in German and English.
- "About" in the start menu: version and build, author, source code, privacy, imprint, licences, a donation link and this changelog.
- Controller power control: the left stick (or the D-pad in 1 % steps) sets the stroke power, a tap on A / ✕ strikes with it.
- The repository is public under the MIT licence, with a German README.

### Changed
- Version numbers follow semver from now on; package.json is the single source.

## [1.4.0] - 2026-11-24

### Added
- Controller support everywhere: menus, dialogs, ball in hand, the 8-ball call, the snooker nomination and the table buttons. One controller can be passed between two players; PlayStation and Xbox glyphs follow the pad used last.
- The scoreboard turns see-through over a pocket that lies beneath it.

### Changed
- The lamp hangs higher and fades out when it blocks the camera's view of the table.
- Potted balls roll over the lip, fall with gravity and knock against the back of the pocket.
- Snooker balls pile up in the net without passing through each other.

### Fixed
- An iPad counts as a tablet (it reports a Mac user agent).
- A fading lamp no longer leaves a bright patch or a dark rim in the stroke camera.

## [1.3.0] - 2026-11-23

### Added
- Pool pockets are real holes; potted balls come out in a ball return under the head rail, in the order they fell.
- Snooker pockets are deep nets in notches of the frieze, so the balls inside stay visible.
- A switch for the background sounds (room murmur and clinking glasses); the game sounds stay.

## [1.2.0] - 2026-11-23

### Added
- Ball in hand can be picked up and placed again until the stroke.
- Online: the trays of potted balls survive a reload, and a page of another version is asked to reload instead of playing on.

### Changed
- Balls clack like phenolic resin, with a short filtered knock instead of a ringing tone.
- Potted balls stay visible in their pocket.
- On a phone the aiming hint gets out of the way after the first two strokes; the full controls help is in the pause menu.

## [1.1.0] - 2026-11-23

### Added
- 8-ball rule variant: official (WPA) or pub rules, also online and against the computer.
- Spin and elevation can be reset, and every player keeps their own values.
- Trays at the scoreboard show which balls each player has potted, and a clear note after the break.

### Changed
- The stroke camera keeps every moving ball in view, holds when the balls stop, then returns slowly.
- Slow motion never speeds up a rolling ball on screen.
- Balls drop into the pockets with gravity; new ball, cushion and jaw sounds.

## [1.0.0] - 2026-11-23

### Added
- Launch on billard.celox.io.
- Deterministic billiards physics: sliding and rolling, throw between balls, cushions after Mathavan, spin, squirt, massé and jump shots.
- 8-ball after the WPA rules and snooker after the WPBSA rules.
- A club scene in Three.js with a lamp, a bar, a wooden floor and four quality levels.
- Aiming and striking by mouse, touch and keyboard; aim, top and TV cameras, zoom, replay and slow motion; synthesized sound.
- A computer opponent in four strengths.
- Online duels with a room code; the server checks every stroke.
- Installable as an app, playable offline against the computer.
