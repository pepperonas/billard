/**
 * Bilingual content for the Billard landing page (DE at `/`, EN at `/en/`).
 * Strictly describes public gameplay, physics, venues, modes, controller/touch UX, and Android app — no secrets.
 */
export const CONTENT = {
  de: {
    lang: 'de',
    altLang: 'en',
    altUrl: '/en/',
    altLabel: 'EN',
    title: 'Billard – 8-Ball & Snooker mit echter 3D-Physik',
    description:
      '8-Ball (WPA & Kneipenregeln) und Snooker mit echter 3D-Physik im Browser oder als Android-App – lokal zu zweit, gegen den Computer oder im Online-Duell.',
    nav: {
      features: 'Features',
      venues: 'Schauplätze',
      android: 'Android-App',
      play: 'Jetzt spielen',
    },
    hero: {
      eyebrow: '8-Ball · Snooker · 3D-Physik',
      h1: 'Billard wie am echten Tisch.',
      lead:
        'Echte Kugelphysik mit Effet, Rückläufer, Bogenstoß und Bandenabprall – sofort im Browser oder als native Android-App mit automatischen Updates. Kostenlos, werbefrei, ohne Anmeldung.',
      ctaPlay: 'Im Browser spielen',
      ctaAndroid: 'Android-App laden',
      ctaMeta: 'Kostenlos · Kein Tracking · Web & Android',
      heroAlt: 'Aufgebaute Billardkugeln auf grünem Tuch im Classic Club',
    },
    highlights: [
      { k: '8-Ball & Snooker', v: 'Offizielle WPA-Regeln, Kneipenregeln und vollständiges Snooker mit 15 Roten und Farben.' },
      { k: 'Echte Physik', v: 'Gleiten, Rollen, Effet, Nachläufer, Rückläufer, Queue-Neigung und realistische Taschen- & Bandenphysik.' },
      { k: 'Online & Lokal', v: 'Zu zweit am Gerät, gegen 4 Computer-Stufen (Anfänger bis Profi), Training oder Online-Duell per Raumcode.' },
      { k: 'Maus, Touch & Pad', v: 'Optimierte Touch-Steuerung mit Kraft-Leiste sowie automatische PlayStation- & Xbox-Controller-Erkennung.' },
    ],
    features: {
      eyebrow: 'Spielgefühl',
      title: 'Gebaut für präzise Stöße',
      items: [
        {
          tag: 'Physik',
          title: 'Deterministische 3D-Simulation',
          text: 'Jeder Stoß wird physikalisch berechnet – inklusive Effet-Kurve, Reibung zwischen Gleiten und Rollen, Masse-Bogenstoß und Kugelrückgabe.',
          img: 'pool-kugelrueckgabe.jpg',
          alt: 'Kugelrückgabe am Pool-Tisch',
        },
        {
          tag: 'Controller',
          title: 'PlayStation & Xbox direkt bereit',
          text: 'Linker Stick zielt, rechter Stick dosiert die Stoßkraft ab 3 %, R1/RB + rechter Stick setzt Effet, L1/LB schaltet 10× Feinjustierung zu.',
          img: 'controller-kraft.jpg',
          alt: 'Zielkamera mit Controller-Kraftanzeige',
        },
        {
          tag: 'Snooker',
          title: '12-Fuß-Tisch mit echtem Regelwerk',
          text: 'Komplettes Snooker mit Free Ball, Miss, Farbansage, Break-Zähler, verbleibenden Punkten und echten Taschennetzen.',
          img: 'snooker-film.png',
          alt: 'Snooker-Tisch im Classic Club',
        },
        {
          tag: 'Online-Duell',
          title: 'Raum erstellen, Link teilen, losspielen',
          text: 'Live-Übertragung mit niedriger Latenz, Schussuhr, automatischem Wiederverbinden und nahtlosem Fortsetzen nach dem Neuladen.',
          img: 'pool-tv-spiel.jpg',
          alt: '8-Ball-Partie in der TV-Kamera',
        },
      ],
    },
    venues: {
      eyebrow: 'Atmosphäre',
      title: 'Drei Schauplätze mit eigenem Charakter',
      items: [
        {
          dot: 'club',
          name: 'Classic Club',
          text: 'Warmes Kirschholz, klassisches Turniertuch, ruhige Club-Beleuchtung und gedämpfte Bar-Akustik.',
        },
        {
          dot: 'miami',
          name: 'Miami Vice',
          text: 'Elektrisches Cyan & Magenta, leuchtende Akzente und moderne Nachtclub-Atmosphäre.',
        },
        {
          dot: 'dive',
          name: 'Rocker-Kneipe',
          text: 'Raue Kneipen-Atmosphäre mit charakteristischem Tuch, leichtem Dunst und authentischem Bar-Feeling.',
        },
      ],
    },
    android: {
      eyebrow: 'Android-App',
      title: 'Direkt als APK – inklusive Auto-Update',
      lead:
        'Spiele im randlosen Vollbild auf Android-Smartphones und Tablets mit voller Controller- & Touch-Unterstützung. Die App prüft selbstständig auf neue Versionen und verifiziert jedes Update per SHA-256 und Signatur-Zertifikat.',
      downloadBtn: 'APK herunterladen',
      fallbackBtn: 'Download vorbereiten …',
      versionLabel: 'Version',
      sizeLabel: 'Größe',
      minAndroidLabel: 'Ab Android',
      shaLabel: 'SHA-256',
      stepsTitle: 'So installierst du die App',
      steps: [
        'APK über den Button oben herunterladen.',
        'Datei antippen und „Aus dieser Quelle installieren“ einmalig erlauben.',
        'Fertig – künftige Updates meldet die App automatisch im Spiel.',
      ],
    },
    footer: {
      play: 'Im Browser spielen',
      changelog: 'Änderungen',
      privacy: 'Datenschutz',
      imprint: 'Impressum',
      source: 'Quelltext',
      by: 'Von Martin Pfeffer · celox.io · Freie Software (MIT)',
    },
  },
  en: {
    lang: 'en',
    altLang: 'de',
    altUrl: '/',
    altLabel: 'DE',
    title: 'Billard – 8-Ball & Snooker with Real 3D Physics',
    description:
      '8-Ball (WPA & pub rules) and Snooker with real 3D physics in your browser or as an Android app – local 2-player, vs AI, training, or online duels.',
    nav: {
      features: 'Features',
      venues: 'Venues',
      android: 'Android App',
      play: 'Play now',
    },
    hero: {
      eyebrow: '8-Ball · Snooker · 3D Physics',
      h1: 'Pool that feels like real cloth.',
      lead:
        'True ball physics with spin, draw, massé, and rail rebound – play instantly in your browser or install the native Android app with built-in signed self-updates. Free, ad-free, no sign-up required.',
      ctaPlay: 'Play in Browser',
      ctaAndroid: 'Download Android APK',
      ctaMeta: 'Free · No tracking · Web & Android',
      heroAlt: 'Racked pool balls on green cloth in the Classic Club',
    },
    highlights: [
      { k: '8-Ball & Snooker', v: 'Official WPA rules, pub rules, and full 15-red Snooker with colours, breaks, and fouls.' },
      { k: 'Real Physics', v: 'Sliding, rolling, side spin, follow, draw, cue elevation, and realistic pocket & cushion rebound.' },
      { k: 'Online & Local', v: 'Pass-and-play, 4 AI tiers (Beginner to Pro), free training, or instant online rooms via code/link.' },
      { k: 'Mouse, Touch & Pad', v: 'Dedicated touch power rail and automatic PlayStation & Xbox controller detection with native glyphs.' },
    ],
    features: {
      eyebrow: 'Gameplay',
      title: 'Built for clean, precise shots',
      items: [
        {
          tag: 'Physics',
          title: 'Deterministic 3D Simulation',
          text: 'Every shot is physically simulated – including spin swerve, sliding-to-rolling transition, cue elevation, and ball return.',
          img: 'pool-kugelrueckgabe.jpg',
          alt: 'Pool table ball return tray',
        },
        {
          tag: 'Controller',
          title: 'PlayStation & Xbox Ready',
          text: 'Left stick aims, right stick sets shot power from 3%, hold R1/RB + right stick for spin, and hold L1/LB for 10× fine precision.',
          img: 'controller-kraft.jpg',
          alt: 'Aim camera with controller power readout',
        },
        {
          tag: 'Snooker',
          title: 'Full 12-Foot Table & Rules',
          text: 'Complete Snooker with free ball, miss, colour nomination, break counter, remaining points, and woven pocket nets.',
          img: 'snooker-film.png',
          alt: 'Snooker table in the Classic Club',
        },
        {
          tag: 'Online Duel',
          title: 'Create Room, Share Link, Play',
          text: 'Low-latency live pose streaming, shot clock, automatic reconnect, and seamless resume across page reloads.',
          img: 'pool-tv-spiel.jpg',
          alt: '8-Ball match in TV camera view',
        },
      ],
    },
    venues: {
      eyebrow: 'Atmosphere',
      title: 'Three Venues with Distinct Mood',
      items: [
        {
          dot: 'club',
          name: 'Classic Club',
          text: 'Warm cherry wood, tournament cloth, calm overhead lighting, and subtle lounge acoustics.',
        },
        {
          dot: 'miami',
          name: 'Miami Vice',
          text: 'Electric cyan & magenta accents, neon glow, and crisp late-night lounge ambiance.',
        },
        {
          dot: 'dive',
          name: 'Rocker-Kneipe',
          text: 'Grungy dive-bar character with worn cloth feel, atmospheric haze, and authentic tavern sound.',
        },
      ],
    },
    android: {
      eyebrow: 'Android App',
      title: 'Direct APK Download – With Self-Updates',
      lead:
        'Play edge-to-edge fullscreen on Android phones and tablets with full controller and touch support. The app checks for new releases automatically and verifies every update via SHA-256 and signing certificate.',
      downloadBtn: 'Download APK',
      fallbackBtn: 'Preparing download …',
      versionLabel: 'Version',
      sizeLabel: 'Size',
      minAndroidLabel: 'Android',
      shaLabel: 'SHA-256',
      stepsTitle: 'How to install',
      steps: [
        'Download the APK using the button above.',
        'Tap the file and allow “Install unknown apps” once for your browser.',
        'Done – future updates are announced and verified right inside the app.',
      ],
    },
    footer: {
      play: 'Play in Browser',
      changelog: 'Changelog',
      privacy: 'Privacy',
      imprint: 'Imprint',
      source: 'Source Code',
      by: 'By Martin Pfeffer · celox.io · Free Software (MIT)',
    },
  },
}
