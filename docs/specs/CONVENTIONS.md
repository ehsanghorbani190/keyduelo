# Conventions

## Tooling

- **Node ≥ 24** (`.nvmrc` = 24). Native TypeScript **type-stripping**; run
  `node src/index.ts`. No `tsx`, no `ts-node`, no bundler for server.
  **Erasable TS only**: no `enum`, no `namespace`, no parameter properties,
  no `!` definite-assignment tricks that emit. `import type` for types.
- **pnpm 10** workspaces + **Turborepo**. Workspace packages
  `@monkey-type/*`. After rename: `@monkey-type/server`.
- **TypeScript strict**: `strict`, `noUncheckedIndexedAccess`,
  `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`,
  `isolatedModules`, `allowImportingTsExtensions`. **`.ts` extension on
  relative imports.** `exactOptionalPropertyTypes` if not already on; keep
  it consistent with `tsconfig.base.json`.
- **`packages/shared`** exports raw `.ts` (`exports` map already points at
  `./src/*.ts`). Additive changes preferred.
- **ESLint** web (`eslint-config-next`); no inline-disable unless justified.
- **`node:test`** for unit/integration tests; pure `engine`/`metrics`
  reducer tests; room simulation tests against Socket.IO test server or a
  fake socket. No new test framework. `pnpm typecheck` + `pnpm lint` +
  `pnpm build` + `pnpm test` (add `test` script) must pass.
- **Next.js 16** has breaking changes — read `apps/web/AGENTS.md` +
  `node_modules/next/dist/docs/` before touching web code. Do not assume
  upstream Next APIs. **React 19.**

## Style

- **No inline comments in new code.** No `//`, no `/* */` in added lines.
  Self-named functions/constants. (Existing files keep their comments;
  don't strip unrelated ones; don't add new ones.) SQL/`SQL` files: keep
  clean; no `--` chatter. JSDoc on exported API only if the name can't say
  it — prefer names.
- Match surrounding style. Don't reformat. Minimal diffs. YAGNI.
- `crypto.randomUUID()`, `crypto.getRandomValues` (Node + browser both have
  them). No `Math.random` for ids/tokens.

## Frontend specifics

- Client components `'use client'`; SSR-safe localStorage access
  (`typeof window === 'undefined'` + `try/catch`). Hydrate after mount to
  avoid hydration mismatch (see `apps/web/app/page.tsx`).
- `NEXT_PUBLIC_*` is inlined at build time. Keep public URLs in
  `apps/web/lib/config.ts`.
- localStorage keys are namespaced `mtmp:*`. Read with validation; fall
  back per-field. Silent `try/catch` on storage errors.

## Backend specifics

- `apps/server`: `node:http` + **Socket.IO**. Single process. `PORT`
  (default 8787). `GET /health` → `ok`. CORS allowlist `CORS_ORIGINS`
  (`*` default in dev). No CF env. `DATABASE_URL` required for `0004`.
- **`pg`** `Pool`. Hand-written SQL. Idempotent `init.sql`. Small
  `migrations/`. No ORM. Parameterized queries only. `ON CONFLICT` upserts.
- Keep room state **in memory**; rooms ephemeral; registry re-registers on
  event. No persistence of live rooms.
- Socket.IO rooms for broadcast; one `message` event in/out; JSON
  `ClientMessage`/`ServerMessage`. Heartbeat + reconnect are Socket.IO's;
  don't reimplement. Validate/sanitize every inbound field; never trust
  client-sent metric numbers for scoring (Phase A trusts only
  `correctChars/keystrokes/errors` counts as *claims*; Phase B removes
  that). Clamp lengths; `sanitizeName`.
- **Server-authoritative time** `Date.now()`. Canonical metric math in a
  **pure** shared function; unit-test it.

## Naming

- `name` (not `nickname`) for display name going forward; `userId`
  (persistent) vs `playerId` (per-room). `RoomMeta.hostName`.
  Keep back-compat alias `nickname` accepted on inbound `join` only.
- Files: existing kebab/camel conventions; `apps/server` under `src/`.

## Git

- **Atomic commits**, one logical change per commit, conventional prefix
  (`feat`, `fix`, `chore`, `docs`, `refactor`, `test`). Reference the spec
  (`docs/specs/NNNN-...`). **Branch per spec**; MR for review; rebase, no
  merge commits. Never commit secrets, `.env`, `node_modules`, `dist`,
  `.next`, `*.tsbuildinfo`. Don't rewrite shared history.
- Scope commits to the spec's owned files (see README ownership table).
