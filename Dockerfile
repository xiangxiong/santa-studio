FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    STUDIO_STATE_FILE=/app/.data/state.json

WORKDIR /app
RUN install -d -m 0700 -o node -g node /app/.data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY *.mjs ./
COPY public/ ./public/

USER node
VOLUME ["/app/.data"]
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e 'fetch("http://127.0.0.1:" + process.env.PORT + "/api/health", { signal: AbortSignal.timeout(3000) }).then(response => process.exit(response.ok ? 0 : 1), () => process.exit(1))'

CMD ["node", "server.mjs"]
