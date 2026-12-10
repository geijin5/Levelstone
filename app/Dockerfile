# Levelstone as one container: `docker compose -f deploy/docker-compose.yml up -d --build`
# (see deploy/SELF-HOSTING.md). The image is the Next.js standalone server, the database
# migrations it runs at start, and the PDF fonts. Data lives in Postgres and the /data volume.

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
# your public address, so forms submitted through Cloudflare Tunnel are accepted (next.config.ts)
ARG APP_URL=""
ENV APP_URL=${APP_URL}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# public/ can be empty, and git doesn't keep empty folders: make sure it's there for the copy below
RUN mkdir -p public && npm run build
# maintenance scripts, bundled so they run in the slim image: docker compose exec app node scripts/<name>.js
RUN npx esbuild scripts/bank-cleanup.ts --bundle --platform=node --target=node22 --outfile=.next/standalone/scripts/bank-cleanup.js       --alias:server-only=./test/server-only-stub.ts --external:pg-native --log-level=warning

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 FILES_DIR=/data/files
RUN groupadd -r -g 1001 app && useradd -r -u 1001 -g app app && mkdir -p /data/files && chown -R app:app /data
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
COPY --from=build --chown=app:app /app/db ./db
COPY --from=build --chown=app:app /app/src/lib/pdf/fonts ./src/lib/pdf/fonts
USER app
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
