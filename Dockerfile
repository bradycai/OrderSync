# Multi-stage: the runtime image carries no build tooling and no source maps.
FROM node:24-alpine AS build
WORKDIR /app

# Manifests first so a dependency-free code change reuses the install layer.
COPY package.json package-lock.json ./
COPY shared/package.json   shared/
COPY backend/package.json  backend/
COPY frontend/package.json frontend/
RUN npm ci

COPY . .
RUN npm run build -w frontend

# Drop dev dependencies; the backend runs TypeScript through tsx at runtime.
RUN npm prune --omit=dev --workspaces --include-workspace-root

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache tini curl

COPY --from=build /app/node_modules   ./node_modules
COPY --from=build /app/package.json   ./package.json
COPY --from=build /app/shared         ./shared
COPY --from=build /app/backend        ./backend
COPY --from=build /app/frontend/dist  ./frontend/dist

USER node
EXPOSE 8787

# The load balancer uses the same endpoint; failing it pulls the instance out.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://localhost:8787/api/health || exit 1

# tini reaps zombies and forwards SIGTERM, which the graceful shutdown needs.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--import", "tsx", "backend/src/index.ts"]
