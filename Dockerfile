# syntax=docker/dockerfile:1
# RedCard! — Deliberately Vulnerable Football App
# ⚠ Intentionally vulnerable. Run only on localhost (see docker-compose.yml).

ARG NODE_IMAGE=node:26-alpine

# ---- manifests: only package.json / package-lock.json files, for layer caching
FROM ${NODE_IMAGE} AS manifests
WORKDIR /src
COPY . .
RUN find . -type f ! -name package.json ! -name package-lock.json -delete \
 && find . -type d -empty -delete \
 && mkdir -p packages

# ---- build: full dev install, build the SPA
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY --from=manifests /src ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN mkdir -p packages && npm run build

# ---- runtime: production deps + API source (run via Node type stripping) + built SPA
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    RUNNING_IN_DOCKER=1 \
    PORT=3000
WORKDIR /app
COPY --from=manifests /src ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# Application files stay root-owned; the process runs as the unprivileged `node` user.
COPY --from=build /app/apps/api/src ./apps/api/src
COPY --from=build /app/apps/api/migrations ./apps/api/migrations
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/packages ./packages
COPY --from=build /app/challenges ./challenges

USER node
EXPOSE 3000
# The healthcheck calls 127.0.0.1, which the Host-header guard (app.ts) accepts.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Migrate, seed an empty database (first start only), then start the server.
CMD ["sh", "-c", "node apps/api/src/db/bootstrap.ts && exec node apps/api/src/server.ts"]
