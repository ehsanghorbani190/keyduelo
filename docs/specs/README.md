# keyduelo — Specs for independent agents

This folder is a **set of self-contained work packages**. Each `NNNN-*.md`
file is a spec one agent (or one person) can implement without reading the
others' chats. Nothing here is implemented yet; these are the plans.

Read order:

1. `CONVENTIONS.md` — repo conventions, tooling, style, testing, git.
2. `0000-contracts.md` — **the shared contracts. Land this first.** Exact
   TypeScript types, protocol v2, DB schema, HTTP/WebSocket surface, env.
3. `0001-platform-migration.md` — remove Cloudflare + Durable Objects →
   Node + Socket.IO `apps/server`, Postgres, Docker + Kubernetes.
4. `0002-canonical-realtime-metrics.md` — fix the realtime scoreboard
   (server-authoritative canonical WPM/accuracy, server-driven time mode,
   fixed-cadence scoreboard, no shadowing, self == peers).
5. `0003-identity-and-name.md` — persistent `userId`, ask-for-name join,
   `name` as a setting, reused across matches.
6. `0004-global-scoreboard.md` — Postgres-backed all-time leaderboard
   (id + name, high WPM, podium `score`, `wins`, high accuracy, …),
   `GET /leaderboard`, `/leaderboard` page.
7. `0005-word-sets.md` — monkeytype-style `wordSet` for multi (+ solo),
   vendored `english` / `english_1k` / `english_5k` / `shakespeare`.
8. `0006-server-keystroke-replay.md` — **optional Phase B**: shared-engine
   server-side keystroke replay anti-cheat. Not required for 0002.
9. `0007-docs-and-tests.md` — tests, README + SEO-copy updates, k8s docs.

## Source context (already-read, don't re-derive)

- Monorepo: `apps/web` (Next.js 16 + React 19), `apps/worker` (Cloudflare
  Worker + Durable Objects `Room` + `RoomRegistry`, `wrangler`), and
  `packages/shared` (types, protocol, `generateText`, `COMMON_WORDS`). The
  typing engine `apps/web/lib/typing/engine.ts` is **pure** but lives in
  web. No tests, no DB, no Docker, no CI. Node ≥24, pnpm 10, TS strict.
- Realtime today: raw WebSocket, JSON `ClientMessage` / `ServerMessage`;
  `progress` (client→server, 150 ms throttle) → `peer_progress`;
  `finish`; `race_end`. `Room` per room code; singleton `RoomRegistry`
  for `GET /rooms`.
- **Already verified bugs (req 2)** — see `0002`. WPM is client-reported;
  anchored to first keystroke vs server race start; `peers[id].wpm ?? p.wpm`
  shadowing; self uses live local metric, peers use stale throttled value;
  **no server time-mode end timer**; `timeMs` server-anchored vs WPM not;
  finishing ≠ correct; words ranking by raw time. Full root-cause list in
  `0002`.
- Cloudflare marketing copy also exists in `apps/web` SEO pages + README;
  see `0007`.

## Dependency graph

```
0000 contracts  ─┐
                 ├─> 0001 platform ─> 0002 metrics ─> 0004 scoreboard
                 │                    └─> 0006 replay (optional, needs 0002)
                 ├─> 0001 platform ─> 0003 identity ─> 0004 scoreboard
                 └─> 0001 platform ─> 0005 wordsets   (independent slice)
0004 + 0005 feed 0007 docs/tests
```

- **Sequential hard gate:** `0000` → `0001`.
- **After `0001`, independent agents can work in parallel** on disjoint
  files: `0002` (`apps/server` metrics + shared `metrics.ts` + scoreboard
  emit; web `RaceView`/`PeerProgressBars`), `0003` (`userId`/`name` +
  `SettingsProvider` + join screen; `packages/shared` join type), `0005`
  (`wordSet` + lists + `ConfigBar`; shared `textgen`). Keep shared-type
  edits additive and land `0000` first to avoid collisions.
- **`0004` builds on `0002` + `0003`** (needs canonical `RaceResult` +
  `userId`) **and on `0001`** (Postgres wiring). Schema in `0000`.
- **`0006` optional**, strictly after `0002`.
- **`0007` last.**

## File ownership (keep slices disjoint for parallel agents)

| Slice | Owns |
|---|---|
| `0000` | `packages/shared/src/*` (types, protocol, `WORD_SETS`, `metrics` signatures, `schema.sql`) |
| `0001` | `apps/server/**`, `apps/web/lib/config.ts`, `apps/web/lib/room/useRoomConnection.ts` (transport only), `Dockerfile`, `apps/server/sql/init.sql`, workspace/lockfile |
| `0002` | `packages/shared/src/metrics.ts`, `apps/server` metric emission + race-end timer + scoreboard, `apps/web/app/play/[code]/page.tsx` (PeerProgressBars + RaceView wiring) |
| `0003` | `apps/web/lib/storage/*`, `apps/web/lib/settings/*`, `apps/web/app/play/[code]/page.tsx` (join screen), shared `join`/`PlayerPublic` (additive) |
| `0004` | `apps/server` DB + `LeaderboardService`, `apps/server/sql/*`, `apps/server` `/leaderboard*`, `apps/web/app/leaderboard/**` |
| `0005` | `packages/shared/src/wordsets/**`, `packages/shared/src/textgen.ts`, `RaceConfig.wordSet`, `apps/web/components/ConfigBar.tsx`, `apps/server` `startRace`, `apps/web/app/page.tsx` |
| `0006` | move `engine.ts` → `packages/shared`, `apps/server` keystroke replay, protocol `key` events |
| `0007` | `README.md`, `apps/web/app/**` SEO copy, `docs/**`, `*.test.ts` |

When two slices must touch the same file (e.g. `protocol.ts`,
`page.tsx`), serialize them; don't run those two agents concurrently.

## Global invariants (every agent)

- **No Cloudflare / Durable Objects** anywhere. No `cloudflare:workers`,
  `wrangler`, `workerd`, `DurableObject`, `ctx.storage`, `WebSocketPair`,
  `serializeAttachment`, `blockConcurrencyWhile`, CF `Env`.
- **Server-authoritative multiplayer.** Server owns `text`, `startedAt`,
  `timeMs`, **canonical `wpm`/`accuracy`**, ranking, **`score`**. Clients
  send keystrokes/progress; clients never send WPM/accuracy as truth.
- **Self == peers == results == leaderboard.** One number, one source.
- **Persistent identity.** `userId` (client-generated UUID, persisted)
  separate from per-room `playerId`. **name** saved + reused.
- **Multi-only** scoreboard feed. **Single replica** (no Redis required).
- **Protocol v2** in `packages/shared`; bump `PROTOCOL_VERSION`.
- Socket.IO carries one event `message` with the JSON `ClientMessage` /
  `ServerMessage` (no change to message shapes at transport level).
- **No inline comments in new code.** TS strict, `noUncheckedIndexedAccess`,
  `verbatimModuleSyntax`, `.ts` extension imports, no enums (erasable TS
  only; Node native type-stripping).
- **Atomic commits**, one spec = one commit, conventional-commit prefix.
  Don't touch unrelated files. Don't reformat. Update README/SEO when a
  claim changes. No secrets in repo. **Do not modify test data or loosen
  checks to pass.**
- Stay in scope; flag anything unclear instead of guessing.
