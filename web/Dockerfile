# Production image of the web UI (docs/operations/hosting.md). Build from web/:
#   docker build -t neuralgtr-web web
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
RUN npm run build

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# The one-time SQLite -> Postgres copy (scripts/sqlite-to-postgres.mts) and the schema it uses.
COPY --from=build /app/scripts/sqlite-to-postgres.mts ./scripts/
COPY --from=build /app/src/lib/server/accounts/schema.ts ./src/lib/server/accounts/
# Writable folder: the local PGlite database when no NEURALGTR_DATABASE_URL is set, the data key file.
RUN mkdir -p /app/.data && chown node:node /app/.data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
