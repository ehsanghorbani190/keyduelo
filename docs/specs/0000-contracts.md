# 0000 — Shared contracts (land first)

**Goal.** One source of truth in `packages/shared` so independent agents
don't invent incompatible types. Additive; bump `PROTOCOL_VERSION`.
**Depends on:** nothing. **Everything else depends on this.**
**Touches:** `packages/shared/src/{room,protocol,textgen,wordlist,metrics}.ts`,
`packages/shared/src/wordsets/*`, `packages/shared/src/schema.sql`,
`packages/shared/src/index.ts`, `packages/shared/package.json`.

This spec defines shapes; it does **not** require wiring. Agents on later
specs consume these; don't redefine them.

## `packages/shared/src/room.ts`

```ts
export type RoomStatus = 'lobby' | 'countdown' | 'racing' | 'finished';
export type PlayerId = string;   // per-room, per-connection (server uuid)
export type UserId = string;     // persistent, client-generated uuid, stored
export type PlayerRole = 'host' | 'player' | 'spectator';

export type WordSet =
  | 'english' | 'english_1k' | 'english_5k' | 'shakespeare';

export const WORD_SETS: readonly WordSet[] = [
  'english', 'english_1k', 'english_5k', 'shakespeare',
] as const;

export const DEFAULT_WORD_SET: WordSet = 'english';

export interface RaceConfig {
  mode: 'words' | 'time';
  wordCount: number;        // words mode; 10|25|50|100
  timeSeconds: number;      // time mode; 15|30|60
  punctuation: boolean;
  wordSet: WordSet;         // NEW (0005)
}

export const DEFAULT_RACE_CONFIG: RaceConfig = {
  mode: 'time', wordCount: 25, timeSeconds: 15, punctuation: false,
  wordSet: DEFAULT_WORD_SET,
};

export interface PlayerPublic {
  id: PlayerId;
  userId: UserId;           // NEW (0003); '' for nothing; spectators excluded
  name: string;             // renamed from nickname; sanitized; 'guest####'
  ready: boolean;
  charIndex: number;
  wpm: number;              // CANONICAL server value; no longer client-set
  accuracy: number;         // CANONICAL server value; live + final
  keystrokes: number;
  correctChars: number;
  errors: number;
  finishedAt: number | null;
}

export interface RoomPublic {
  code: string;
  status: RoomStatus;
  hostPlayerId: PlayerId | null;
  config: RaceConfig;
  text: string | null;
  startedAt: number | null; // server epoch ms
  players: PlayerPublic[];
  spectatorCount: number;
}

export interface RaceResult {
  playerId: PlayerId;
  userId: UserId;
  name: string;             // renamed from nickname
  rank: number;
  wpm: number;              // canonical; identical for every viewer
  accuracy: number;         // canonical
  timeMs: number;           // server-anchored; meaningful in words mode
  finished: boolean;
  keystrokes: number;
  correctChars: number;
  errors: number;
  scoreAwarded: number;     // NEW (0004): podium points for this match
}

export interface RoomMeta {
  code: string;
  hostName: string;         // renamed from hostNickname
  status: RoomStatus;
  playerCount: number;
  spectatorCount: number;
  config: RaceConfig;
  createdAt: number;
}
```

Back-compat: server may **accept** inbound `nickname` as alias for `name`
on `join`; **emit** `name`. (No need to keep emitting `nickname`.)

## `packages/shared/src/protocol.ts`

```ts
export const PROTOCOL_VERSION = 2;
export const PROGRESS_THROTTLE_MS = 150;
export const COUNTDOWN_SECONDS = 3;
export const SCOREBOARD_BROADCAST_MS = 250;   // fixed cadence live updates

export type ClientMessage =
  | { type: 'join'; code: string; userId: UserId; name: string;
      hostToken?: string; asSpectator?: boolean;
      nickname?: string; }                    // nickname: back-compat alias
  | { type: 'ready'; ready: boolean }
  | { type: 'start' }
  | { type: 'kick'; targetPlayerId: PlayerId }
  | { type: 'update_config'; config: RaceConfig }
  // progress v2: NO client wpm. raw claims only. final counters may also
  // arrive in `finish`.
  | { type: 'progress'; charIndex: number; keystrokes: number;
      correctChars: number; errors: number }
  // finish v2: words-mode "I'm done". NO metrics. In time mode the server
  // ends the race itself; `finish` is advisory. Final counters optional:
  | { type: 'finish'; charIndex?: number; keystrokes?: number;
      correctChars?: number; errors?: number }
  | { type: 'next_race' };

export type ServerMessage =
  | { type: 'joined'; playerId: PlayerId; role: PlayerRole;
      hostToken?: string; room: RoomPublic }
  | { type: 'room_state'; room: RoomPublic }
  | { type: 'config_updated'; config: RaceConfig }
  | { type: 'host_changed'; newHostPlayerId: PlayerId; hostToken?: string }
  | { type: 'kicked'; reason: string }
  | { type: 'countdown'; secondsLeft: number }
  | { type: 'start'; startedAt: number; elapsedMs: number; text: string }
  // NEW (0002): full canonical scoreboard, replaces ad-hoc peer_progress.
  | { type: 'scoreboard'; players: PlayerPublic[]; serverTime: number }
  | { type: 'race_end'; results: RaceResult[] }
  | { type: 'error'; code: string; message: string };
```

Removed: `peer_progress`, `nickname`, client `wpm`, client `timeMs`,
`accuracy` on `finish`, client `wpm` on `progress`. Keep `PROGRESS_THROTTLE_MS`.
`serverTime` lets clients offset local clocks for display (see `0007` note).

**Transport (Socket.IO, req 1).** One event named **`message`**.
Client→server `socket.emit('message', clientMessage)`. Server→client
`socket.emit('message', serverMessage)`. `ServerMessage`/`ClientMessage`
shapes are unchanged by the transport.

- Socket.IO runs at `path: '/socket.io'` on the server origin; client
  `io(serverOrigin, { path: '/socket.io', transports: ['websocket','polling'] })`.
  **`path` is a static string; room is NOT a Socket.IO namespace/path.**
- **Room selection moves into `join.code`.** (Today raw WS picks the room
  via `/room/CODE/ws` URL; raw `/room/:code/ws` WS endpoint is replaced
  by Socket.IO + `join.code`.) Server `socket.join(roomCode)` +
  `io.to(roomCode).emit(...)`. Sanitize/validate `code` (`isValidRoomCode`
  4–8 `[A-Z0-9]`, uppercase); reject bad codes with `error`.
- Keep HTTP `GET /health`, `GET /rooms`, CORS. Connection lifecycle
  (reconnect, heartbeat) is Socket.IO's; app `joined`/`room_state` still
  drive app state. No manual `ping`/`pong`.

## `packages/shared/src/metrics.ts` (new; pure; shared FE+BE)

```ts
export interface MetricInput {
  correctChars: number;   // currently-correct slots
  keystrokes: number;     // total accepted keystrokes (incl. later-fixed)
  errors: number;         // cumulative incorrect keystrokes (never decreases)
  elapsedMs: number;      // server-anchored; see anchor rules in 0002
}
export interface CanonicalMetrics { wpm: number; accuracy: number }

export function canonicalMetrics(i: MetricInput): CanonicalMetrics;
```

- `wpm = correctChars / 5 / (elapsedMs/60000)`, `Math.round`, floor at 0,
  `elapsedMs = max(1, elapsedMs)`.
- `accuracy = keystrokes === 0 ? 0 : (keystrokes - errors)/keystrokes * 100`,
  round to 1 dp, clamp 0–100, `errors <= keystrokes`.
- **Anchoring (0002):** multiplayer `elapsedMs` is server-anchored:
  - **time mode:** `timeSeconds*1000` (constant) for final; `serverNow -
    raceStartedAt` for live;
  - **words mode:** `playerFinishServerTs - raceStartedAt` final;
    `serverNow - raceStartedAt` live;
  - race starts at server `startedAt`. **Never first keystroke in
    multiplayer.** (Solo practice keeps first-keystroke anchor in
    `apps/web`; that's separate and unchanged.)
  - clients never compare server `startedAt` to their own clock: they
    anchor on `Date.now() - elapsedMs` from `start` (server-measured,
    `0` at race start, >0 for late joiners). Time mode is also ended by a
    server timer at `timeSeconds*1000` + 2s grace.

## `packages/shared/src/textgen.ts`

Add `wordSet?: WordSet` to `GenerateOptions`; `source` override stays;
`generateText(count, { punctuation, wordSet })`. Resolve list from
`WORD_SETS`. Keep `pickWords`, `addPunctuation`, no-double-pick.

## `packages/shared/src/wordsets/*` (new; 0005)

One JSON (or `.ts` `readonly string[]`) per set; **GPL-3.0-compatible**;
lowercase; no punctuation; min length per set; `WORD_SETS` order.
`english` = existing `COMMON_WORDS`. `shakespeare` sourced from
monkeytype `english_shakespearean.json` (or public-domain Shakespeare);
attribute source in a `SOURCES.md`. No code comments in lists.

## Postgres schema (`apps/server/sql/init.sql`; 0004; also mirror in shared `schema.sql`)

```sql
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id uuid PRIMARY KEY,
  room_code text NOT NULL,
  mode text NOT NULL,
  word_set text NOT NULL DEFAULT 'english',
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL DEFAULT now(),
  players_count int NOT NULL,
  winner_user_id uuid REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  rank int NOT NULL,
  wpm numeric NOT NULL,
  accuracy numeric NOT NULL,
  time_ms int NOT NULL,
  finished boolean NOT NULL,
  keystrokes int NOT NULL,
  errors int NOT NULL,
  correct_chars int NOT NULL,
  score_awarded int NOT NULL,
  PRIMARY KEY (match_id, user_id)
);

CREATE TABLE IF NOT EXISTS user_stats (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  matches int NOT NULL DEFAULT 0,
  wins int NOT NULL DEFAULT 0,
  podiums int NOT NULL DEFAULT 0,
  score int NOT NULL DEFAULT 0,
  best_wpm numeric NOT NULL DEFAULT 0,
  best_accuracy numeric NOT NULL DEFAULT 0,
  avg_wpm numeric NOT NULL DEFAULT 0,
  avg_accuracy numeric NOT NULL DEFAULT 0,
  current_streak int NOT NULL DEFAULT 0,
  longest_streak int NOT NULL DEFAULT 0,
  total_keystrokes bigint NOT NULL DEFAULT 0,
  total_errors bigint NOT NULL DEFAULT 0,
  last_played_at timestamptz
);

CREATE INDEX IF NOT EXISTS match_players_user_idx ON match_players(user_id);
CREATE INDEX IF NOT EXISTS stats_score_idx ON user_stats(score DESC);
CREATE INDEX IF NOT EXISTS stats_best_wpm_idx ON user_stats(best_wpm DESC);
CREATE INDEX IF NOT EXISTS stats_best_acc_idx ON user_stats(best_accuracy DESC);
CREATE INDEX IF NOT EXISTS stats_wins_idx ON user_stats(wins DESC);
```

## Scoring (0004)

Per match, per player. **Podium:** `rank 1 → +3`, `rank 2 → +2`,
`rank 3 → +1`, else `0`. `score += scoreAwarded`. **win** = `rank === 1`
(+1 `wins`, +1 streak; reset streak on non-win). **podium** = `rank <= 3`.
**Multi-only.** **No min-keystroke gate for wins/podiums/score.**
`best_wpm`/`best_accuracy` updated only from canonical values and (a
min-keystroke floor, configurable, default e.g. `keystrokes >= 20`; and
`finished` where relevant). Ranking determinism: server `race_end` order;
ties → keep stable order (currently no tie-splitting; `rank = i+1`).
`scoreAwarded` returned per result and persisted.

## HTTP surface (server; keep existing + add)

`GET /health`, `GET /rooms`, **Socket.IO `path: '/socket.io'`**;
room selected by `join.code`. `POST` nothing public yet.
**0004 adds:** `GET /leaderboard`, `GET /leaderboard/me`. CORS. All JSON.

## Env

`PORT` (8787), `DATABASE_URL`, `CORS_ORIGINS`, `HOST`. Web:
`NEXT_PUBLIC_SERVER_WS_URL` (alias fallback `NEXT_PUBLIC_WORKER_WS_URL`),
`NEXT_PUBLIC_SITE_URL`. No CF vars.

## Acceptance

- `packages/shared` typechecks; protocol compiles on web + server;
  `PROTOCOL_VERSION = 2`; no CF types in shared.
- `canonicalMetrics` unit-tested incl. `elapsedMs<=0`, `keystrokes=0`,
  `errors=keystrokes`, rounding/clamping.
- `schema.sql` applies cleanly on empty Postgres; idempotent re-run.
