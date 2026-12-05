FROM node:24-slim

ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
ARG http_proxy=$HTTP_PROXY
ARG https_proxy=$HTTPS_PROXY
ARG no_proxy=$NO_PROXY
ARG NODE_USE_ENV_PROXY

ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable

WORKDIR /app

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN pnpm install --frozen-lockfile --filter @monkey-type/web...

COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/web apps/web

ARG NEXT_PUBLIC_SERVER_WS_URL=""
ARG NEXT_PUBLIC_SITE_URL=""
ENV NEXT_PUBLIC_SERVER_WS_URL=$NEXT_PUBLIC_SERVER_WS_URL

RUN if [ -n "$NEXT_PUBLIC_SITE_URL" ]; then export NEXT_PUBLIC_SITE_URL; else unset NEXT_PUBLIC_SITE_URL; fi \
 && pnpm --filter @monkey-type/web build \
 && chown -R node:node apps/web/.next

ENV NODE_ENV=production
ENV PORT=3000

WORKDIR /app/apps/web

EXPOSE $PORT

USER node

CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0"]
