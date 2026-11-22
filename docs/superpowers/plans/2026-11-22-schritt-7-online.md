# Schritt 7: Online-Duell — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two people play 8-ball or snooker against each other over the internet with a room code. A Node server recomputes every stroke with the shared core and is the authority on the game.

**Architecture:**
- `shared/net` holds the wire protocol: message types, parsing and validation, room codes. It is pure, like the rest of `shared/`.
- `server/` is one Node process that serves the built client and accepts WebSocket connections on `/ws`, the same pattern as Netzroller (`/Users/martin/claude/world-of-tennis/server/{rooms,index,send,address}.ts`). Read those files before copying anything.
- The active player sends only the stroke *input*. The server runs `play` on its copy of the game. If the stroke is legal, it sends that input and the new `gameHash` to both seats.
- Each client simulates the same input in its own worker (the existing deterministic path), plays it back and compares the hash. If the hash differs, the client adopts the state the server sends.
- On the client, the opponent's turn reuses the computer's turn machinery from step 6 (`AiTurn`): the "move" comes from the network instead of the search.

**Tech Stack:** TypeScript, Node 20 (`node:http`, `node:crypto`), `ws` (the one new dependency), Vite (client + SSR build for the server), Vitest, playwright-core.

**Spec:** `docs/superpowers/specs/2026-11-19-billard-design.md`, section "Online (`server` + `shared/net`)" and step 7. Project rules: `CLAUDE.md`.

## Global Constraints

- From the spec, verbatim: "Der WebSocket-Server stellt Räume mit Code bereit (wie Netzroller `rooms.ts`). Der aktive Spieler sendet den Stoß, der Server simuliert ihn mit dem gemeinsamen Kern, wendet die Regeln an und schickt Stoß, Ergebnis und Zustands-Hash an beide Spieler. Die Clients spielen die Animation lokal deterministisch ab und prüfen den Hash. Bei Abweichung übernehmen sie den Zustand des Servers."
- From the spec, verbatim: "Zeitlimit pro Stoß, Reconnect mit Token, Raum verfällt nach Inaktivität. Kein Speicher auf der Platte."
- Anti-goal from the spec: "Online-Partien, die auseinanderlaufen."
- `shared/net` follows the `shared/` purity rules (no DOM, `Math.random` or `Date`). Add it to `tests/sim/purity.test.ts`. The server makes codes and tokens with `node:crypto`, outside `shared/`.
- `shared/sim` is not touched: `npm run e2e:determinism` stays `OK baa02a3630e9fe4c`.
- The server trusts nothing a client sends:
  - every message is size-capped and schema-checked;
  - only the seat whose turn it is (`rules.turn`) may shoot or decide;
  - `shotNo` must match;
  - a `play`/`decide` rejection is answered with its reason and changes nothing.
- Port `127.0.0.1:4279` in production (env `PORT`, `HOST`, `ROOT` = static dir, `TRUST_PROXY=1`). Deploy itself is step 8.
- The DOM rule from step 5 still holds. UI texts come in DE and EN via `client/src/i18n.ts`.
- Every new pin is mutation-checked once. Every new e2e check has a counter variant.

### Rulings the plan fixes (values to use)
- **Codes:** 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (Netzroller's alphabet). Tokens are 16 random bytes, hex-encoded.
- **Names:** trimmed, at most 20 characters, control characters removed. An empty name becomes the default name, as offline.
- **Shot clock:** 60 s per stroke, 30 s per decision, with a warning from 10 s left. When it runs out, the server plays a level-0 computer move for that player (`aiMove(g, 0, seed)`). That is deterministic, needs no new rule, and keeps the frame going. After 3 expired clocks in a row by the same player, that player forfeits.
- **Away:** a seat whose connection drops waits 60 s. After that the player forfeits, and the room ends with the other player as winner (`forfeit: true`). The shot clock keeps running while the player on turn is away (changed after the security review: pausing allowed stalling by reconnecting).
- **Room lifetimes:** a waiting room (one seat, nobody joined) lives 5 min (final review: was 15 min); a finished room 5 min; an idle room (both connected, no message for 10 min) closes.
- **R6 (final review): stroke pacing.** A room accepts a player's stroke at least `MIN_SHOT_GAP_MS` = 1000 ms after its previous accepted one; earlier → `error tooFast`, nothing changes; decisions are not paced. `MAX_EXPIRIES_PER_TICK = 1`.
- **Rematch:** both players press "Nochmal". A new frame starts in the same room with the break swapped.
- **Limits:**

  | Limit | Value |
  |---|---|
  | Message size | 4096 bytes |
  | Messages per connection | 60/s |
  | Connections per address | 32 |
  | Rooms per address (IPv6: per /48; connections per /64) | 16 |
  | Rooms in total | 5000 |
  | Wrong codes/tokens per address | 20/min |

  Use `addressKey`/`clientAddress` from Netzroller; trust `X-Real-IP` only from loopback with `TRUST_PROXY=1`.
- **Seeds:** the game seed comes from `node:crypto`. The level-0 auto move uses `(game.seed + shotNo) >>> 0`.

## Review Focus

1. **Stroke or decision sent twice, or out of turn.** A double click, two tabs, a stale `shotNo` after a reconnect, or a message from the seat not on turn must be refused without changing the game. The sender gets a clear `error` reason.
2. **Drop mid-stroke.** If the connection drops while a stroke is in flight, resuming must not play the stroke twice. It must not lose it either: the client adopts the server state, which already includes it.
3. **Hash mismatch.** The client adopts the server state, the picture snaps to it, the HUD follows, and the game goes on with the same `shotNo`. No stuck "running" phase.
4. **Malformed or hostile messages:**
   - huge strings, NaN or Infinity numbers;
   - unknown `t`;
   - a valid shot with a `place` outside the zone;
   - flooding.

   None of these may crash the server or change a room; flooding closes the connection.
5. **Clock and away while backgrounded.** The opponent leaves the tab hidden, or the phone sleeps. The away timer starts only when the socket closes; a hidden tab with a live socket runs the shot clock and gets the auto move.

---

### Task 1: Protocol (`shared/net`)

**Files:**
- Create: `shared/net/protocol.ts`, `shared/net/index.ts`
- Modify: `tests/sim/purity.test.ts` (add `shared/net`)
- Test: `tests/net/protocol.test.ts`

**Interfaces:**
- Produces:
  - `CODE_ALPHABET`, `CODE_LENGTH = 6`, `MAX_MESSAGE = 4096`
  - `makeCode(random: () => number): string`
  - `cleanName(s: unknown): string`
  - `type ClientMsg`:
    - `{ t: 'create'; kind: GameKind; name: string }`
    - `{ t: 'join'; code: string; name: string }`
    - `{ t: 'resume'; code: string; token: string }`
    - `{ t: 'shot'; shotNo: number; input: PlayInput }`
    - `{ t: 'decide'; shotNo: number; option: EightOption | SnookerOption }`
    - `{ t: 'sync' }` (asks the server for a `state`)
    - `{ t: 'rematch' }`
    - `{ t: 'leave' }`
  - `type ServerMsg`:
    - `{ t: 'room'; code; seat: Player; token; kind }`
    - `{ t: 'start'; game: Game; names: [string, string]; seat: Player; clock: Clock }`
    - `{ t: 'shot'; shotNo; seat; input: PlayInput; hash: string; auto: boolean; clock: Clock }`
    - `{ t: 'decided'; shotNo; seat; option; hash; auto: boolean; clock: Clock }`
    - `{ t: 'state'; game: Game; names; seat; clock: Clock }` (resume and resync)
    - `{ t: 'away'; seat; until: number }`
    - `{ t: 'back'; seat }`
    - `{ t: 'over'; winner: Player; forfeit: boolean }`
    - `{ t: 'rematch'; seat }` (a request to the other player)
    - `{ t: 'error'; reason: NetError }`
  - `type Clock = { seat: Player; leftMs: number; kind: 'shot' | 'decide' } | null`
  - `type NetError =` `'badMessage' | 'noRoom' | 'roomFull' | 'badToken' | 'notYourTurn' | 'staleShot' | 'tooMany' | 'over'` plus every `PlayReason`/`DecideReason` from `shared/game`.
  - `parseClient(raw: string): ClientMsg | null`. It returns null on:
    - size over the cap or bad JSON;
    - an unknown `t`;
    - a non-finite number anywhere in `input`;
    - a wrong type, or extra keys in `input` beyond `shot`/`place`/`call`/`nominate` and in `shot` beyond `dir`/`power`/`a`/`b`/`elev`.

    It does not judge legality; that is `play`'s job.
- [ ] **Step 1: Failing tests:**
  - a round trip of every `ClientMsg` kind;
  - null for each malformed class in Review Focus 4: a 5000-char string, `NaN` as `1e999`, `"power":"8"`, unknown `t`, extra key `"__proto__"`, a code with `0`/`O`, a name that is only control characters (gives the default);
  - `makeCode` uses only the alphabet with length 6;
  - `cleanName` trims and caps at 20;
  - the purity test covers `shared/net`.
- [ ] **Step 2:** Run the tests and see them FAIL. **Step 3:** Implement. **Step 4:** Run them and see them PASS, plus `npm run typecheck`.
- [ ] **Step 5: Commit:** `feat(net): wire protocol for the online duel`

---

### Task 2: Rooms (`server/rooms.ts`)

**Files:**
- Create: `server/rooms.ts`, `server/address.ts` (copied from Netzroller, with its test), `server/send.ts`
- Test: `tests/server/rooms.test.ts`, `tests/server/address.test.ts`

**Interfaces:**
- Consumes: Task 1. `newGame`, `play`, `decide`, `gameHash` from `shared/game`; `aiMove` from `shared/ai`.
- Produces:
  - `interface Conn { send(m: ServerMsg): void; close(code?: number): void; ip: string }`
  - `class Rooms` with:
    - `constructor(o: { now: () => number; random: () => number; token: () => string; seed: () => number })`
    - `message(c: Conn, m: ClientMsg): void`
    - `closed(c: Conn): void`
    - `tick(): void` (clocks, away, expiry; called every 250 ms by the server)
    - `get size(): number`
    - `room(code: string): Room | undefined` (for tests)
  - `class Room`, which holds the game, two seats `{ conn, token, name, awaySince, missed }`, the clock and the state flags.
  - Constants: `SHOT_MS = 60_000`, `DECIDE_MS = 30_000`, `AWAY_MS = 60_000`, `WAIT_MS = 5*60_000` (final review; was 15 min), `OVER_MS = 5*60_000`, `IDLE_MS = 10*60_000`, `MAX_MISSED = 3`, `MAX_ROOMS = 5000`, `MAX_ROOMS_PER_ADDRESS = 16`, `MAX_FAILED = 20` per 60 s.
  - Behaviour of each message:
    - `create`: makes the room, answers `room`.
    - `join`: fills seat 1, answers `room`, then sends `start` to both. Player 0 breaks the first frame.
    - `resume`: re-binds the seat, closes the old connection, sends `state` to the resumer and `back` to the other.
    - `shot`/`decide`: checked against the turn and `shotNo`, then `play`/`decide` on the room's game. On `ok`, the input or option goes to both seats with the new hash, and the clock restarts for whoever is on turn next. On rejection, only the sender gets `error`.
    - The clock expires → the auto move from the rulings, broadcast with `auto: true`.
    - `sync`: answers the sender with `state` (the server's game, names, seat, clock); never changes the room.
    - `rematch`: once both have sent it, a new game starts with the break swapped.
    - `leave`: forfeit if the game is running.
    - A wrong code or token counts towards `MAX_FAILED`. Past the limit, the connection is closed.
- [ ] **Step 1: Failing tests** with fake conns that record messages, plus a fake clock:
  - create → join → both get `start` with the same game; `room` codes come from the injected random.
  - Player 0's legal break: both get `shot` with a hash equal to `gameHash` of a local replay.
  - A shot from seat 1 → `notYourTurn`, game unchanged.
  - A stale `shotNo` → `staleShot`.
  - A shot without `place` while in hand → `placementRequired`.
  - The same shot sent twice → the second gets `staleShot`.
  - Shot clock: advancing 60 s produces one `shot` with `auto: true` that `play` accepts. Three expiries in a row by one seat → `over` with `forfeit: true` for the other seat.
  - Decision clock: 30 s → the auto decision is one of `rules.options`.
  - Away: `closed(conn)` → the other seat gets `away`. While away, the clock does not run out on the away player's turn. After 60 s → `over` forfeit. A `resume` with the token within 60 s → `state` equal to the server game, plus `back`.
  - A resume with a wrong token counts as a failure; 21 failures close the connection.
  - Lifetimes: a waiting room is gone after 5 min (final review; was 15 min), a finished room after 5 min, an idle one after 10 min. The limits per address and in total refuse with `tooMany`.
  - Rematch: needs both players, and the second frame's break is player 1's.
  - A full fuzz: two fake players driven by `aiMove` level 0 through the room to `over` on 8-ball seed 1. Every broadcast hash equals the hash from replaying the inputs on a local game.
- [ ] **Step 2:** Run the tests and see them FAIL. **Step 3:** Implement. **Step 4:** Run them and see them PASS.
- [ ] **Step 5: Commit:** `feat(server): rooms with turn checks, shot clock, away and resume`

---

### Task 3: Server process (`server/index.ts`)

**Files:**
- Create: `server/index.ts`, `vite.server.config.ts` (SSR build to `dist-server/index.js`, target node20)
- Modify: `package.json` (dependency `ws`, devDependency `@types/ws`; scripts `"build:server"`, `"server": "npm run build && npm run build:server && node dist-server/index.js"`), `vite.config.ts` (dev proxy `/ws` → `ws://127.0.0.1:4279`)
- Test: `tests/server/server.test.ts` (real HTTP + real WebSocket on port 0)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `start(o: { port: number; host?: string; root: string; trustProxy?: boolean }): Promise<{ port: number; rooms: Rooms; close(): Promise<void> }>`. When run as the entry point, it reads `PORT`/`HOST`/`ROOT`/`TRUST_PROXY` from the environment.
- Static files from `root`:
  - path traversal is refused;
  - `index.html` is sent with `Cache-Control: no-cache`;
  - `/assets/*` (hashed) is sent with `public, max-age=31536000, immutable`;
  - unknown paths get a 404, not index.html;
  - the right content types, including `.wasm` and `.hdr`, as in Netzroller's table plus anything `dist/` contains (check it).
- `/ws` upgrade:
  - per-address connection cap;
  - rate limit, then `close(1008)`;
  - a binary frame is ignored;
  - `parseClient` null → `error badMessage`;
  - a 15 s ping heartbeat terminates dead sockets, which counts as `closed`;
  - `rooms.tick()` runs every 250 ms;
  - `close()` stops everything.
- [ ] **Step 1: Failing tests:**
  - GET `/` returns 200 with no-cache; a hashed asset returns immutable; `/../package.json` returns 404/400.
  - Two real ws clients do create → join → start → a shot → both receive `shot` with the same hash.
  - Sending 200 messages in one second closes the connection with 1008.
  - A 10 kB message gets `badMessage` and the room is unchanged.
  - Opening 33 connections from one address closes the 33rd.
  - `TRUST_PROXY` uses `X-Real-IP` only from loopback.
- [ ] **Step 2:** Run the tests and see them FAIL. **Step 3:** Implement. **Step 4:** Run them and see them PASS. Then run `npm run server` and check that `curl -sI http://127.0.0.1:4279/` returns 200.
- [ ] **Step 5: Commit:** `feat(server): http + websocket process serving the game`

---

### Task 4: Client — online runner and the opponent's turn

**Files:**
- Create: `client/src/net/connection.ts`, `client/src/net/online.ts`
- Modify: `client/src/game/controller.ts` (`adopt`), `client/src/game/ai-turn.ts` (move source generalised), `client/src/app/session.ts`, `client/src/main.ts`
- Test: `tests/client/connection.test.ts`, `tests/client/online.test.ts`

**Interfaces:**
- Consumes: Tasks 1 and 3. `AiTurn`, `AiRunner`, `ShotController`, `WorkerRunner` from step 6.
- Produces:
  - `class Connection`:
    - `constructor(o: { url: string; socket: (url: string) => WebSocketLike; now: () => number; setTimeout; clearTimeout })`
    - `send(m: ClientMsg)`, `on(cb: (m: ServerMsg) => void)`, `onStatus(cb: (s: 'connecting' | 'open' | 'lost') => void)`, `close()`
    - Reconnect backoff: 0.5, 1, 2, 4, 8 s, capped at 8 s.
    - After reconnecting, it sends `resume` itself if it holds a room.
    - Code and token are kept in `sessionStorage['billard-room']`.
  - `class OnlineGame`, which owns the connection state for one room:
    - `seat`, `names`, `clock`, `opponentAway`, `over`
    - `shoot(input: PlayInput): Promise<{ result; snaps; game }>`, which implements `ShotRunner.run` for own strokes. It sends `shot` and waits for the server's `shot` with that `shotNo`. Then it runs the stroke locally through the existing `WorkerRunner` and compares `gameHash` with the server's hash. On a mismatch it sends nothing more and waits for, or requests, `state`, then returns the local snaps with the server game.
    - An `error` reply rejects with the reason, which maps to `{ ok: false, reason }` the way the controller already handles it.
  - `ShotController.adopt(game: Game): void` replaces the game when at rest: it clears choices, keeps the last shot for replay only if `shotNo` matches, and emits.
  - `AiTurn`'s runner type becomes a move source: `{ think(game, level, seed): Promise<AiMove | null>; cancel(): void }` (the existing shape). The opponent's moves come from an `OnlineGame` source that resolves when the server sends that seat's `shot`/`decided` for the current `shotNo`. The visible sequence (aim → pull → strike) stays the same, and `minThink` is 0 for remote moves. The strike for a remote move goes through a runner that does not send anything: it simulates locally and checks the hash, as above.
  - Session mode `'online'`:
    - human input is locked while it is not the local seat's turn, with the same lock as the computer's turn;
    - a decision dialog only opens for the local seat;
    - on `state`, `adopt`, then refresh the HUD;
    - on `over`, the game-end dialog with "Nochmal", which sends `rematch`, and "Menü", which sends `leave`.
- [ ] **Step 1: Failing tests:**
  - `Connection`: the backoff sequence; `resume` is sent after reconnecting; nothing is sent while closed (queued messages are dropped, not replayed: strokes must not double).
  - `OnlineGame` against a fake server:
    - own shot → local hash matches → resolves with the server game;
    - mismatch → `sync` → `state` adopted;
    - an `error notYourTurn` → `{ ok: false }`;
    - a server `shot` for the other seat resolves the opponent source with the input;
    - a duplicate server `shot` with an old `shotNo` is ignored.
  - `ShotController.adopt` while running is refused; at rest it replaces the game and emits.
  - Review Focus 2: the connection drops after sending the shot and before the answer; on resume the server `state` has `shotNo + 1`. The pending `shoot` resolves with the adopted game and does not resend.
- [ ] **Step 2:** Run the tests and see them FAIL. **Step 3:** Implement. **Step 4:** Run them and see them PASS. Run `npm run e2e` (still green).
- [ ] **Step 5: Commit:** `feat(client): online games through the server, opponent strokes shown like the computer's`

---

### Task 5: Menu, lobby, HUD, e2e duel, docs

**Files:**
- Modify:
  - `client/src/ui/menu.ts`: mode `'online'` with "Raum erstellen" / "Beitreten" and a code field.
  - `client/src/app/flow.ts`, `client/src/ui/hud.ts`: the shot clock as text and bar; visibility only, nothing changes during a stroke.
  - `client/src/ui/dialogs.ts`: a lobby dialog showing the code, a copy-link button, and "warten auf Gegner …"; an away banner.
  - `client/src/params.ts`: `?room=CODE` opens the join for that code.
  - `client/src/i18n.ts`.
  - `e2e/run.mjs`: starts the built server instead of a plain static server for the online checks.
  - `README.md`, `CLAUDE.md`.
- Test: `tests/client/menu.test.ts` (extend), e2e.

Texts (DE / EN):

| Element | DE | EN |
|---|---|---|
| Mode | „Online“ | „Online“ |
| Buttons | „Raum erstellen“, „Beitreten“ | „Create room“, „Join“ |
| Code field | „Raumcode“ | „Room code“ |
| Lobby | „Raumcode: ABC123 – warte auf Gegner …“ | „Room code: ABC123 – waiting for opponent …“ |
| Copy link | „Link kopieren“ | „Copy link“ |
| Away banner | „<Name> ist weg – wartet noch 45 s“ | „<Name> left – waiting 45 s more“ |
| Shot clock warning | „Noch 10 s“ | „10 s left“ |
| Errors | „Raum nicht gefunden“, „Raum ist voll“, „Verbindung verloren – verbinde neu …“ | „Room not found“, „Room is full“, „Connection lost – reconnecting …“ |
| Forfeit | „<Name> hat aufgegeben“ | „<Name> forfeited“ |

- [ ] **Step 1: Failing unit tests:** the menu shows the code field only for "Beitreten"; the code input is upper-cased and filtered to the alphabet; `?room=` pre-fills it.
- [ ] **Step 2: e2e checks** (each with a counter variant; update the counter total in CLAUDE.md):
  - **Two browser contexts:** A creates an 8-ball room, B opens A's link, and both see the start. A breaks by the pull gesture, and B sees the stroke play. After it, both report the same `gameHash` via `__billard.game()` and the same scoreboard turn. Counter: the server sends a wrong hash, and the client must adopt `state` and still end on the server's hash. A second counter: hash check disabled, `&nohash=1`, and the check must fail.
  - **Reload:** B reloads mid-game and resumes on its seat with the same `gameHash`, and A sees the away banner and then "back". Counter: the token is wiped from sessionStorage, so B lands in the menu and the check fails.
  - **Out-of-turn input:** B pulls and releases on its own screen while it is A's turn, and no `shot` leaves B's socket (tapped via an init script on `WebSocket.prototype.send`). Counter: the lock is removed.
  - **Shot clock:** with a debug server option `--clock-ms=3000`, the turn passes by an auto move and both clients show it. Counter: no auto move.
- [ ] **Step 3:** Implement until everything is green. Run `npm test`, `npm run typecheck`, `npm run e2e`, `node e2e/run.mjs --counter`, and `npm run e2e:determinism` (`OK baa02a3630e9fe4c`). Add screenshots `ui-online-lobby` and `ui-online-away` to `npm run shots`.
- [ ] **Step 4: Docs.**
  - README: "Stand" row 7 becomes „fertig“; under "Bedienung" add "Online spielen" with how to start, the link, the shot clock, away/forfeit and the rematch.
  - CLAUDE.md: `npm run server` and env vars; the protocol and the room rules with every value from the rulings above; the `shared/net` conventions; the e2e list.
- [ ] **Step 5: Commit:** `feat(client): play online with a room code`
