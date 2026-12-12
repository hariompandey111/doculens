# One container for Render: web (public), API and worker (internal), sharing one disk.
# Build from the repository root. See render.yaml.
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM base AS api-build
RUN npm ci --workspace @doclens/api --include-workspace-root
COPY packages/shared packages/shared
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build -w @doclens/api

FROM base AS web-build
RUN npm ci --workspace web --include-workspace-root
COPY packages/shared packages/shared
COPY apps/web apps/web
# The web server forwards /api to the API inside the same container.
RUN API_URL=http://127.0.0.1:4000 npm run build -w web

FROM base AS runtime
ENV NODE_ENV=production MODEL_CACHE_DIR=/app/models STORAGE_DIR=/data/storage
RUN npm ci --omit=dev --workspace @doclens/api --include-workspace-root && npm cache clean --force
COPY --from=api-build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
COPY deploy/render/start.mjs apps/api/render-start.mjs
COPY --from=web-build /app/apps/web/.next/standalone /web
COPY --from=web-build /app/apps/web/.next/static /web/apps/web/.next/static
WORKDIR /app/apps/api
# Bake the embedding model into the image. The database URL is a placeholder: nothing connects.
RUN DATABASE_URL=postgres://build:build@localhost:5432/build node dist/ingest/download-model.js
# Starts as root only to prepare the mounted disk; the three processes run as the "node" user.
EXPOSE 10000
CMD ["node", "render-start.mjs"]
