# Node 22 + yt-dlp. No browser, no headless Chromium.
# ffmpeg is here only so yt-dlp can stream-copy two tracks into one mp4.
# Nothing in this image re-encodes video: 0.1 CPU cannot afford it.
FROM node:22-alpine

ARG YTDLP_VERSION=2026.11.23

RUN apk add --no-cache python3 py3-pip ffmpeg \
 && (pip install --no-cache-dir --break-system-packages "yt-dlp==${YTDLP_VERSION}" \
     || pip install --no-cache-dir "yt-dlp==${YTDLP_VERSION}") \
 && yt-dlp --version

WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY src ./src

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.js"]
