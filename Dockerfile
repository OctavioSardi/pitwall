# Shared workspace image. `api` and `web` are the compose targets.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:${PATH}"
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/data/package.json packages/data/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/dashboard/package.json apps/dashboard/package.json
COPY apps/mcp/package.json apps/mcp/package.json
RUN pnpm install --frozen-lockfile
COPY packages/contracts packages/contracts
COPY packages/data packages/data
COPY apps/api apps/api
COPY apps/dashboard apps/dashboard
COPY fixtures/serving fixtures/serving
RUN pnpm --filter @pitwall/contracts build \
    && pnpm --filter @pitwall/data build \
    && pnpm --filter @pitwall/api build \
    && pnpm --filter @pitwall/dashboard build \
    && pnpm --filter @pitwall/api deploy --prod --legacy /out/api

FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=4000 \
    PITWALL_REPO_ROOT=/opt/pitwall
WORKDIR /app
COPY --from=build --chown=node:node /out/api ./
COPY --from=build --chown=node:node /app/fixtures/serving /opt/pitwall/fixtures/serving
USER node
EXPOSE 4000
CMD ["node", "dist/index.js"]

FROM node:22-bookworm-slim AS web
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/dashboard/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/dashboard/.next/static ./apps/dashboard/.next/static
COPY --from=build --chown=node:node /app/apps/dashboard/public ./apps/dashboard/public
USER node
EXPOSE 3000
CMD ["node", "apps/dashboard/server.js"]
