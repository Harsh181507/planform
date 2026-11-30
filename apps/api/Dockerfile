# Build context: repository root
FROM node:22-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/scene-schema/package.json packages/scene-schema/
COPY packages/plan-geometry/package.json packages/plan-geometry/
COPY packages/design-engine/package.json packages/design-engine/
COPY packages/scene-geometry/package.json packages/scene-geometry/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM manifests AS build
RUN npm ci --no-audit --no-fund -w @planform/api -w @planform/contracts -w @planform/scene-schema -w @planform/plan-geometry -w @planform/scene-geometry -w @planform/design-engine
COPY packages packages
COPY apps/api apps/api
RUN npm run build:packages && npm run build -w @planform/api

FROM manifests AS prod
RUN npm ci --omit=dev --no-audit --no-fund -w @planform/api -w @planform/contracts -w @planform/scene-schema -w @planform/plan-geometry -w @planform/scene-geometry -w @planform/design-engine

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod /app/node_modules node_modules
COPY --from=build /app/packages/contracts packages/contracts
COPY --from=build /app/packages/scene-schema packages/scene-schema
COPY --from=build /app/packages/plan-geometry packages/plan-geometry
COPY --from=build /app/packages/design-engine packages/design-engine
COPY --from=build /app/packages/scene-geometry packages/scene-geometry
COPY --from=build /app/apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
WORKDIR /app/apps/api
EXPOSE 4100
CMD ["node", "dist/main.js"]
