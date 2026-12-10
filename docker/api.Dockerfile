# Slim Debian API image with the system OpenSSL needed by Prisma's migration engine.
FROM node:22-bookworm-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --filter "@erp/api..." \
 && pnpm --filter "@erp/api..." build
WORKDIR /repo/apps/api
RUN mkdir -p /data/documents && chown -R node:node /data
EXPOSE 3000
# Migrations and fake demo seeds run only when explicitly enabled for the local Compose stack.
# Production deployments should apply reviewed migrations as a separate release step.
ENV NODE_ENV=production
USER node
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS_ON_START\" = \"true\" ]; then test -n \"$MIGRATION_DATABASE_URL\" || { echo 'MIGRATION_DATABASE_URL is required when startup migrations are enabled' >&2; exit 1; }; DATABASE_URL=\"$MIGRATION_DATABASE_URL\" ./node_modules/.bin/prisma migrate deploy && ./node_modules/.bin/tsx prisma/seed/index.ts; fi; exec node dist/main.js"]
