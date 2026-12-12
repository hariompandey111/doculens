# API, worker and migrations share this image. Build from the repository root.
FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM base AS build
RUN npm ci --workspace @doclens/api --include-workspace-root
COPY packages/shared packages/shared
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build -w @doclens/api

FROM base AS runtime
ENV NODE_ENV=production STORAGE_DIR=/data/storage
RUN npm ci --omit=dev --workspace @doclens/api --include-workspace-root && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
WORKDIR /app/apps/api
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
