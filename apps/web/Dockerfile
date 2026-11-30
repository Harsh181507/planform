# Build context: repository root
FROM node:22-bookworm-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/scene-schema/package.json packages/scene-schema/
COPY packages/plan-geometry/package.json packages/plan-geometry/
COPY packages/design-engine/package.json packages/design-engine/
COPY packages/scene-geometry/package.json packages/scene-geometry/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund -w @planform/web -w @planform/contracts -w @planform/scene-schema -w @planform/plan-geometry -w @planform/scene-geometry -w @planform/design-engine
COPY packages packages
COPY apps/web apps/web
RUN npm run build:packages && npm run build -w @planform/web

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3100 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
COPY --from=build /app/apps/web/public apps/web/public
USER node
EXPOSE 3100
CMD ["node", "apps/web/server.js"]
