# @monkey-type/server

Plain self-hosted Node 24 + Socket.IO realtime backend. No Cloudflare.
Single process; rooms are in memory; optional Postgres via `pg`.

## Local development

```sh
corepack enable
pnpm install
pnpm --filter @monkey-type/server dev        # node --watch src/index.ts, PORT 8787
```

- `GET /health` -> `ok`
- `GET /rooms`
- Socket.IO `path: /socket.io`, `transports: ['websocket','polling']`, one `message` event; room in `join.code`
- `PORT` (8787), `HOST`, `CORS_ORIGINS` (`*` default in dev), `DATABASE_URL`
- `DATABASE_URL` optional here; `migrate()` applies `sql/init.sql` idempotently on boot

Run the web app against it with `NEXT_PUBLIC_SERVER_WS_URL=ws://localhost:8787`.

## Test

```sh
pnpm --filter @monkey-type/server test       # node:test smoke
pnpm typecheck && pnpm lint && pnpm build && pnpm test
```

## Docker

```sh
docker build -t monkey-type-server .         # Node 24 slim, pnpm frozen, non-root, EXPOSE $PORT
docker run --rm -p 8787:8787 monkey-type-server
```

If your environment blocks npm registry access from inside containers,
add `--network=host` to `docker build`.

## Docker Compose (full stack: proxy + web + server + Postgres)

```sh
docker compose up -d --build                 # build web + server, start everything
docker compose down                          # stop (pgdata volume kept)
docker compose down -v                       # stop + wipe Postgres data
```

Repo-root `docker-compose.yml`. One public port only: Caddy (`Caddyfile`)
on `${HTTP_PORT:-80}` routes `/socket.io/*`, `/rooms`, `/health` to
`server:8787` and everything else to `web:3000` (`apps/web/Dockerfile`).
The web bundle is built with an empty `NEXT_PUBLIC_SERVER_WS_URL`, so the
browser talks to the same origin that served the page: no VM IP or domain
is baked in, and CORS doesn't apply. On a VM, open only `HTTP_PORT`.

Postgres `postgres:16`, data in `pgdata`, published on
`127.0.0.1:5433 -> 5432` (host-local only). `migrate()` applies
`apps/server/sql/init.sql` (users / matches / match_players / user_stats).
`depends_on` waits for `pg_isready`; server has `/health` readiness.

### Building behind an HTTP proxy

```sh
docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --build
```

`docker-compose.proxy.yml` passes `HTTP_PROXY` / `HTTPS_PROXY`
(default `http://proxy.rajman.net:3128`, override with `BUILD_PROXY`) and
`NO_PROXY` as build args to both Dockerfiles, so pnpm/corepack downloads
go through the proxy. `NODE_USE_ENV_PROXY=1` is passed too: corepack
(>= 0.34, bundled with Node 24) ignores the proxy vars without it. Build-time only: images and running containers carry
no proxy env. Base image pulls (`node`, `postgres`, `caddy`) are done by
the Docker daemon, which needs its own proxy config.

### Compose env (put in repo-root `.env`; all optional, shown with defaults)

- `POSTGRES_PASSWORD` = `postgres` (set this on any real host)
- `POSTGRES_USER` = `postgres`
- `POSTGRES_DB` = `monkeytype`
- `HTTP_PORT` = `80` (the single published port)
- `POSTGRES_PORT` = `5433` (host-local publish; container always uses `postgres:5432`)
- `NEXT_PUBLIC_SITE_URL` = `https://keyduelo.jjato.com` (canonical URL for SEO metadata; build-time, rebuild `web` after changing)
- `CORS_ORIGINS` = `*` (only relevant if the server is reached cross-origin)
- server `DATABASE_URL` is wired to the compose Postgres

Build-time network: `docker compose build` uses `build.network: host`;
if registry access exists it's not required.

## Kubernetes

See `KUBERNETES.md` (single replica, `/health` probes, `DATABASE_URL`
secret, WebSocket ingress + `/socket.io`, Postgres provided, optional
Redis+adapter HA).
