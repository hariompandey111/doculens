# API, worker and migrations share this image. Build from the repository root.
# Debian (glibc), not Alpine: the ONNX runtime used for embeddings needs it.
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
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
ENV NODE_ENV=production MODEL_CACHE_DIR=/app/models STORAGE_DIR=/data/storage
RUN npm ci --omit=dev --workspace @doclens/api --include-workspace-root && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
WORKDIR /app/apps/api
# Bake the embedding model into the image, so containers need no access to Hugging Face.
# The database URL is a placeholder: nothing connects during the build.
RUN DATABASE_URL=postgres://build:build@localhost:5432/build node dist/ingest/download-model.js \
  && mkdir -p /data/storage && chown -R node:node /data
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
