# 0001 — Remove Cloudflare + Durable Objects → Node + Socket.IO + Kubernetes

**Goal.** The realtime backend runs as a **plain self-hosted Node.js
service** with **Socket.IO**, no Cloudflare anything, ready for a
Kubernetes cluster, with **Postgres** wired in. **No app-level behavior
change** here: transport migration + CF removal. Applies shared **v2**
types from `0000`; **adds `join.code`** (Socket.IO replaces raw
`/room/:code/ws`). Semantic protocol changes are sliced into `0002`
(metrics), `0003` (name+id), `0005` (`wordSet`).

**Depends on:** `0000`. **Blocks:** `0002`,`0003`,`0004`,`0005`.
**Owns:** `apps/server/**` (new, from `apps/worker`), workspace,
`apps/web/lib/config.ts`, `apps/web/lib/room/useRoomConnection.ts`
(transport only), `Dockerfile`, lockfile. (Protocol-shape edits in those
files are deferred to `0002`/`0003`.)

## Steps

### A. Rename + repackage
- `apps/worker` → `apps/server`. Package `@monkey-type/worker` →
  `@monkey-type/server`. Update `pnpm-workspace`, `turbo`, imports,
  `tsconfig`, `README`, scripts. `apps/web` dependency name updated.
- Update all `@monkey-type/worker` references. Keep `@monkey-type/shared`.

### B. Remove every Cloudflare artifact
Delete / strip:
- `apps/worker/wrangler.jsonc`, `apps/worker/worker-configuration.d.ts`,
  `apps/server/wrangler.jsonc`, generated `Env`, `Cloudflare.*`.
- `cloudflare:workers` import; `DurableObject`, `DurableObjectState`,
  `DurableObjectNamespace`, `getByName`, DO **RPC** (`registry.upsert(...)`
  cross-DO calls) → direct in-process method calls.
- `ExportedHandler<Env>`, `satisfies ExportedHandler`, `default { fetch }`
  CF signature → `node:http` server + Socket.IO. Keep `/health`,
  `GET /rooms`, room-code routing, CORS; `PORT`.
- `WebSocketPair`, `ctx.acceptWebSocket`, `ctx.getWebSockets`,
  `setWebSocketAutoResponse`, `WebSocketRequestResponsePair`,
  `ws.serializeAttachment`, `ws.deserializeAttachment`, `WSAttachment`,
  `ws.close` CF semantics → Socket.IO `socket`.
- **Hibernation persistence:** `PersistedRoomState`, `ROOM_STATE_KEY`,
  `ctx.storage.put/get/delete`, `blockConcurrencyWhile`,
  `restore`-on-construct, `shutdown()` storage wipe → **removed.** Room
  state is in-memory only. `RoomRegistry` in-memory `Map`, no storage.
- `wrangler`, `workerd`, CF `esbuild`, CF-only `onlyBuiltDependencies`
  entries in `pnpm-workspace.yaml`; `wrangler.jsonc`; `workerd` lock.
  Remove `wrangler` scripts (`dev`/`deploy`/`tail`/`cf-typegen`).
- Cloudflare references in **`apps/web` copy** are handled in `0007`, but
  fix any functional CF references now; leave SEO copy for `0007`.
- `worker-configuration.d.ts`, `workerd` dev dep, `nodejs_compat` flag.
- `host_changed` etc. unchanged in shape.

### C. Transport = Socket.IO
- `pnpm add socket.io` (server) + `socket.io-client` (web).
- `node:http` server; `new Server(httpServer, { cors, path: '/socket.io',
  transports: ['websocket','polling'] })`. Keep `GET /health`, `GET /rooms`.
- **One event `message`.** Inbound: `socket.on('message', raw => ...)`
  validate shape. Outbound helper `send(socket,msg)` +
  `broadcast(roomCode,msg)`; `socket.join(roomCode)`;
  `io.to(roomCode).emit('message', msg)`.
- **Room selection moves into app `join.code`.** Raw `/room/:code/ws`
  WebSocket endpoint is **replaced** (Socket.IO `path` is static; room ≠
  namespace). Client connects `io(serverOrigin, { path:'/socket.io' })`.
  Validate `code`. (`0000`.) 
- `socket.on('disconnect')` → `removeSocket`. `socket.on('error')`.
- Heartbeat/reconnect: rely on Socket.IO; keep app reconnect logic in web
  minimal. **Manual ping/pong removed.**
- `Room` is a plain class; constructed per room code; `Map<string,Room>`
  in server; `RoomRegistry` plain object. Keep current message handling
  logic intact. `crypto.randomUUID()`, `crypto.getRandomValues`.
- Preserve: host token (rotate on (re)assign; reclaim host on reconnect;
  host-leaves-closes-room; kick; empty-room TTL; countdown; registry
  sync; sanitize config; `EMPTY_ROOM_TTL_MS`;
  `COUNTDOWN_SECONDS`; `TIME_MODE_BUFFER_WORDS`; ranking). Preserve
  websocket `close(4001/4002)` equivalents via `socket.disconnect(true)`.
- **Conform to shared v2 (`0000`).** Ship shared types; emit `name` +
  `userId`; accept `nickname` alias inbound; `sanitizeName`.
  **Ask-for-name UX + persistence + `userId` generation = `0003`.**
  **`nickname`→`name` sweep + `hostNickname`→`hostName` = `0003`/`0007`.**
  **`wordSet` (`0005`) and metric changes (`0002`) are separate slices.**
- **`RoomRegistry` `/rooms`** serves `RoomMeta` (`0000`; `hostName`).

### D. Web client transport rewrite (transport only)
- `useRoomConnection`: replace `new WebSocket(...)` with `io(origin,
  { path:'/socket.io', ... })`; `socket.emit('message', msg)`;
  `socket.on('message', ...)`; `connect`/`disconnect`; reconnect;
  `buildRoomWsUrl(code)` → server origin + Socket.IO path; **send `code`
  in `join`**; keep host-token persistence + `getHostToken`.
- Transport-focused; shared v2 types applied. Protocol semantic changes
  are sliced: metrics `0002`, name+id `0003`, `wordSet` `0005`.

### E. Postgres wiring (prep for 0004; can stub here)
- `pg` `Pool` from `DATABASE_URL`; `apps/server/sql/init.sql`
  (schema in `0000`, content finalized in `0004`); `migrate()` on boot
  idempotent; `/health` checks DB optional. **No leaderboard logic yet**
  (`0004`). Service starts without `DATABASE_URL`? **No** for `0004`;
  document `DATABASE_URL` required once `0004` lands. Keep `0001` bootable
  without DB to isolate transport migration. (Flag choice; default:
  required.)

### F. Env rename
- `NEXT_PUBLIC_WORKER_WS_URL` → `NEXT_PUBLIC_SERVER_WS_URL`, read in
  `apps/web/lib/config.ts` with fallback to old name. Update README + `.env`
  examples in `0007`. `WORKER_HTTP_URL`→`SERVER_HTTP_URL` (keep alias).

### G. Kubernetes / container
- **`Dockerfile`** at repo root or `apps/server/Dockerfile`: Node 24 slim,
  `pnpm install --frozen-lockfile`, build, `node apps/server/src/index.ts`
  (native TS; or compiled `dist`), `EXPOSE $PORT`, non-root, no CF.
- **Single replica** `replicas: 1`. `/health` readiness+liveness.
  `DATABASE_URL` from Secret. `PORT`. `NEXT_PUBLIC_SERVER_WS_URL` for web
  build. Ingress forwards WebSockets + Socket.IO path; long timeouts.
- Docs (deps you must provide): Postgres; ingress WS; nothing CF; optional
  Redis+adapter later for HA. (Doc in `0007`.)

## Remove (grep must be empty)
`cloudflare`, `durable`, `wrangler`, `workerd`, `DurableObject`,
`ctx.storage`, `serializeAttachment`, `deserializeAttachment`,
`blockConcurrencyWhile`, `WebSocketPair`, `setWebSocketAutoResponse`,
`ROOM_REGISTRY`, `ROOM.getByName`, `cloudflare:workers`, `nodejs_compat`.
(Note: raw `/room/:code/ws` WS endpoint is intentionally replaced by
Socket.IO `/socket.io` + `join.code`; `GET /rooms` + `/health` stay.)

## Acceptance criteria

- `pnpm install && pnpm typecheck && pnpm lint && pnpm build` green;
  `apps/server` starts; `GET /health` ok; `GET /rooms` ok.
- Two browser clients on one room still work end-to-end (lobby → countdown
  → race → results → next_race; spectator; kick; host reclaim; host-left
  close) on Socket.IO `message`, `join.code` added, no CF; app-level
  behavior otherwise preserved (name/id/metric changes are `0002`/`0003`).
  Verify no CF APIs.
- No `wrangler`/`workerd`/CF imports; package renamed; Docker builds;
  `kubectl`-style `replicas:1` + Postgres documented.
- A reproduction test exists for "server starts + room smoke" (`node:test`).

## Risks
- Socket.IO transport differs from raw WS; ensure no reliance on CF
  `WebSocketPair`, hibernation, or `setWebSocketAutoResponse`.
- Single-replica is required until `0006`/HA; in-memory rooms lost on pod
  restart (acceptable; rooms ephemeral; clients reconnect + re-`join`;
  registry re-syncs; host-token reclaim still works while room in memory).
- CORS + WS proxy on k8s ingress.
