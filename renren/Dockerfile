FROM oven/bun:1-debian AS deps
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM deps AS builder
WORKDIR /app

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun --bun run build

FROM oven/bun:1-debian AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV SUBTITLE_DIR=/subtitle-backup-organized
ENV SUBTITLE_DB_PATH=/data/subtitles.sqlite

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next ./.next

EXPOSE 3006

CMD ["bun", "--bun", "run", "start-serving"]
