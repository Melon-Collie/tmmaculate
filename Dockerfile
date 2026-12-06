# syntax=docker/dockerfile:1

# Built on the machine's own kind of processor whatever the image is for:
# what comes out is JavaScript, the same for every one. That keeps an image
# for ARM servers from being built in emulation.
FROM --platform=$BUILDPLATFORM node:24-slim AS build
WORKDIR /repo

# Install the pnpm version the repo pins in package.json.
COPY package.json ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")"

# Install dependencies first so this layer is reused until a manifest changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/scoring/package.json packages/scoring/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

# Collect the API with only its production dependencies.
RUN pnpm --filter @tmmaculate/api deploy --prod /out


# Only copies below, no RUN: this stage is made for other processors too.
FROM node:24-slim
LABEL org.opencontainers.image.source="https://github.com/Melon-Collie/tmmaculate" \
      org.opencontainers.image.description="Open source fantasy sports: the app and its API" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DIR=/app/public
WORKDIR /app

COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist
COPY --from=build /out/drizzle ./drizzle
COPY --from=build /repo/apps/web/dist ./public

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://localhost:' + process.env.PORT + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Applies pending database migrations, then serves the API and the web app.
CMD ["node", "dist/index.mjs"]
