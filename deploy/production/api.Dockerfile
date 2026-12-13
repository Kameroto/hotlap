FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS node-runtime

FROM node:22.23.2-bookworm@sha256:dd5847a04b0deee391fa145f1f4c6d214196668b6bcc7988ebed67249f226844 AS workspace
WORKDIR /app
ARG PNPM_TRUST_LOCKFILE=false
ENV CI=true XDG_CACHE_HOME=/pnpm/cache
RUN corepack enable && corepack prepare pnpm@11.18.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY services/api/package.json services/api/
COPY services/api/prisma-tools/package.json services/api/prisma-tools/

FROM workspace AS build
RUN --mount=type=cache,id=hotlap-pnpm-v11,target=/pnpm,sharing=locked \
    pnpm --filter @hotlap/api --filter @hotlap/prisma-tools install --frozen-lockfile \
      --store-dir=/pnpm/store --trust-lockfile="$PNPM_TRUST_LOCKFILE" --network-concurrency=12
COPY services/api/src services/api/src
COPY services/api/tsconfig.json services/api/
COPY services/api/prisma/schema.prisma services/api/prisma/
COPY services/api/prisma-tools/prisma.config.ts services/api/prisma-tools/
# Prisma config requires a URL during generation. Generation never connects to it.
RUN --network=none cd services/api/prisma-tools \
    && DATABASE_URL=postgresql://127.0.0.1:1/unused node node_modules/prisma/build/index.js generate \
    && cd .. && node node_modules/typescript/bin/tsc -p tsconfig.json \
    && find dist -type f \( -name '*.map' -o -name '*.d.ts' \) -delete

FROM workspace AS production-dependencies
RUN --mount=type=cache,id=hotlap-pnpm-v11,target=/pnpm,sharing=locked \
    pnpm --filter @hotlap/api install --prod --no-optional --frozen-lockfile \
      --store-dir=/pnpm/store --trust-lockfile="$PNPM_TRUST_LOCKFILE" --network-concurrency=12

FROM node-runtime AS runtime
ENV NODE_ENV=production
WORKDIR /app/services/api
COPY --from=production-dependencies /app/node_modules /app/node_modules
COPY --from=production-dependencies /app/services/api/node_modules ./node_modules
COPY --from=production-dependencies /app/services/api/package.json ./package.json
COPY --from=build /app/services/api/dist ./dist
USER node
CMD ["node", "dist/server.js"]

FROM workspace AS migration-dependencies
RUN --mount=type=cache,id=hotlap-pnpm-v11,target=/pnpm,sharing=locked \
    pnpm --filter @hotlap/prisma-tools install --frozen-lockfile \
      --store-dir=/pnpm/store --trust-lockfile="$PNPM_TRUST_LOCKFILE" --network-concurrency=12

FROM production-dependencies AS migration-config-dependencies
RUN cp -RL services/api/node_modules/dotenv /tmp/migration-dotenv

FROM postgres:18-bookworm@sha256:e742a2668255221388004f3a42b6150a2103f5054ab3a4a93ae9e4f01e551c35 AS migrate
WORKDIR /app/services/api/prisma-tools
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=migration-dependencies /app/node_modules /app/node_modules
COPY --from=migration-config-dependencies /tmp/migration-dotenv ../node_modules/dotenv
COPY --from=migration-dependencies /app/services/api/prisma-tools/node_modules ./node_modules
COPY services/api/prisma-tools/package.json services/api/prisma-tools/prisma.config.ts ./
COPY services/api/prisma ../prisma
COPY deploy/production/migrate.sh /usr/local/bin/hotlap-migrate
USER postgres
RUN --network=none psql --version \
    && DATABASE_URL=postgresql://127.0.0.1:1/unused node node_modules/prisma/build/index.js validate
ENTRYPOINT ["sh", "/usr/local/bin/hotlap-migrate"]
