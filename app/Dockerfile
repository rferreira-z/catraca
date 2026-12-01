# syntax=docker/dockerfile:1
# Alvos: deps → build (tsc) → runtime (produto); test (typecheck + Vitest nos gates).

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM deps AS test
ENV NODE_ENV=test
COPY tsconfig.json tsconfig.build.json vitest.config.ts ./
COPY src ./src
COPY test ./test
CMD ["sh", "-c", "npm run typecheck && npm test"]

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY src/db/migrations ./dist/db/migrations
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
