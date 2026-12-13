# Linked-device build (Baileys). No browser, no Chromium.
# Debian slim rather than alpine: Baileys loads a WASM crypto core, and glibc
# avoids any surprise with musl.
FROM node:22-bookworm-slim

ARG YTDLP_VERSION=2026.12.12

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN pip3 install --no-cache-dir --break-system-packages "yt-dlp==${YTDLP_VERSION}" \
 || pip3 install --no-cache-dir "yt-dlp==${YTDLP_VERSION}"

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY baileys.js server.js ./
COPY src ./src
COPY assets ./assets

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "baileys.js"]
