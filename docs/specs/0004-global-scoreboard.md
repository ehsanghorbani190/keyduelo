# 0004 — Global all-time scoreboard (id + name, multi-match)

**Goal.** A **persistent global leaderboard** keyed by **`userId` + `name`**
aggregating performance across **multiplayer matches**. Track **all-time
high WPM**, **`score`**, **`wins`**, **`podiums`**, **all-time high
accuracy**, and more. Postgres-backed. **Multi-only.**

**Depends on:** `0000`, `0001` (Postgres), `0002` (canonical results),
`0003` (`userId` + `name`). Independent agents can implement schema +
service + API + UI once `0002` `RaceResult` and `0003` `userId` are
contract-stable.
**Owns:** `apps/server` DB + `LeaderboardService`, `apps/server/sql/*`,
`apps/server` `GET /leaderboard`, `GET /leaderboard/me`,
`apps/web/app/leaderboard/**`, shared leaderboard types.

## Storage (Postgres `pg`, raw SQL; schema in `0000`)

`users`, `matches`, `match_players`, `user_stats` (exact SQL in `0000`).
**Multi-only inserts.** Per match one `matches` row + one `match_players`
row per scoring participant + upsert `users` + recompute/upsert
`user_stats`. **Name snapshot** per match (`match_players.name`); `users.
name` = current display; **leaderboard shows current `name`, keyed by
`userId`.** **Renames don't erase history.** Transactional; `ON CONFLICT`.
`userId` validated uuid; `name` sanitized. No secrets.

## `user_stats` (what `GET /leaderboard` exposes)

Per `userId`: `matches`, **`wins`**, **`podiums`**, **`score`**,
**`best_wpm`** (all-time high WPM), **`best_accuracy`** (all-time high
accuracy), `avg_wpm`, `avg_accuracy`, `current_streak`, `longest_streak`,
`total_keystrokes`, `total_errors`, `last_played_at`. `name`, `userId`.
"etc." = room for `wins_by_room`, per-mode/per-`word_set` bests; **not
required** but don't preclude. 

## Scoring (chosen; `0000`)

**Podium.** `scoreAwarded`: **rank1 +3, rank2 +2, rank3 +1, else 0**.
`score += scoreAwarded`. **win** = `rank===1` (+`wins`, streak++; reset
on non-win; `longest_streak`). **podium** = `rank<=3` (+`podiums`).
**Match** = any multi match (`time` or `words`); **only players**
(not spectators); **multi-only**. **No minimum keystrokes for
win/podium/score.** `best_wpm`/`best_accuracy` from **canonical** values;
**require `keystrokes >= BEST_MIN_KEYSTROKES`** (default 20) and (words
mode) `finished` for `best_wpm`; `best_accuracy` requires min keystrokes.
**DNF**: in words mode a non-finisher can't be `rank1`? — currently
`finished` players rank ahead; keep. DNF still counts as `matches`;
can't win; no `best_wpm`. 

### Ranking & ties (`0002` unchanged; note)
Ranking itself is `0002`. `scoreAwarded` uses `race_end` order. **Ties
currently `rank = i+1`, no tie-splitting.** (Open question carried from
`0002`: words mode ranks raw finish time vs canonical WPM; scoring then
inherits it. Recommended follow-up, not in scope.) `scoreAwarded` for
tied ranks — pick stable order; don't double-award. 

## `LeaderboardService` (apps/server)

- `recordMatch(room, results, meta)` called once at `endRace` (after
  canonical `RaceResult[]` built; `0002`). `scoreAwarded` attached to
  each result before broadcast. **Idempotent** per `match_id`.
- Compute `scoreAwarded` pure (shared `scoring.ts`) + test.
- `getLeaderboard({metric, limit, offset})`, `getUserStats(userId)`,
  `getRank(...)`.
- **Failure isolation:** DB error must **not** break the room / race_end;
  log + continue. (Leaderboard best-effort; room always broadcasts.)
- Single match recorded once; `match_id` uuid; `room_code`; `mode`;
  `word_set` (`0005`); `started_at`; `ended_at`; `players_count`;
  `winner_user_id`.

## API (HTTP; CORS; `0000`)

```
GET /leaderboard?metric=score|wins|wpm|accuracy|podiums|matches&limit&offset
  → { metric, entries: [{ userId, name, rank, score, wins, podiums,
       matches, bestWpm, bestAccuracy, avgWpm, avgAccuracy, ... }],
       limit, offset, total }
GET /leaderboard/me?userId=...   → entry + rank, or null
```

`metric=wpm`→`best_wpm`, `accuracy`→`best_accuracy`. Stable ordering +
deterministic tie-break (`name`, `userId`). Public; no auth. `/rooms`
unaffected. (No mutation endpoints; only server writes on `race_end`.)

## Web (`apps/web`)

**`/leaderboard`** page: table sorted by `score` (tabs for `wpm`,
`accuracy`, `wins`, `podiums`, `matches`); `name`; `userId` hint; empty
state; link from `/play`. Reads `GET /leaderboard`. Self row highlight
via persisted `userId` (`0003`). **No comments added.** SEO `noindex` or
indexed? (decide; recommended indexed + canonical; updated `0007`.)

## `name` + `id` linkage (`0003`)

`RaceResult.userId` + `name`; `PlayerPublic.userId`; persistent
`userId`. `name` at match time snapshot; keyed stats by `userId`. `name`
update on next join refreshes `users.name`. 

## Acceptance criteria

- `init.sql` applies; `user_stats` computed correctly across ≥2 matches.
- After a multi `race_end`, one `matches` + N `match_players` inserted
  atomically; `user_stats` updated; **podium 3/2/1**; **win** = rank1;
  `score` accumulates; `best_wpm`/`best_accuracy` track maxima (min
  keystrokes rule); streaks; multi-only; spectators excluded.
- `scoreAwarded` in `race_end`, persisted, == scoring fn; self ==
  leaderboard value.
- `GET /leaderboard` + `/leaderboard/me` work; sorting; paging;
  tie-break; empty; `metric` mapping. CORS.
- DB failure doesn't break `race_end`; rename doesn't lose history;
  id+name keyed. typecheck/lint/test green; no comments.

## Tests
Pure `scoring` tests; `LeaderboardService` against a test Postgres
(or transaction rollback); two-match accumulation; rename; DNF;
min-keystroke bests; podium; streak; API shape. `node:test`. 
