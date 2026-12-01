# Konten, Spielerprofile und 100 Erfolge — Entwurf

Stand 2026-12-01. Wünsche des Nutzers: Anmeldung mit Google; ein Konto verwaltet mehrere Spieler; 100 Erfolge, die man über die Zeit freischaltet; eine passende Übersicht und eine dezente Meldung beim Freischalten. Entschieden per Rückfrage: Erfolge werden **auch ohne Anmeldung lokal** gesammelt und beim Anmelden ins Konto übernommen; „mehrere Spieler“ heißt **Profile auf einem Gerät** (eine Familie, eine WG), jedes mit eigenen Erfolgen und eigener Statistik; ein **eigener Google-OAuth-Client** für billard.celox.io.

## Bausteine

### 1. Profile (Client, `client/src/profiles/`)
- Ein **Profil** = `{ id, name, color, created, stats, unlocked: { key: isoDate } }`. `stats` sind Zähler (Partien, Siege, gelochte Kugeln, Breaks …, s. Erfolge).
- Ohne Konto liegen alle Profile in `localStorage['billard-profiles']` (validiert, ein fehlerhaftes Feld fällt einzeln auf den Standard zurück, wie die Einstellungen).
- Das Startmenü ersetzt die beiden Namensfelder durch eine **Profilwahl je Sitz** („Spieler 1 / Spieler 2“: ein Profil wählen oder „Gast“), plus „Profil anlegen“. Gegen den Computer nur Sitz 1. Online spielt das gewählte Profil auf dem eigenen Sitz.
- Ein Gast sammelt nichts.

### 2. Erfolge (`shared/achievements/`, rein, testbar)
- 100 Erfolge in Gruppen (Erste Schritte, Pool, Snooker, Präzision, Effet & Technik, Ausdauer, Gegen den Computer, Online, Sammler). Jeder Erfolg ist `{ key, group, tier?, rule }`, `rule` eine reine Funktion über die Zähler des Profils und die Fakten des letzten Stoßes bzw. der letzten Partie.
- **Fakten** kommen aus dem, was das Spiel ohnehin weiß: das Urteil jedes Stoßes (`Verdict`, Fouls, Notizen), die Ereignisliste (Kugelkontakte, Banden, Taschen, Sprung), die Stoßeingabe (Effet, Erhöhung, Kraft) und das Partieende. Ein `FactCollector` im Client wertet nach jedem Stoß und jedem Partieende aus und schreibt die Zähler des aktiven Profils.
- Beispiele (vollständige Liste im Plan): erste gelochte Kugel; erster Sieg; Break mit 3 Kugeln; Tisch in einer Aufnahme abräumen (8-Ball); Snooker-Break 50/100/147; Bandenstoß gelocht; Kombination; Sprungstoß gelocht; Massé gelocht; 10/100/1000 Kugeln gelocht; 10/100 Partien; Siege gegen jede Computerstufe; Profi ohne Foul besiegen; 5 Siege in Folge; eine Partie online gewonnen; jeder Kamerablick benutzt …
- Unlock-Datum = erster Zeitpunkt; nie wieder entzogen.

### 3. Konto (Server, `server/accounts/`, nach Netzroller)
- **SQLite** (better-sqlite3, WAL) unter `DATA_DIR` = `/var/lib/billard` (systemd `StateDirectory`), Migrationen als `SCHEMA`-Array mit `user_version`.
- Tabellen: `accounts` (id, google_sub unique, created, seen), `account_keys` (sha256 eines Geräteschlüssels → Konto; höchstens 10 Geräte), `profiles` (id, account, name, color, stats JSON, unlocked JSON, updated, deleted).
- **Google OAuth** (Code-Flow mit `state` + Cookie-Bindung wie Netzroller, **zusätzlich PKCE**), Umfang `openid`; gespeichert wird nur `sub`. Zugangsdaten nur in `/etc/billard/google.env` (root 0600, `EnvironmentFile=-`); fehlen sie, ist die Anmeldung aus und die Oberfläche zeigt sie nicht.
- Cookie `billard_acct` (HttpOnly, Secure, SameSite=Lax, 2 Jahre) = Geräteschlüssel; nur der Hash liegt auf dem Server.
- API (alle Schreibzugriffe: gleiche Origin, nur JSON, ≤ 16 KB, Ratenbremse): `GET /api/me` (Konto + Profile), `PUT /api/profiles` (Sync: der Client schickt seine Profile, der Server führt zusammen und antwortet mit dem Stand), `DELETE /api/profiles/:id`, `POST /api/logout`, `DELETE /api/me` (Konto löschen), `GET /api/me/export`, `GET /api/google/start`, `GET /api/google/callback`.
- **Zusammenführen** (reine Funktion, beidseitig getestet): Erfolge = Vereinigung mit dem früheren Datum; Zähler = je Feld das Maximum (Zähler wachsen nur); Name/Farbe = zuletzt geändert. Beim ersten Anmelden auf einem Gerät werden die lokalen Profile ins Konto übernommen (gleicher Name → zusammenführen, sonst neu).
- Ohne Netz: lokal weiterzählen, beim nächsten Online-Zeitpunkt synchronisieren.

### 4. Oberfläche
- **Startmenü:** Profilwahl je Sitz; Knopf „Konto“ oben (angemeldet: Kontoname-Kürzel; sonst „Anmelden“).
- **Dialog „Erfolge“** (aus dem Startmenü und dem Pausenmenü): Fortschritt `n/100`, Gruppen als aufklappbare Abschnitte, je Erfolg Symbol, Name, Beschreibung, Datum oder Fortschrittsbalken (z. B. 37/100 Kugeln). Im Hochformat einspaltig, Pad-bedienbar.
- **Dialog „Konto & Spieler“**: Profile anlegen, umbenennen, Farbe, löschen (mit Bestätigung); Anmelden/Abmelden; Konto löschen; Export.
- **Meldung beim Freischalten:** eine kleine Karte oben rechts unter dem Kamera-Knopf („Erfolg: Bandenkönig“ mit Symbol), gleitet herein, 3 s, dann weg; mehrere nacheinander; nie während eines Stoßes ein DOM-Wechsel per `display` (nur `visibility`/`transform`, die DOM-Regel); Bildschirmleser über die vorhandene Live-Region; „Bewegung reduzieren“ ohne Gleiten.

### 5. Betrieb und Recht
- systemd-Unit: `StateDirectory=billard`, `EnvironmentFile=-/etc/billard/google.env`; nächtliche Sicherung `billard-backup.timer` (sqlite3 `.backup`, 30 Stände, `/var/backups/billard`) wie Netzroller; `npm rebuild better-sqlite3` im Deploy.
- **Datenschutzerklärung und Anleitung** werden umgeschrieben: bisher „ohne Konto, keine Cookies“; neu: ein Cookie nur nach Anmeldung, gespeichert werden Google-`sub`, Profilnamen, Zähler, Erfolge; Löschen und Export selbst; Sicherungen ~ 1 Monat.
- **Was der Nutzer tun muss:** in der Google Cloud Console einen OAuth-Client (Web) anlegen, Weiterleitung `https://billard.celox.io/api/google/callback`, Client-ID und Secret an mich (ich lege `/etc/billard/google.env` an). Bis dahin läuft alles ohne Anmeldung (lokale Profile und Erfolge funktionieren schon).

## Reihenfolge
1. Erfolge + lokale Profile + Übersicht + Meldung (ohne Server) — sofort nutzbar.
2. Server: SQLite, Konto, Sync, Google-Anmeldung (aus, bis die Zugangsdaten da sind), Datenschutz.
3. Feinschliff, Tests (Regeln je Erfolg mit Gegenprobe, Zusammenführen, API, Google-Flow mit gefälschtem Google), Deploy.

## Nicht-Ziele
Ranglisten, Elo, Ligen, öffentliche Profile, Freundeslisten.
