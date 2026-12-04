# Kubernetes notes — @monkey-type/server

Self-hosted Node 24 + Socket.IO realtime service.
Single process; rooms are in memory.

## What you must provide

- **Postgres** (external; not bundled). `DATABASE_URL` points at it. The
  schema in `apps/server/sql/init.sql` is applied idempotently by
  `migrate()` on boot. Provide Postgres yourself (a managed instance, a
  CloudNativePG cluster, or a sidecar/StatefulSet — your choice).
- **Ingress that forwards WebSockets.** Socket.IO runs at
  `path: /socket.io`. The ingress must enable WebSocket upgrades and proxy
  `/socket.io`, plus `/health`, `/rooms`, and set long timeouts
  (`proxy-read-timeout` / `proxy-send-timeout`, e.g. `3600s`) and disable
  response buffering. Sticky sessions are not required for a single
  replica.
- Nothing else. No external message broker.

## Single replica (required until HA lands)

`replicas: 1`. Rooms live in memory on one pod; a pod restart drops live
rooms (ephemeral; clients reconnect + re-`join`; host-token reclaim works
while the room is still in memory). Do not run multiple replicas without
the optional Redis + Socket.IO adapter added later for HA; with
`replicas: 1` there is nothing to share.

## Deployment sketch

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: monkey-type-server
spec:
  replicas: 1
  selector:
    matchLabels:
      app: monkey-type-server
  template:
    metadata:
      labels:
        app: monkey-type-server
    spec:
      containers:
        - name: server
          image: monkey-type-server:latest
          ports:
            - containerPort: 8787
          env:
            - name: PORT
              value: "8787"
            - name: NODE_ENV
              value: production
            - name: CORS_ORIGINS
              value: "https://your-web.example"
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: monkey-type-postgres
                  key: url
          readinessProbe:
            httpGet:
              path: /health
              port: 8787
          livenessProbe:
            httpGet:
              path: /health
              port: 8787
      securityContext:
        runAsNonRoot: true
        runAsUser: 1000
```

`DATABASE_URL` comes from a `Secret` (never inline credentials):

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: monkey-type-postgres
type: Opaque
stringData:
  url: postgres://user:password@postgres:5432/monkeytype
```

## Service

```yaml
apiVersion: v1
kind: Service
metadata:
  name: monkey-type-server
spec:
  selector:
    app: monkey-type-server
  ports:
    - port: 8787
      targetPort: 8787
```

## Env

- `PORT` (default `8787`)
- `HOST`
- `DATABASE_URL` (Postgres; `migrate()` runs `init.sql` on boot)
- `CORS_ORIGINS` (comma-separated allowlist; `*` default in dev)
- Web build needs `NEXT_PUBLIC_SERVER_WS_URL` pointing at this server
  origin (legacy `NEXT_PUBLIC_WORKER_WS_URL` accepted as fallback).

## Image

`Dockerfile` (repo root). Node 24 slim, `pnpm install --frozen-lockfile`,
native TypeScript type-stripping `node apps/server/src/index.ts`, `EXPOSE`
`PORT`, non-root `node` user.

## HA note (not in scope here)

Single replica only. For `replicas > 1`, add the `@socket.io/redis-adapter`
(Redis) and a shared room store; in-memory rooms are not shared between
pods. Rooms are ephemeral regardless.
