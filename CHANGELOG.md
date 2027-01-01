# Changelog

All notable changes to Billard are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/). The game shows this file in its About dialog.

## [1.34.0] - 2027-01-01

### Added

- The camera can be changed, and zoomed, while the opponent plays. It starts with the whole table from above; what you pick stays for the opponent's turns, and your own camera is back when it is your turn.
- The tavern's pint falls in a film: four shots in slow motion, from the glass going over to what is left of it on the floor. It shows the fall as it is being computed, so no two are alike. Any key, tap or button skips it; the game stands still meanwhile.

### Changed

- The glass breaks into pieces of itself: cracks run out from the spot that hit the floor, and every piece tumbles and comes to rest on its own.
- More of the beer reaches the floor: it bursts up in a crown, leaves a dark, wet puddle that mirrors the lamps, and the floor stays covered with pieces and splinters until the next game.

## [1.33.1] - 2027-01-01

### Changed
- Loading screen: a plain bar in the room's colour with the percentage instead of the ball rolling to a pocket.

## [1.33.0] - 2026-12-31

### Added
- Loading screen: a billiard table drawn with chalk, then a real break on it, worked out by the game's own physics and
  different every time. The cue ball rolls along the cushion as the progress and drops when the game is ready. Also in
  the Android app.

### Changed
- The game loads much faster and starts complete: no furniture popping in, no stutter in the first seconds. The picture
  is the same.
- A first visit downloads less before the start; the largest surfaces reach their full sharpness a moment later.
- After the first visit the room is available offline as well, not only the table.
- The tavern's pint, built again: the beer pours out of the falling glass as a stream, spreads over the rail with its
  head on top, runs over the edge, trickles down the cabinet and soaks into the cloth. The glass takes the cube of chalk
  along and breaks into large pieces, small ones and splinters.

### Fixed
- The taped spot on the tavern's cushions looked like a wooden board; it is cloth tape round the cushion now.
- The aiming lines end at the cushion or the pocket instead of running through the rail onto the floor.

## [1.32.0] - 2026-12-31

### Added
- Player statistics: win rate, streaks, pot rate, fouls, play time, results by game and opponent, the last 20 games, the trend over time and the last 100 games, for every player profile.
- The start menu has a "same as last time" button.
- The pint on the dive bar's rail is no longer just decoration.

### Changed
- Potted balls are computed all the way: over the edge, off the leather, through the pocket, along the gully inside the table and down the ball return, where they knock against the balls lying there. No two pots look the same, and a far pocket takes longer than a near one. In snooker they pile up in the net.
- The start menu is redesigned: games, rooms and opponents are picked by picture, and it fits the window without scrolling on computers and phones. Pause menu, settings and achievements follow its look.
- The website is new.

### Fixed
- Signing in with many player profiles could fail because the upload was too large.

## [1.31.0] - 2026-12-31

### Added
- The three rooms are rebuilt in much finer detail: a gentlemen's club with a marble fireplace, chesterfield and chandeliers; a Miami lounge with a night skyline behind the window, art deco walls and a neon flamingo; a dive bar with brick walls, jukebox, arcade cabinet and darts corner.
- Every room has its own light with shadows, and metal, varnish and the balls mirror the room they are in.

### Changed
- Phones draw a sharper picture while the frame rate allows it.
- Touch: a full pull takes a longer way, so the power is easier to set, and the aim magnet lets a finger off a line sooner. Three fingers on the table drop a started pull.
- The aim assists judge a stroke by the full rules, including nominated colours, free balls and jump shots, and only offer targets that pot.
- The computer player is a little gentler at every level.
- The furniture loads after the start: the first visit takes more data (about 12 MB on a phone), play starts before it is complete.

### Fixed
- Reloading for a new version could hang when that click was the first on the page.

## [1.30.0] - 2026-12-14

### Changed
- Pool balls carry sideways motion into pockets on cut shots.
- Balls roll down the sloped return, rebound briefly on contact and settle sooner when the tray is nearly full. The impact sound follows the collision.
- The return hood shades emerging balls, and contact shadows follow the slope of the tray.

## [1.29.0] - 2026-12-14

### Changed
- Touch, in the Android app and in phone browsers: strike as with the mouse. Put a finger on the cue ball (or the cue), pull back and let go; the stroke uses the pull where you let go. Push back to the ball and let go to cancel.
- A second finger resting anywhere makes the pull and the aim fine: the first finger moves a tenth as much. A resting finger plus a moving one is never read as a pinch, so the zoom stays put.
- The help shows recorded clips for touch aim and strike on the green table, like the other steps, in every language.

### Removed
- The browser's touch power rail with Hold, Strike and the crosshair, and the touch practice page.
- The Android power bar, the fine wheel and the setting that moved the bar to the left.

## [1.28.0] - 2026-12-14

### Changed
- Android app: a stroke takes one finger. Grab the cue at the top of the power bar, pull it down for power and let go to strike; the stroke uses the power shown where you let go. Slide back up into the marked area and let go there to cancel. A touch further down the bar does nothing. The old hold-and-strike buttons, the one-hand mode and the crosshair are gone.
- Android app: a fine wheel at the bottom turns the aim ten times slower than a swipe on the table.
- Android app: the power bar sits on the right; a setting moves it to the left. The help and the practice show the new controls.

## [1.27.0] - 2026-12-13

### Added
- Miami light show: the neon tubes on the DJ wall are thicker, change colour and pump on the beat, with a flash on every drop. The coloured club lights, wall washes and mirror-ball glints follow the same colours and beat.
- Four moving-head beams sweep the Miami walls and floor through the haze (high and ultra), never across the table.
- The game is also reachable at pool.celox.io (invite links and the Android app accept both addresses).

### Changed
- The Rocker-Kneipe is dimmer and smokier: lower practical lights, a flickering old bar bulb, more cigarette smoke, and haze from knee height up to a blanket under the ceiling, now on medium quality too.
- Zooming out widens the lens when the camera reaches the room's edge, and the overhead view keeps the table large enough to play.
- Room fittings that block the view of the table fade out softly and independently of each other.
- Redrawn tab icons, a reshaped Club fireplace, and a lighter start menu without the tagline.
- The coloured light effects calm down while a stroke runs and stay still with reduced motion.

### Fixed
- When the room's edge stops the camera, the overview views keep the whole table in the picture (the snooker tv view lost its near corner).
- Room fittings that fade out no longer compile a shader at the first switch to the top or tv camera.

## [1.26.0] - 2026-12-13

### Added
- Flowing neon in Miami, a moving hearth flame in the Club, and a slow neon glow in the Rocker-Kneipe.
- Room invite thumbnails for both tables in each of the three venues.

### Changed
- Refined HUD and menus with location accents and clearer player highlighting.
- Expanded the beginner instructions for aiming, adjusting power and confirming a touch stroke.
- Online turns allow five minutes for a shot or rule decision. Rooms close after six minutes without play activity.
- Pocketed balls follow their incoming angle into the mouth and rebound gently off the pool chute lining.

### Fixed
- Placement and pocket calling fit the full table and the online pocket hint stays below it.
- Opponent aim and guide lines follow the actual cue ball position, including after ball-in-hand and reconnects.

## [1.25.0] - 2026-12-12

### Added
- Interactive touch stroke practice and updated German and English controls videos in the browser and Android app.
- Procedural venue details, including the Club bar fittings, Miami skyline layers and disco reflections, and Rocker-Kneipe barware and amplifier cable.

### Changed
- Touch strokes use a dedicated aim hold, a separate power adjustment, and a fresh tap to strike. The controls support mirrored placement and a one-hand mode.
- The camera shows the table in overview during AI and online opponent turns and returns to the selected view afterwards.
- Refined cloth, ball highlights and lamp atmosphere. Smoke and room effects scale with graphics quality, and the next venue is prepared before a live room swap.

## [1.24.1] - 2026-12-07

### Added
- **Touch fine precision (Web & Android)**: crosshair toggle (`0.1×` single-finger fine aim, auto-resets after stroke) and smooth slide-right power scrubbing (`0.25×` / `0.1×`) on the left power rail, with updated guide texts and re-recorded `touch-aim` / `touch-strike` video clips.
- **Verified Android App Links**: `/.well-known/assetlinks.json`, `android:autoVerify="true"`, and `onNewIntent()` handling so shared online lobby links open directly in the installed Android app (and fall back seamlessly to the browser when not installed).
- **Redesigned bilingual landing page**: showcases all 3D venues (`Grand Hall`, `Vice Lounge`, `Route 66`) with live screenshots, multi-device controls, and all public features.

### Fixed
- **Native bridge state sync**: gated Game Over, decision dialogs, and Snooker colour nomination chips until ball playback completes; fixed off-by-one Snooker colour hexes and Android settings value alignment (`line`/`ghost`, `subtle`).
- **Unified Web & Android labels** across menus, AI difficulty (`Easy`–`Pro`), locations (`Grand Hall`, `Vice Lounge`, `Route 66`), and guides.

## [1.24.0] - 2026-12-06

### Added
- **Bespoke achievement medals**: replaced the generic trophy/lock icons with custom 64×64 SVG medals across five metallic tiers (`bronze`, `silver`, `gold`, `platinum`, `legend`), distinct emblems per feat, count ribbons, radiant rays/glints for higher tiers, and pewter silhouettes for locked achievements.
- **Thematic in-game unlock animations**: each achievement now plays a fitting unlock animation (`pot`, `break`, `flame`, `curve`, `bank`, `jump`, `feather`, `trophy`, `century`, `target`, `night`, `online`) with sheen sweep, ring pulse, and sparkles inside the non-blocking top-right toast.
- **Post-game achievement grid**: achievements unlocked by finishing a frame are now presented together inside the Game Over dialog (spotlight card for one, responsive staggered grid for multiple) with longer celebratory animations and ongoing ambient glow, without blocking “Play again” or “Menu”. Fully respects `prefers-reduced-motion`.

## [1.23.0] - 2026-12-06

### Added
- **„So spielst du“ – animated controls help**: a new ⓘ Help button left of the camera button (key `H`) opens short real gameplay clips for **mouse, touch, keyboard and controller** (aim, strike, spin & cue angle, camera & zoom, placing the ball), one plain sentence per step, the player's device pre-selected. Opens once by itself on the first game from the start menu; the pause menu's “Controls” and the guide open it too. Also in the native Android app (Media3 player, touch + controller).
- `tools/help-clips.mjs` records all 20 clips automatically from the real game (GPU Chrome, real input, drawn pointer / finger / keycaps / mini controller, ffmpeg H.264).
- The server answers byte ranges for `.mp4` (Safari plays video only that way); the service worker leaves the clips to the HTTP cache instead of installing them.

### Changed
- The desktop control bar shows mouse and keyboard side by side (drag / ← →, pull the ball back / Space, wheel / + −, H help); the controls card is split into Mouse, Touch, Keyboard and Mouse + Keyboard.

## [1.22.0] - 2026-12-05

### Added
- **Keyboard-only play**: menus and dialogs follow the arrow keys like the D-pad (←/→ switch segments and sliders, Enter confirms), the 8-ball pocket call walks with the arrows + Enter, snooker colours are nominated with 2–7 (1 = a red on a free ball), `P` pauses, `Q` takes a called pocket back, and practice mode gets `Z` / Backspace (undo) and `N` (re-rack). A top-bar button no longer swallows Space after it was used.

## [1.21.1] - 2026-12-05

### Fixed
- **Android 3D Canvas Loading**: replaced generic `WebViewAssetLoader` MIME guessing with an explicit asset handler setting exact MIME types (`application/javascript`, `image/webp`, `audio/mpeg`, etc.) and `Access-Control-Allow-Origin: *` headers for ES modules and Web Workers, set explicit `MATCH_PARENT` `LayoutParams` on the WebView inside Compose `AndroidView`, wired lifecycle resume/pause, and added immediate native bridge ready push with on-screen error recovery.

### Changed
- **Material 3 Expressive App Icon**: redesigned the Billard app icon as a full Android Adaptive Icon (`background`, `foreground`, and Material You `monochrome` layers) plus matching Web/PWA icons following Material 3 Expressive geometry and contrast guidelines.

## [1.21.0] - 2026-12-05

### Added
- **Native Jetpack Compose Android App**: rebuilt the Android app (`io.celox.billard`) with a 100 % native Jetpack Compose Material 3 UI (adaptive Club / Miami Vice / Dive Bar dark-glass theme, start menu, portrait & landscape smartphone HUD, native haptic touch power rail, interactive cue-ball spin & elevation control, pause/settings/guide/about/decision/lobby/game-over dialogs, and signed self-updater) backed by an offline-bundled 3D WebGL physics engine served via `WebViewAssetLoader`.

## [1.20.3] - 2026-12-05

### Fixed
- **Android App Fullscreen & Navigation**: hardened immersive fullscreen across focus changes, added `DisplayCutout` safe-area inset injection, disabled WebView overscroll/scrollbars/font-scaling distortion, kept all `billard.celox.io` navigation inside the app, hid unsupported WebView Google OAuth links, and mapped the Android Back button to in-game Pause/Escape.
- **Smartphone Start Menu Layout**: compacted the mobile start menu and arranged secondary actions in a 2×2 grid beneath the primary **Play** button so all buttons fit cleanly above the fold on smartphones.

### Changed
- **Smartphone HUD Polish**: widened the touch power rail hit target, compacted landscape prompts and icon-only menu/replay pills so nothing covers the cushions, and disabled accidental native text selection during touch play.

## [1.20.2] - 2026-12-04

### Added
- **Reload State Persistence**: active offline games (2-player, vs AI, training — including ball positions, scores, trays, aim, and camera) as well as the start menu scroll position are now preserved across page reloads via `sessionStorage`.
- **Dedicated Touch Power Rail**: added a sleek left-edge vertical power slider on touch devices with live `%` readout and cancel zone, plus two-finger tap-to-reset zoom, two-finger pull cancel, velocity-adaptive touch aiming, and subtle haptic feedback.

### Changed
- **Compact Smartphone HUD & Mobile Framing**: drastically slimmed the mobile scoreboard, camera pill, spin/elevation panel, and trajectory overlays for portrait and landscape phones, with tighter portrait camera margins and cue-focused top-view zoom.
- **Cleaner Online Menu & Lobby**: eliminated duplicate create/join labels (`Neuer Raum` / `Mit Code` vs `Raum erstellen` / `Raum beitreten`), hid host-controlled game/location pickers when joining, added a pulsing lobby status and tap-to-copy room code card, and unified start menu button spacing.
- **Refined Controller Mapping**: separated aiming (**Left Stick** left/right) from shot power (**Right Stick** pull back / push forward), moved spin to **RB / R1 + Right Stick**, and reset controller power to **0 %** per turn (arms from **3 %** so `A` / `✕` never fires accidentally).

## [1.20.1] - 2026-12-04

### Fixed
- **8-Ball Pocket Call Tracking**: ensured pocket call state and aim caches stay synchronized whenever the called pocket is chosen or changed.

## [1.20.0] - 2026-12-04

### Changed
- **Low-Latency Online Mode**:
  - Replaced the 1.2 s AI-style aim/pull animation for online opponent strokes with a seamless ~0.10 s handoff directly from the streamed live cue pose, eliminating the >1 s desync between both players.
  - Upgraded live aim/pull streaming from 15 Hz to **30 Hz** with instant phase/call switches, eliminated redundant per-frame `firstContact`/DOM churn on incoming live poses, and synchronized strike audio with ball impulse when network RTT exceeds 90 ms.
  - Enabled `TCP_NODELAY` (`setNoDelay(true)`), disabled per-message deflate, raised the per-socket rate headroom (`MAX_RATE = 100`), and disabled nginx WebSocket proxy buffering (`proxy_buffering off; tcp_nodelay on;`).

## [1.19.3] - 2026-12-04

### Fixed
- **10× Precision Mode on Shot Power**: holding **Shift** while pulling back the cue (mouse drag or `Space`) and holding **LB / L1** while adjusting controller shot power now both scale power adjustments by 10× (`0.1×`) for fine dosing.

## [1.19.2] - 2026-12-04

### Changed
- **Compact AI Strength Labels**: renamed *Fortgeschritten* → **Experte** (*Advanced* → **Expert**) so all four difficulty tiers (*Anfänger · Amateur · Experte · Profi*) fit cleanly without clipping.
- **Full 10× Precision Mode**: holding **Shift** (keyboard/mouse) or **LB / L1** (controller) now slows spin (`WASD` / Right Stick) and cue elevation (`↑/↓` / `LT`/`RT`) by 10× as well, matching fine aiming.

## [1.19.1] - 2026-12-04

### Fixed
- Restored keyboard shortcut chord handling while keeping camera key suppression intact.

## [1.19.0] - 2026-12-04

### Changed
- **Adaptive Dark-Glass Menu Redesign**: redesigned all menus, dialogs, scoreboard, and legal pages with a modern smoked-glass obsidian base (`backdrop-filter: blur(22px)`), color-coded venue swatch dots in the location selector, and live location-driven accent themes (`data-location`: warm champagne-gold for **Classic Club**, electric cyan/magenta for **Miami Vice**, and burnished amber-copper for **Rocker-Kneipe**).

## [1.18.0] - 2026-12-04

### Added
- **Physical Rocker-Kneipe Table Imperfections**:
  - Added 3 subtle, visibly worn cloth divots (shallow concave hollows) and 2 visibly gaffer-taped/damaged dead cushion spots directly into the deterministic simulation (`Table.defects`), synced identically across singleplayer, AI, and online multiplayer.
  - Rolling balls gently curve and slow when crossing a worn cloth hollow, and cushions hit on a damaged patch rebound noticeably softer with a subtle dented-nose angle deflection — all 100% physically consistent and deterministic.

## [1.17.0] - 2026-12-04

### Added
- **Ultra-Realistic Grungy Rocker-Kneipe Table & Atmospheric Haze**:
  - Added photorealistic hand-stitched felt repairs (sewn-up tears with angled olive-khaki linen stitches, needle pinholes & tension creases) plus frayed pocket-throat wear on the dive-bar cloth.
  - Placed a battered metal ashtray on the wooden rail rim with crushed stubs, a lit cigarette that physically burns down with a breathing ember & growing ash tip, and fine curling blue-silver smoke tendrils.
  - Placed a grungy, foam-laced tavern pint glass on a stained cardboard coaster on the rail rim whose amber beer & creamy foam head physically slosh with damped spring-pendulum physics on every cue strike.
  - Added exponential atmospheric tavern haze (`FogExp2`) and drifting room-wide smoke layers throughout the Rocker-Kneipe while keeping the playing surface crisp.

## [1.16.1] - 2026-12-04

### Added
- **Sleek Adaptive Control Bar**: displays authentic color-coded PlayStation (`✕`, `○`, `L1`, `L2`/`R2`, `L`/`R`, `↑↓`, `Share`) or Xbox (`A`, `B`, `LB`, `LT`/`RT`, `LS`/`RS`, `↑↓`, `Back`) controller icons immediately when a gamepad is connected, and seamlessly switches to matching dark-frosted keycaps for keyboard & mouse when no controller is connected.

### Changed
- **Controller Spin & Elevation Reset**: pressing **B / ○** while aiming at the table now resets spin and cue elevation directly (in addition to `R3`), while **A / ✕** remains the sole strike button.

## [1.16.0] - 2026-12-03

### Added
- **High-Detail Off-Table Environment Upgrades across All 3 Rooms**:
  - **Classic Club**: ornate Persian lounge carpet, carved mahogany & marble fireplace with animated flickering embers and warm hearth light, mahogany bookcase & championship trophy cabinet, antique Roman-numeral pendulum wall clock, leather wingback armchair with brass standing reading lamp, crystal whiskey decanter & tumblers on a brass tray, and brass picture lights over the oil paintings.
  - **Miami Vice**: crimson velvet-rope brass VIP stanchions, twin emerald-velvet & brass ottomans, sculptural Art Deco glowing floor totem lamps, dual Nero Marquina champagne magnum display pedestals flanking the bar, and studio monitor speakers on stands flanking the DJ booth.
  - **Rocker-Kneipe**: wall-mounted sunburst electric guitar above the Marshall amp, illuminated retro *Metal Pinball* arcade cabinet, stacked brushed-steel beer kegs beside the bar, matte-black biker helmet with smoked visor on the oil drum, and a vintage whiskey bottle on the biker booth table.

## [1.15.2] - 2026-12-03

### Changed
- **Direct Controller Zoom**: D-pad **↑ / ↓** now zooms the camera in and out directly at the table (power remains smooth on Left Stick **↑ / ↓**, fine with **LB / L1**).
- **Immediate Opponent-Left Notice**: when an online opponent leaves during an active game, the remaining player immediately receives a `left` notice and banner (*„… hat den Raum verlassen“*) and the Rematch button disables right away.

## [1.15.1] - 2026-12-03

### Fixed
- **Online Room & Table Sync**: the host's selected room & table theme (`club`, `miami`, `dive`) is now sent on room creation and echoed to the joining player in `room` / `start` / `state` so both players always play in the exact same location on the exact same table (restoring the guest's local preference when returning to the main menu).
- **High-Camera Overhead Ceiling Fade**: ceiling beams, rafters, HVAC ducts, bar overhead fixtures, and the disco ball now fade out completely in high / top / TV camera angles (`camera.position.y > 1.35`) and across a full 5-point table-bed sightline cross so no dark ceiling beam ever slices across the table while playing or spectating.

## [1.15.0] - 2026-12-03

### Added
- **Live Online Multiplayer Sync**: while your opponent takes their turn online, you now see their live cue stick, aiming direction, normal aim guide, pullback, spin/elevation, ball-in-hand cue-ball placement, and called 8-ball pocket in real time (smoothly interpolated, with automatic aim/top camera following).

### Fixed
- **Multiplayer & Spectator Ceiling/Room Transparency**: room and ceiling fixtures blocking the sightline to the cue ball, cue stick, or table bed now fade transparently while spectating your opponent's turn, placing the ball in hand, or watching balls roll too.

## [1.14.1] - 2026-12-03

### Changed
- **Rocker-Kneipe Triple-A Overhaul**:
  - Replaced artificial dark stain blobs and burn dots on the dive-bar felt with a high-res `1024×512` weathered tavern-green wool wear map (organic break/rack play lanes, delicate chalk haze, subtle capillary coaster rings, and richer velvety nap sheen).
  - Upgraded the dive-bar table with riveted aged-brass pocket castings, forged-iron corner L-brackets & leg ferrules, a vintage coin-op push-chute mechanism with red enamel badge, embossed brass plaques, warm distressed tavern oak rails, rich saddle-leather pockets, and antique-brass rim trims on the overhead industrial enamel lamp.
  - Upgraded the Rocker-Kneipe room with high-res PBR bump-mapped brick walls & worn floorboards, smoked antique backbar mirror, brass footrail & shelf rails, detailed 3-tap draft tower with wooden handles & drip tray, wireframe-caged Edison pendants, arched-chrome Wurlitzer jukebox, Marshall guitar amp with gold control panel & power LED, high-res numbered bristle dartboard, rock posters, and a second `"ROCK & ROLL"` neon sign.
  - Replaced circular puff smoke with domain-warped fBm curl-noise cigarette tendrils (cool blue-silver laminar ember ribbons transitioning into warm turbulent plumes), a Fresnel-faded volumetric pool-lamp god-ray cone, slow-rolling overhead haze, and drifting golden dust motes.

### Fixed
- **Controller 8-Ball Pocket Selection**: auto-focuses the first pocket hotspot immediately when calling with a gamepad, adds a high-contrast `.pad-focus` cursor ring that works reliably in Chrome/Safari (where `:focus-visible` ignores gamepad `focus()`), locks navigation strictly to the 6 pockets with smooth edge wrap-around, adds **LB / RB (L1 / R1)** pocket cycling, makes **A / ✕** confirm immediately, and maps **X / □** during aiming to re-open pocket selection.

## [1.14.0] - 2026-12-03

### Added
- Custom **Miami Vice** luxury billiard table: vibrant tournament ocean-blue cloth, mirror-polished piano-black lacquered rails, brushed champagne-gold pocket plates, sparkling iridescent crystal diamond inlays flanking every pocket in the wood rails, deep plum leather pockets, and subtle recessed pink/cyan Art Deco under-apron neon strips.

## [1.13.6] - 2026-12-03

### Changed
- Controller camera switch moved to **Select / Back / Share** (button 8) and updated in controller help & documentation.

## [1.13.5] - 2026-12-03

### Changed
- Controller input mapping refinements.

## [1.13.4] - 2026-12-03

### Changed
- Keyboard shortcut and input handling refinements.

## [1.13.3] - 2026-12-03

### Fixed
- Smoother DJ-style song transitions in **Miami Vice** (`mode: "music"`): plays full 40 s tracks sequentially per song (no abrupt 20 s mid-bar cuts) with a gentle 5.5 s fade-out, 1.5 s quiet-tail overlap, and 4.5 s fade-in so beats never clash.

## [1.13.2] - 2026-12-03

### Added
- Dynamic room-occluder transparency: any room object (bar pendants, overhead stemware rack, disco ball, bar stools, palms, ceiling beams, etc.) obstructing the sightline to the cue stick, cue ball, or aim line smoothly fades out to high transparency (including emissive glow) and fades smoothly back in once clear.

## [1.13.1] - 2026-12-03

### Fixed
- Start menu player-name dropdown positioning (`position: absolute` specificity over `.dd`), keeping the dot, input, chevron button, and opened dropdown menu cleanly aligned inside the modal.

## [1.13.0] - 2026-12-03

### Added
- Location-specific CC0 background ambience for **Miami Vice** (muffled nightclub synthwave/retrowave PA & club crowd) and **Rocker-Kneipe / Dive Bar** (gritty pub crowd & distant blues-rock jukebox), built with equal-power 40 s cross-fades at −24 LUFS, lazy-loaded per location, offline-cached, and smoothly cross-fading when switching locations live.

## [1.12.4] - 2026-12-03

### Changed
- Wider, more flexible camera zoom range (`0.35×` – `3.2×`) across all camera modes.

## [1.12.3] - 2026-12-03

### Fixed
- Wider, higher-angle portrait framing in the mobile Aim camera so table width, side pockets, and surrounding balls remain clearly visible below the scoreboard.

## [1.12.2] - 2026-12-03

### Changed
- Smoother aiming assist detent lock and clean break-free release.

## [1.12.1] - 2026-12-03

### Changed
- Maximum-detail graphics overhaul across all three locations:
  - **Rocker-Kneipe / Dive Bar:** realistic volumetric drifting cigarette smoke rising from pulsing lit cigarettes in metal ashtrays + subtle smoky haze drifting through the warm pool-lamp cone, 3 darts stuck in the dartboard with chalkboard, exposed wall conduit & fuse box, shot glasses, bar towel, tip jar, and neon sign chains.
  - **Club:** printed bottle labels & metallic foil neck capsules, brass shelf rails, crystal whiskey tumblers with coasters, oxblood leather barstools, coffered oak ceiling beams, framed vintage billiard oil paintings, mahogany wall cue rack with 6 cues, wooden scoreboard, and Chesterfield leather lounge sofa with brass side lamp.
  - **Miami Vice:** overhead brushed-brass stemware rack with hanging crystal glasses, chrome cocktail shaker & ice bucket, DJ tonearms & headphones, emerald velvet VIP throw pillows, and gently rotating mirror disco ball.

## [1.12.0] - 2026-12-03

### Added
- New **Rocker-Kneipe / Dive Bar** location: dark, gritty roadhouse atmosphere with weathered soot-stained brick walls, scuffed timber floorboards, exposed rafters & rusted HVAC ducting, scarred oak & corrugated-iron bar with beer taps, pint glasses, bottles & vintage red neon sign, battered jukebox, guitar amp stack, wall cue rack, dartboard cabinet, crooked rock gig posters, barred cellar window, cracked vinyl booth, and a heavily worn dive-bar pool/snooker table (faded, beer-stained, chalk-scuffed & cigarette-burned felt, dull battered wood rails, tarnished pocket plates, and dim smoky tungsten lamp).

## [1.11.6] - 2026-12-03

### Changed
- Account authentication refinements.

## [1.11.5] - 2026-12-03

### Changed
- Aiming assist feel and directional feedback refinements.

## [1.11.4] - 2026-12-03

### Changed
- Photorealistic **Miami Vice** nightclub overhaul: veined Nero Marquina marble bar counter & VIP table, padded leather bar armrest, fluted walnut & brass bar front, smoked ribbed glass & backlit honey-onyx backbar, authentic tinted-glass liquor bottles with printed paper labels & metallic neck foils, transparent crystal cocktail & rocks glasses with liquid and coasters, smoked-glass warm brass pendants, upholstered leather & brass barstools, channel-tufted velvet VIP banquette, and atmospheric Brickell / Ocean Drive night skyline.

## [1.11.3] - 2026-12-03

### Changed
- Animated HUD feedback and live pull-back responsiveness refinements.

## [1.11.2] - 2026-12-03

### Changed
- Richer **Miami Vice** nightclub details: panoramic Ocean Drive twilight skyline window with Art Deco brass mullions, raised DJ booth with twin turntables, PA speakers & glowing equalizer wall, fluted brass bar front with cocktails, U-shaped velvet VIP lounge with cocktail table & neon sunburst sculpture, coffered ceiling with mirror disco ball, brass floor inlay, and lush two-tier corner palms.

## [1.11.1] - 2026-12-03

### Fixed
- Dynamic pull-back preview updates smoothly both backward and forward, with resting-position rings showing exact roll distance.

## [1.11.0] - 2026-12-03

### Added
- New **Miami Vice** nightclub location (GTA 6 / Vice City aesthetic): glossy midnight terrazzo floor, hot-pink & electric-cyan neon ceiling coves and Art Deco wall arches, backlit synthwave sunset & palm VIP bar, velvet lounge booths, corner palm planters, and a neon-accented nightclub lamp.
- Live location switcher (**Club** / **Miami Vice**) in the start menu and settings (switches instantaneously without resetting a running frame).

## [1.10.11] - 2026-12-03

### Fixed
- Aiming preview stroke power scaling and release pull matching.

## [1.10.10] - 2026-12-03

### Changed
- Subtler preview line styling.

## [1.10.9] - 2026-12-03

### Changed
- Aiming assist refinements.

## [1.10.8] - 2026-12-03

### Changed
- Aiming preview precision and HUD refinements.

## [1.10.7] - 2026-12-03

### Changed
- Touch input refinements on mobile devices.

## [1.10.6] - 2026-12-03

### Changed
- Aiming preview line rendering and documentation updated.

## [1.10.5] - 2026-12-03

### Changed
- Aiming preview visual polish and HUD refinements.

## [1.10.4] - 2026-12-03

### Changed
- Aiming preview and controller refinements.

## [1.10.3] - 2026-12-03

### Changed
- Cleaner Players & Achievements header: compact Google account bar with a custom "Account" dropdown (sync, export, sign out, delete) and custom player selector & actions dropdowns.
- Replaced all native browser dialogs (`prompt`, `confirm`) and `<datalist>` dropdowns with styled custom dialogs and custom dropdown menus throughout the app.

## [1.10.2] - 2026-12-03

### Changed
- Refined menu and Players & Achievements styling: proper spacing between achievement groups, pill counters with progress highlights, gold-accented account card, glass backdrop and subtle club-style framing across menus.

## [1.10.1] - 2026-12-03

### Added
- Google sign-in and player management bar directly in the start menu, plus player name autocomplete from saved profiles.
- Add new player profiles directly from the Players & Achievements dialog (even before playing a stroke), and trigger a manual sync.
- Version number shown at the bottom of the start and pause menus.

### Changed
- Account controls and player management sit at the top of the Players & Achievements dialog instead of below all 100 achievements.

### Fixed
- The service worker no longer intercepts `/api/*` requests (Google OAuth redirects and account sync).

## [1.10.0] - 2026-12-01

### Added
- 100 achievements in twelve groups, from the first stroke to a 147: counted after every stroke for the players at this device, kept in the browser, shown as a small card when one unlocks and listed under „Erfolge“ in the start and pause menus, with the date or the progress towards it.
- Players: every name from the start menu becomes a player with its own counters and achievements; rename and delete them in the overview.
- Optional account with Google sign-in: players and achievements sync across devices (the larger counter per field, the earlier unlock date). Only an ID from Google is stored, no e-mail or name; sign out, export and delete the account yourself.

### Changed
- The privacy notice describes the achievements and the account.

## [1.9.0] - 2026-12-01

### Added
- Four spectator cameras round the table: at the long side, across the table, at the foot corner and behind the foot end. The camera button and key C cycle through them after aim, top and tv; on a phone held upright they look along the table from its ends.

### Changed
- Potting on the pool table looks real from every camera, also from the top: the ball drops onto the floor of the pocket's chute in sight, darkens, and rolls out under the rail before it comes back in the ball return (it used to stay bright in a black hole and vanish).

## [1.8.1] - 2026-12-01

### Fixed
- After a change of turn the cue pointed at the nearest ball, also one the player may not hit first (the opponent's group, the 8 too early, a red while a colour is on). It now points at the nearest ball the player on turn may hit and the cue ball sees directly.

## [1.8.0] - 2026-12-01

### Changed
- The physics uses measured values where the game had its own: the friction between two balls falls with their slip speed (Alciatore's fit to Marlow's measurements), so a slow cut throws the object ball more than a hard one (half-ball stun: 4.8° slow, 3.6° medium, 1.7° fast — it was 3.4° at every speed).
- The cushions are the ones Mathavan et al. measured (restitution 0.98, friction 0.14): a rolling ball comes off a cushion with about 92–95 % of its speed instead of 73 %.
- Snooker cushions sit higher than pool cushions (contact at 70 % of the ball's height instead of 63.5 %).
- Side spin wears off at 12–13 rad/s² instead of 19–21 (measured: 10–17).
- The computer has two more safety strokes (softer, and with a little follow), so it does not scratch off a cluster with the livelier cushions.

## [1.7.1] - 2026-12-01

### Changed
- The pool ball return is a recording too: a microphone inside a pool table, the ball dropping into the channel and rolling down it, four takes played in turn.

## [1.7.0] - 2026-12-01

### Added
- Real recordings for the game's hits: the cue tip on the cue ball, ball against ball, ball against cushion and a ball dropping into a pool or snooker pocket. Each hit plays the recording made at its strength (a soft kiss is a soft recording, not a loud one turned down), slightly detuned so no two hits sound the same. Without the files the hits are synthesized as before.
- Animations on every interaction: buttons press in, the gold marker of a choice glides to the new option, dialogs sink away when they close, a dialog over another lets the one below step back, rows the mode brings in slide in.

### Changed
- The start menu and the settings share one spacing grid: the same row heights, the same gaps between groups, one dialog width; four options sit in one row on a wide screen and two by two on a phone, „Grafik“ as „Automatisch“ over the four levels, the volume in a row like the others.
- The aim camera keeps the cue ball, the ghost ball and the object ball clear of the scoreboard, the hints and the spin panel, also on long shots, with a raised cue and on a phone; short shots look as before, the zoom still works.
- The HUD's place is measured on every side: the spin panel in a corner costs a strip, not a band across the picture. The foul banner and the slow-motion badge sit in the HUD's band at the top instead of over the balls. On a phone held sideways the hints go to the bottom centre.

### Fixed
- The start menu opened scrolled down to „Spielen“ on a phone, its title cut off.
- The update notice „Neue Version – neu laden“ lay under the menu's backdrop and could not be tapped.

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
