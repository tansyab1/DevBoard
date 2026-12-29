# One image for `web`, `worker` and `migrate` (ADR-0008). compose.yaml gives each its command.

FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app

FROM base AS packages
# The version of pnpm comes from package.json.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM packages AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
# `migrate` needs no TypeScript in the image then. `next start` would compile next.config.ts at each start.
RUN pnpm exec esbuild db/migrate.ts --bundle --platform=node --target=node24 --format=esm \
      --packages=external --sourcemap --outfile=dist/db/migrate.js \
 && pnpm exec esbuild next.config.ts --platform=node --target=node24 --format=esm --outfile=next.config.mjs
# What the compiler leaves for itself. The server needs none of it.
RUN rm -rf .next/cache .next/trace* .next/diagnostics .next/types && mkdir .next/cache

FROM base
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# The files belong to root, so the processes cannot change them.
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/next.config.mjs ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/db/migrations ./db/migrations
COPY --from=build /app/.next ./.next
COPY --from=build /app/platform/http/no-upgrades.ts ./platform/http/
USER node
EXPOSE 3000
# Architecture §8: outside production `web` listens on the loopback address only.
CMD ["sh", "-c", "case \"${DEVBOARD_ENV:-production}\" in production) host=0.0.0.0 ;; *) host=127.0.0.1 ;; esac; exec node --import ./platform/http/no-upgrades.ts node_modules/next/dist/bin/next start -H \"$host\""]
