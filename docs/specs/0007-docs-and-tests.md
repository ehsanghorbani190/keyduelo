# 0007 — Tests, docs, Kubernetes notes, SEO copy

**Goal.** Backfill tests for the new code, update docs, record
non-obvious config, fix all Cloudflare references. **Depends on:**
`0001`–`0005` (docs) / lands last. Can start tests earlier per-spec.

## Tests (`node:test`; no new framework)

- **Pure:** `canonicalMetrics` (`0002`), engine (move/replay `0006`),
  `generateText` + `wordSet` (`0005`), `sanitizeName`, scoring `0004`,
  `sanitizeConfig`, host-token, room-code. 
- **Room simulation** (`0001`/`0002`): fake Socket.IO sockets; join,
  ready, start, countdown→race, progress, finish, **time-mode server
  end**, `race_end`, `next_race`, kick, host-left, empty TTL, spectator,
  **no shadowing**, **self==peers==results**, scoreboard cadence,
  `scoreAwarded`. 
- **Leaderboard** (`0004`): Postgres test (tx rollback) or pure reducer
  + SQL smoke; accumulation; rename; DNF; bests; podium; streak. 
- **Transport** (`0001`): Socket.IO server smoke; `message` round-trip;
  reconnect; `GET /rooms`; `/health`; CORS. 
- Add `test` scripts; `pnpm test`. **Don't modify tests/loosen checks to
  pass.**

## README + docs updates

- **Architecture:** replace Cloudflare/Durable Objects diagram + text
  with **Node + Socket.IO + Postgres**, `apps/server`, single replica,
  protocol v2 `message`, `scoreboard`, canonical metric, `name`, `userId`,
  `/leaderboard`, `wordSet`. Update role/protocol tables. Update **stack
  table** (no CF; +`pg`, `socket.io`). Update **monorepo tree**
  (`apps/server`, `packages/shared` wordsets + `metrics` + `schema`).
- **Deployment:** **Kubernetes** + Docker; `Dockerfile`; `DATABASE_URL`;
  `PORT`; `NEXT_PUBLIC_SERVER_WS_URL`; `CORS_ORIGINS`; **no CF/Vercel
  requirement**; single replica; WS ingress; **deps you must provide:
  Postgres; ingress; nothing Cloudflare**; optional Redis HA note.
  Remove wrangler/CF deploy; `DATABASE_URL` init. Update `.env` examples.
  **Record non-obvious config + setup** (user explicitly asks "are those
  details recorded"). 
- Keep solo-practice section; add `wordSet`; `name`; `/leaderboard`.
- `apps/web/AGENTS.md` note unaffected; keep.

## SEO copy cleanup (remove Cloudflare claims)

Grep + fix (EN + ES): `apps/web/app/about/page.tsx`,
`apps/web/app/compare/page.tsx`, `apps/web/app/multiplayer-typing-race/
page.tsx`, `apps/web/app/es/acerca-de/page.tsx`, `apps/web/app/es/
carrera-de-mecanografia-multijugador/page.tsx`, `apps/web/app/es/
comparativa/page.tsx`, `apps/web/lib/seo/pages.ts`. Replace "Cloudflare
Worker / Durable Objects / Vercel + Cloudflare free tier" with **Node +
Socket.IO + self-hosted Postgres / Kubernetes**; "one object per room" →
"one in-memory room per code on a single Node service"; keep license +
`keyduelo` + author. Also README `pnpm-workspace` `onlyBuiltDependencies`
references. **Final grep must be clean:** `cloudflare`, `durable`,
`wrangler`, `workerd`, `Durable Objects`, `@monkey-type/worker`. 

## `nickname` → `name` (`0003`) sweep
Update SEO + README + protocol docs + `hostNickname`→`hostName`; keep
back-compat alias only where noted. `NICKNAME_MAX_LENGTH`→`NAME_MAX_LENGTH`
(alias ok). 

## Clock note (`0002` follow-up)
`serverTime` on `scoreboard`/`start`; client countdown uses server-time
offset instead of raw `Date.now()`. Optional; scoring already
server-authoritative. Document.

## Acceptance
- `pnpm test` + `typecheck` + `lint` + `build` green. 
- README + k8s + env + SEO correct; greps clean; non-obvious config
  recorded. Atomic commits; MR. No comments added to source. 
