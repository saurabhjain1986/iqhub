# ---------- Stage 1: Build API & Web UI ----------
FROM node:22-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json

RUN pnpm install --frozen-lockfile --dangerously-allow-all-builds || pnpm install --no-frozen-lockfile --dangerously-allow-all-builds

COPY apps/api ./apps/api
COPY apps/web ./apps/web

RUN pnpm --filter @iqhub/api build && pnpm --filter @iqhub/web build

# ---------- Stage 2: Production Runtime with Chromium ----------
FROM node:22-bookworm-slim AS runner

ENV NODE_ENV=production
ENV PORT=4100
ENV CHROME_PATH=/usr/bin/chromium
ENV IQHUB_DATA_DIR=/app/data
ENV IQHUB_WEB_DIST=/app/apps/web/dist
ENV IQHUB_ALLOW_LOCAL_TARGETS=1
ENV IQHUB_COOKIE_SECURE=false
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

# Install Chromium and common fonts so Playwright Content, Visual, Tag Audit, and Accessibility scans work reliably
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    fonts-liberation \
    fonts-dejavu-core \
    fonts-noto-color-emoji \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy compiled outputs and production dependencies
COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /app/data/artifacts /app/data/bs-runs && chown -R node:node /app/data

USER node

EXPOSE 4100

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4100/api/health || exit 1

CMD ["node", "apps/api/dist/index.js"]
