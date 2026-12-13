FROM node:22.23.2-bookworm@sha256:dd5847a04b0deee391fa145f1f4c6d214196668b6bcc7988ebed67249f226844 AS build
WORKDIR /app
ARG PNPM_TRUST_LOCKFILE=false
ENV CI=true NEXT_TELEMETRY_DISABLED=1 XDG_CACHE_HOME=/pnpm/cache
RUN corepack enable && corepack prepare pnpm@11.18.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY services/api/package.json services/api/
COPY services/api/prisma-tools/package.json services/api/prisma-tools/
RUN --mount=type=cache,id=hotlap-pnpm-v11,target=/pnpm,sharing=locked \
    pnpm --filter web install --frozen-lockfile \
      --store-dir=/pnpm/store --trust-lockfile="$PNPM_TRUST_LOCKFILE" --network-concurrency=12
COPY apps/web apps/web
COPY tests/e2e/fixtures/fonts /build-fonts
COPY deploy/production/build-fonts.cjs /build-fonts/build-fonts.cjs
WORKDIR /app/apps/web
RUN --network=none node /build-fonts/build-fonts.cjs \
    && NEXT_FONT_GOOGLE_MOCKED_RESPONSES=/build-fonts/responses.cjs \
       NEXT_PUBLIC_API_URL=/api/v1 HOTLAP_WEB_STANDALONE=1 \
       node node_modules/next/dist/bin/next build --webpack \
    && node /build-fonts/build-fonts.cjs .next/static/media

FROM node:22.23.2-bookworm-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /build-fonts/licenses ./apps/web/public/font-licenses
USER node
CMD ["node", "apps/web/server.js"]
