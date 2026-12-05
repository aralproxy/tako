FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    CORE_MODE=edge \
    CORE_BIN_DIR=/opt/tako-core \
    CORE_CONF_DIR=/data/core

# openssl is used to mint the self-signed certificate for native cores,
# unzip/tar for downloading those cores on first start, curl for health probes.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates unzip tar curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY . .

RUN mkdir -p /data /opt/tako-core && chown -R node:node /data /opt/tako-core /app
USER node

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["node", "src/server.js"]
