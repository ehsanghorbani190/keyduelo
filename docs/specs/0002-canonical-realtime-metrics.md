# 0002 — Fix realtime scoreboard: canonical server-authoritative WPM

**Goal.** The live scoreboard shows **one number per player, identical for
self, every peer, spectators, `race_end`, and what `0004` records.** No
more "my WPM differs from what others see." Server-authoritative time
already exists; extend it to **WPM + accuracy + ranking inputs**, anchor
time correctly, drive time-mode ending server-side, broadcast at a fixed
cadence, and remove shadowing.

**Depends on:** `0000`, `0001`. **Phase B** = `0006` (optional).
**Owns:** `packages/shared/src/metrics.ts`, protocol v2 scoreboard types,
`apps/server` race logic + `scoreboard` + race-end timer, `RaceView` /
`PeerProgressBars` wiring in `apps/web`. (Protocol shared edits in `0000`.)

## Root causes found (verified empirically against `apps/web/lib/typing/engine.ts`)

1. **WPM is client-reported.** `room.ts handleProgress`/`handleFinish`
   just `Math.floor(msg.wpm)`. No canonical recompute; no anti-cheat.
   Server makes only `timeMs` server-authoritative.
2. **Anchor mismatch.** `engine.metrics()` measures elapsed from **first
   keystroke**; multiplayer **time mode ends at server `raceStartedAt +
   timeSeconds`**. Repro: two identical typers, one starts 500 ms late →
   local WPM **160 vs 166**; server `timeMs` both **15000**; WPM≠timeMs.
   Time-mode ranking (`b.wpm - a.wpm`) then rewards late starts.
3. **Self vs peers differ.** Self bar uses live recomputed `metrics.wpm`
   (200 ms tick); peers get **throttled** `peer_progress` (only on
   keystroke; **nothing while idle**). While you pause, local WPM **decays**
   (repro 120 → 86 +2 s idle); peers keep **last sent** 120.
4. **Shadowing.** `wpm = isSelf ? selfWpm : (peers[p.id]?.wpm ?? p.wpm)`.
   Once `peers[id]` is set by a live `peer_progress`, it **always shadows**
   authoritative `p.wpm` in `room_state`; peers never see final WPM;
   `peers` only reset on `start`/lobby. Final value from `room_state`/
   `race_end` loses to stale live sample.
5. **No server time-mode timer.** `startRace` doesn't schedule `endRace`;
   `maybeEndRace` needs **every** client to send `finish`, relying on
   each client's `setTimeout` + `Date.now()` + sending. Backgrounded
   (throttled) / skewed / slow tab **hangs** the scoreboard. Mixed clocks:
   server `Date.now()` `timeMs` vs client `performance.now()` WPM.
6. **Finishing ≠ correct.** `typeChar` advances over wrong chars;
   `finishedAt` at `position===length` regardless of `status`;
   `correctChars` counts currently-correct slots. Words ranking uses raw
   `timeMs`, WPM uses `correctChars` → sloppy fast finisher can rank #1.
   (Ranking model is **not** changed here per `0000`; flagged for `0004`.)
7. **Client `timeMs` ignored but client `wpm`/`accuracy` trusted.**

## Canonical metric (contract in `0000`; implement pure `metrics.ts`)

`wpm = correctChars / 5 / (elapsedMs/60000)`, `accuracy =
(keystrokes - errors)/keystrokes * 100`. `elapsedMs` **server-anchored,
not first keystroke**:
- **time mode:** `timeSeconds*1000` constant (final); `serverNow -
  raceStartedAt` (live). Everyone shares identical elapsed; server ends
  race at same instant.
- **words mode:** `playerFinishServerTs - raceStartedAt` (final);
  `serverNow - raceStartedAt` (live).
- `serverNow = Date.now()`. Round `wpm` int; `accuracy` 1 dp; clamp;
  `elapsedMs>=1`; `keystrokes>=0`; `0<=errors<=keystrokes`;
  `0<=correctChars`.
- **Solo practice unchanged** (first-keystroke anchor in `apps/web`).

## Changes

### Server (`apps/server`)
- Extend `progress`: `{ charIndex, keystrokes, correctChars, errors }`
  (drop client `wpm`). `finish` carries optional final counters; **no
  client metrics trusted.** (Phase A trusts these *counts*; `0006`
  removes trust entirely.)
- On every accepted `progress`/`finish`, **recompute canonical `wpm`/
  `accuracy`** with server `startedAt` + `Date.now()`; store on
  `PlayerInternal`; **not** trust inbound wpm.
- **Server time-mode timer.** In `startRace`, if `config.mode==='time'`
  schedule `endRace` at `startedAt + timeSeconds*1000` (clear timer on
  `endRace`/`resetToLobby`/`shutdown`/`next_race`). At that instant
  **mark all still-active players finished** at server time, recompute
  with `elapsedMs = timeSeconds*1000`, broadcast. No longer require
  client `finish`. Keep words-mode end on all-finished. Keep
  `finish`→`maybeEndRace`. **Race always ends; scoreboard never hangs.**
- **`timeMs`** server-anchored; time-mode ranking consistent with wpm.
- **Fixed-cadence scoreboard.** `ServerMessage 'scoreboard'`
  `{ players: PlayerPublic[], serverTime }`, broadcast to players +
  spectators every `SCOREBOARD_BROADCAST_MS`, **and immediately** on
  `progress`, `finish`, `start`, join/leave, and `race_end`. Replace
  ad-hoc `peer_progress`. (Keep `room_state` for lobby/config.)
- **No shadowing.** Authoritative `room.players[].wpm/accuracy` always
  wins; live scoreboard and `room_state` agree; `peers`-style cache on
  client keyed by playerId is **merged, never shadowing** authoritative
  fields; `charIndex` live can be ahead, `wpm` from server.
- `PlayerPublic` exposes canonical `wpm`,`accuracy`,`keystrokes`,
  `correctChars`,`errors`. Single source.
- `endRace` uses canonical stored metrics; `RaceResult` (`0000`)
  incl. `userId`,`name`,`scoreAwarded`,`keystrokes`,`correct_chars`,
  `errors`; identical payload to **all** players + spectators; feed
  `0004`. Reset per-race counters on `startRace`/`resetToLobby`.

### Client (`apps/web`)
- `useRoomConnection`: handle `scoreboard`; replace `peer_progress`;
  **drop client WPM sending** (send only `charIndex`,`keystrokes`,
  `correctChars`,`errors`); `PROGRESS_THROTTLE_MS` still 150; **don't
  `forceFinish`-to-send-finish** in time mode for scoring — server ends
  race; client `forceFinish` only for local rendering. Keep server-anchored
  countdown display.
- `PeerProgressBars`: render server `wpm` for **all** incl. self;
  `selfWpm` removed or = server value; **fix `??` shadowing** (merge;
  authoritative field wins; `peers` live `charIndex` only); converge on
  `scoreboard`. Same number self vs peers vs results.
- `RaceView.onProgress/onFinish` no longer compute/send WPM; send raw
  counters; `onFinish` just signals done.
- **Self + peers + results** read identical server values. 

### Shared
- `metrics.ts` `canonicalMetrics`, pure, tested. (Engine stays in web for
  now; `0006` moves it.)

## What changes for the user (the bug)
Self and every other client + spectator now see **the same server number**
per player; it's **anchored to race start**; in time mode **everyone ends
simultaneously**; idle no longer shows local-only decay divergence;
**peer can't lag/shadow** authoritative value; **time mode always ends.**
WPM no longer client-forgeable. (Full anti-cheat = `0006`.)

## Acceptance criteria

- Unit test `canonicalMetrics` incl. edges; repro test: two identical
  typers, one +500 ms start, time mode → **identical canonical WPM for
  both**; server `timeMs` consistent.
- Integration (Socket.IO test or two fake sockets): same `scoreboard`/
  `race_end` payload to self + peer + spectator; **no shadowing**;
  **time mode ends server-side** without any client `finish`; scoreboard
  cadence; reset between races.
- `pnpm typecheck/lint/test` green. No `peer_progress`; no client wpm.
- Ranking code paths unchanged otherwise (`0000`), now fed canonical wpm.
- **Ranking caveat (open):** words mode still ranks raw finish time
  (sloppy fast finisher can win) — see `0004` open question; not changed.

## Open questions (don't block; choose recommended)
- Keep `room_state` + `scoreboard`, or merge? **Recommended:** keep both
  (`room_state` lobby/config; `scoreboard` high-rate metrics).
- `keystrokes`/`correctChars` trust boundary in Phase A documented;
  closed by `0006`. 
- `serverTime` offset for countdown display — implement in `0007`/client
  if desired; not required for scoring.
