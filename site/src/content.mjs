/**
 * Bilingual content for the Billard landing page (DE at `/`, EN at `/en/`).
 * Strictly describes public gameplay, physics, venues, devices, modes, achievements, help clips, and Android app — no secrets.
 */
export const CONTENT = {
  de: {
    lang: 'de',
    altLang: 'en',
    altUrl: '/en/',
    altLabel: 'EN',
    title: 'Billard – 8-Ball & Snooker mit echter 3D-Physik',
    description:
      '8-Ball (WPA & Kneipenregeln) und Snooker mit echter 3D-Physik in 3 Schauplätzen – auf Desktop, Tablet, Smartphone und mit Controller, im Browser oder als Android-App.',
    nav: {
      venues: 'Schauplätze',
      devices: 'Alle Geräte',
      features: 'Funktionen',
      android: 'Android-App',
      play: 'Jetzt spielen',
    },
    hero: {
      eyebrow: '8-Ball · Snooker · 3D-Physik · Web & Android',
      h1: 'Billard wie am echten Tisch.',
      lead:
        'Echte Kugelphysik mit Effet, Rückläufer, Bogenstoß und Bandenabprall in drei stimmungsvollen 3D-Locations – sofort im Browser auf jedem Gerät oder als native Android-App. Kostenlos, werbefrei, ohne Anmeldung.',
      ctaPlay: 'Im Browser spielen',
      ctaAndroid: 'Android-App laden',
      ctaMeta: 'Kostenlos · Kein Tracking · Desktop, Tablet, Handy & Controller',
      heroAlt: 'Aufgebaute Billardkugeln auf grünem Tuch in der Grand Hall',
    },
    highlights: [
      { k: '8-Ball & Snooker', v: 'Offizielle WPA-Regeln, Kneipenregeln und vollständiges 12-Fuß-Snooker mit 15 Roten, Farben, Free Ball und Miss.' },
      { k: 'Echte 3D-Physik', v: 'Gleiten, Rollen, Effet, Nachläufer, Rückläufer, Queue-Neigung, 7 Kameras, automatische Zeitlupe und Replay.' },
      { k: 'Lokal, KI & Online', v: '2 Spieler am Gerät, 4 KI-Stufen (Leicht bis Profi), freies Training oder Online-Duell per Raumcode und Link.' },
      { k: 'Alle Geräte & Eingaben', v: 'Maus, Tastatur, Touch (an der Kugel ziehen wie mit der Maus) sowie PlayStation- und Xbox-Controller.' },
    ],
    venues: {
      eyebrow: 'Atmosphäre',
      title: 'Drei Locations mit eigenem Charakter',
      lead: 'Wähle deinen Tisch – jede Location bringt eigene Beleuchtung, Materialien, Raumakustik und Tisch-Stimmung mit.',
      items: [
        {
          dot: 'club',
          tag: 'Turnier-Salon',
          name: 'Grand Hall',
          img: 'venue-club.jpg',
          alt: 'Billardtisch in der Grand Hall mit Kirschholz und warmer Club-Beleuchtung',
          text: 'Warmes Kirschholz und Messing, ein hinterleuchtetes Flaschenregal und ein flackerndes Kaminfeuer.',
        },
        {
          dot: 'miami',
          tag: 'VIP-Nightclub',
          name: 'Vice Lounge',
          img: 'venue-miami.jpg',
          alt: 'Billardtisch in der Vice Lounge mit Cyan- und Magenta-Neonbeleuchtung',
          text: 'Cyan und Magenta fließen durch die Neonröhren. Über der Marmorbar wandern die Reflexe der Diskokugel, dahinter leuchtet die Skyline.',
        },
        {
          dot: 'dive',
          tag: 'Roadhouse-Bar',
          name: 'Route 66',
          img: 'venue-dive.jpg',
          alt: 'Billardtisch vor der Zapfanlage und dem Flaschenregal der Route 66 Bar',
          text: 'Backstein, sanft pulsierendes Barneon, eine Zapfanlage und ein bespieltes Tuch mit Kreidespuren.',
        },
      ],
    },
    devices: {
      eyebrow: 'Überall spielbar',
      title: 'Auf jedem Gerät – mit deiner Lieblingssteuerung',
      lead: 'Ob kurz am Handy, entspannt am Laptop, komplett per Tastatur oder mit Controller auf dem Sofa: Billard passt sich automatisch an.',
      items: [
        {
          tag: 'Web & PWA',
          title: 'Desktop & Laptop',
          text: 'Sofort im Browser ohne Installation oder als App installierbar. Mit der Maus ziehen zum Zielen und Stoßen – oder kombiniert: mit der Maus zielen und mit der Leertaste stoßen.',
        },
        {
          tag: 'Handy & Tablet',
          title: 'Touch wie mit der Maus',
          text: 'Im Hoch- und Querformat den Finger auf die weiße Kugel legen, nach hinten ziehen und loslassen – wie mit der Maus. Ein zweiter Finger, der liegen bleibt, macht Zielen und Ziehen fein. Dazu Zwei-Finger-Zoom und Effet.',
        },
        {
          tag: 'Ohne Maus',
          title: 'Vollständige Tastatur-Steuerung',
          text: 'Komplett per Tastatur spielbar: Pfeiltasten zum Zielen, Umschalttaste für Feinjustierung, W A S D für Effet, Leertaste zum Stoßen, 1–6 für Ansagen und Menü-Navigation.',
        },
        {
          tag: 'Plug & Play',
          title: 'PlayStation & Xbox Controller',
          text: 'Automatische Erkennung mit passenden Symbolen (✕ ○ □ △ / A B X Y). Linker Stick zielt, rechter Stick dosiert die Kraft, R1/RB setzt Effet, L1/LB zielt 10× feiner.',
        },
      ],
    },
    features: {
      eyebrow: 'Alle Funktionen',
      title: 'Gebaut für präzise Stöße und lange Abende',
      items: [
        {
          tag: 'Physik',
          title: 'Deterministische 3D-Simulation',
          text: 'Jeder Stoß wird physikalisch berechnet – inklusive Effet-Kurve, Reibung zwischen Gleiten und Rollen, Masse-Bogenstoß, Bandenabprall und Kugelrückgabe.',
          img: 'pool-kugelrueckgabe.jpg',
          alt: 'Kugelrückgabe am Pool-Tisch',
        },
        {
          tag: 'Snooker',
          title: '12-Fuß-Tisch mit echtem Regelwerk',
          text: 'Komplettes Snooker mit Free Ball, Miss, Farbansage, Break-Zähler, verbleibenden Punkten, wiederaufgesetzter Schwarzer und echten Taschennetzen.',
          img: 'snooker-film.png',
          alt: 'Snooker-Tisch in der Grand Hall',
        },
        {
          tag: 'Online-Duell',
          title: 'Raum erstellen, Link teilen, losspielen',
          text: 'Einladungen zeigen den gewählten Tisch. Du siehst live, wo dein Gegenüber die Weiße setzt und wohin es zielt. Pro Zug habt ihr fünf Minuten.',
          img: 'pool-taschenwahl.jpg',
          alt: 'Taschenwahl im 8-Ball mit sechs nummerierten Taschen',
        },
        {
          tag: 'Präzision',
          title: 'Feine Dosierung & volle Kontrolle',
          text: 'Einstellbare Ziellinie (Aus, Kurz, Lang), 10× Fein-Modus auf allen Eingabegeräten, Ball in Hand jederzeit umsetzbar und exakte Effet- & Neigungskontrolle.',
          img: 'controller-kraft.jpg',
          alt: 'Zielkamera mit Kraftanzeige',
        },
      ],
      more: [
        {
          title: 'Erfolge & Medaillen',
          text: 'Gestufte Bronze-, Silber-, Gold- und Platin-Medaillen mit animierten Freischaltungen im Spiel – lokal gespeichert oder optional per Google-Konto über Geräte synchronisiert.',
        },
        {
          title: '7 Kameras, Zeitlupe & Replay',
          text: 'Zielkamera, Draufsicht, TV und vier Zuschauerperspektiven. Beim Gegnerzug zeigt die Kamera den ganzen Tisch und die Ziellinie, sobald die Richtung vorliegt. Knappe Situationen laufen in Zeitlupe und jeder Stoß lässt sich wiederholen.',
        },
        {
          title: 'Video-Anleitung „So spielst du“',
          text: 'Kurze echte Gameplay-Clips für Maus, Touch, Tastatur und Controller zeigen Zielen, Stoßen, Effet, Kamera und Ball in Hand direkt im Spiel.',
        },
        {
          title: '4 KI-Stufen & Training',
          text: 'Spiele gegen die KI (Leicht, Mittel, Stark, Profi) oder übe frei im Training mit Zurück-Button, Kugeln frei verschieben und schnellem Neu-Aufstellen.',
        },
      ],
    },
    android: {
      eyebrow: 'Android-App',
      title: 'Native Android-App – inklusive Auto-Update',
      lead:
        'Spiele im randlosen Vollbild auf Android-Smartphones und Tablets mit eingebetteter Offline-3D-Engine, voller Controller- & Touch-Unterstützung und Material-3-Oberfläche. Die App prüft selbstständig auf neue Versionen und verifiziert jedes Update per SHA-256 und Signatur-Zertifikat.',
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
        'Fertig – künftige Updates meldet und prüft die App automatisch.',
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
      '8-Ball (WPA & pub rules) and Snooker with real 3D physics across 3 distinct 3D venues – play on desktop, tablet, phone, or with a controller in your browser or as an Android app.',
    nav: {
      venues: 'Venues',
      devices: 'Devices',
      features: 'Features',
      android: 'Android App',
      play: 'Play now',
    },
    hero: {
      eyebrow: '8-Ball · Snooker · 3D Physics · Web & Android',
      h1: 'Pool that feels like real cloth.',
      lead:
        'True ball physics with spin, draw, massé, and rail rebound across three atmospheric 3D venues – play instantly in your browser on any device or install the native Android app. Free, ad-free, no sign-up required.',
      ctaPlay: 'Play in Browser',
      ctaAndroid: 'Download Android APK',
      ctaMeta: 'Free · No tracking · Desktop, Tablet, Phone & Controller',
      heroAlt: 'Racked pool balls on green cloth in the Grand Hall',
    },
    highlights: [
      { k: '8-Ball & Snooker', v: 'Official WPA rules, pub rules, and full 12-foot Snooker with 15 reds, colours, free ball, and miss.' },
      { k: 'Real 3D Physics', v: 'Sliding, rolling, side spin, follow, draw, cue elevation, 7 cameras, automatic slow motion, and replay.' },
      { k: 'Local, AI & Online', v: '2 players on one device, 4 AI levels (Easy to Pro), free practice, or instant online rooms via code/link.' },
      { k: 'Every Device & Input', v: 'Mouse, keyboard, touch (pull the cue ball back, just like the mouse), and PlayStation and Xbox controllers.' },
    ],
    venues: {
      eyebrow: 'Atmosphere',
      title: 'Three Venues with Distinct Character',
      lead: 'Pick your table – every venue brings its own lighting, materials, room acoustics, and table mood.',
      items: [
        {
          dot: 'club',
          tag: 'Classic Salon',
          name: 'Grand Hall',
          img: 'venue-club.jpg',
          alt: 'Billiard table in the Grand Hall with cherry wood and warm club lighting',
          text: 'Warm cherry wood and brass, a backlit bottle display, and a flickering fireplace.',
        },
        {
          dot: 'miami',
          tag: 'VIP Nightclub',
          name: 'Vice Lounge',
          img: 'venue-miami.jpg',
          alt: 'Billiard table in Vice Lounge with cyan and magenta neon lighting',
          text: 'Cyan and magenta flow through the neon tubes. Disco reflections drift above the marble bar against a lit skyline.',
        },
        {
          dot: 'dive',
          tag: 'Roadhouse Bar',
          name: 'Route 66',
          img: 'venue-dive.jpg',
          alt: 'Billiard table in front of the beer taps and bottle shelf at Route 66',
          text: 'Weathered brick, softly pulsing bar neon, a draught tower, and worn cloth with chalk marks.',
        },
      ],
    },
    devices: {
      eyebrow: 'Play Anywhere',
      title: 'On Every Device – With Your Favourite Controls',
      lead: 'Quick frame on your phone, relaxed match on a laptop, keyboard-only, or controller on the couch: Billard adapts automatically.',
      items: [
        {
          tag: 'Web & PWA',
          title: 'Desktop & Laptop',
          text: 'Play instantly in any browser or install as a PWA. Drag with the mouse to aim and strike – or combine both: aim with the mouse and strike with the Space bar.',
        },
        {
          tag: 'Phone & Tablet',
          title: 'Touch Like the Mouse',
          text: 'In portrait or landscape, put a finger on the cue ball, pull back and let go – just like the mouse. A second finger resting anywhere makes aiming and pulling fine. Plus pinch zoom and spin.',
        },
        {
          tag: 'No Mouse Needed',
          title: 'Full Keyboard-Only Play',
          text: 'Playable end-to-end with just a keyboard: arrow keys to aim, Shift for fine precision, W A S D for spin, Space to strike, 1–6 to call pockets, and full menu navigation.',
        },
        {
          tag: 'Plug & Play',
          title: 'PlayStation & Xbox Controllers',
          text: 'Automatic detection with native glyphs (✕ ○ □ △ / A B X Y). Left stick aims, right stick sets power, R1/RB adds spin, L1/LB enables 10× fine precision.',
        },
      ],
    },
    features: {
      eyebrow: 'All Features',
      title: 'Built for Clean Shots and Long Evenings',
      items: [
        {
          tag: 'Physics',
          title: 'Deterministic 3D Simulation',
          text: 'Every shot is physically simulated – including spin swerve, sliding-to-rolling friction, massé elevation, rail rebound, and ball return.',
          img: 'pool-kugelrueckgabe.jpg',
          alt: 'Pool table ball return tray',
        },
        {
          tag: 'Snooker',
          title: 'Full 12-Foot Table & Rules',
          text: 'Complete Snooker with free ball, miss, colour nomination, break counter, remaining points, respotted black, and woven pocket nets.',
          img: 'snooker-film.png',
          alt: 'Snooker table in the Grand Hall',
        },
        {
          tag: 'Online Duel',
          title: 'Create Room, Share Link, Play',
          text: 'Your invite shows the selected table. See where your opponent places the cue ball and aims in real time. You have five minutes per turn.',
          img: 'pool-taschenwahl.jpg',
          alt: '8-ball pocket selection with six numbered pockets',
        },
        {
          tag: 'Precision',
          title: 'Fine Control on Every Shot',
          text: 'Configurable aiming guide (Off, Short, Full), 10× fine mode across all inputs, repeatable ball-in-hand placement, and exact spin & cue elevation.',
          img: 'controller-kraft.jpg',
          alt: 'Aim camera with power readout',
        },
      ],
      more: [
        {
          title: 'Achievements & Medals',
          text: 'Tiered bronze, silver, gold, and platinum SVG medals with animated in-game unlocks – saved locally or optionally synced across devices via Google sign-in.',
        },
        {
          title: '7 Cameras, Slow-Mo & Replay',
          text: 'Aim, overhead, TV, and four spectator views. During an opponent’s turn, the camera shows the whole table and draws the aim line when available. Close calls trigger slow motion, and any shot can be replayed.',
        },
        {
          title: 'Interactive Video Guide',
          text: '“How to play” walks through aiming, striking, spin, camera, and ball in hand with short real gameplay clips for mouse, touch, keyboard, and controller.',
        },
        {
          title: '4 AI Levels & Practice',
          text: 'Challenge the AI (Easy, Medium, Hard, Pro) or practise freely with Undo, drag-to-move balls, and instant re-rack.',
        },
      ],
    },
    android: {
      eyebrow: 'Android App',
      title: 'Native Android App – With Self-Updates',
      lead:
        'Play edge-to-edge fullscreen on Android phones and tablets with an offline-bundled 3D engine, full controller & touch support, and a native Material 3 UI. The app checks for new releases automatically and verifies every update via SHA-256 and signing certificate.',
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
        'Done – future updates are announced and verified automatically in the app.',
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
