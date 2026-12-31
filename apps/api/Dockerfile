# Image de production de l'API DiaBrain. À construire depuis la racine du monorepo :
#   docker build -f apps/api/Dockerfile -t diabrain-api .
# Cibles : `runtime` (serveur, par défaut) et `migrate` (job de migration avant déploiement).

FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

# --- Dépendances + compilation ---
FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/client/package.json packages/client/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @diabrain/api...
COPY packages/core packages/core
COPY apps/api apps/api
RUN pnpm --filter @diabrain/core build && pnpm --filter @diabrain/api build

# Paquet autonome de l'API : dépendances de production seulement (pas de Next, Expo, CLI Prisma…).
# `deploy` y laisse un client Prisma vide : l'effacer, sinon `cp` range le vrai client dedans.
RUN pnpm --filter @diabrain/api deploy --legacy --prod /out \
  && rm -rf /out/node_modules/.prisma \
  && cp -r node_modules/.prisma /out/node_modules/.prisma \
  && rm -rf /out/src /out/prisma/seed.ts /out/vitest.config.ts /out/tsconfig*.json

# --- Job de migration (prisma migrate deploy, jamais reset) ---
FROM build AS migrate
WORKDIR /repo/apps/api
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# --- Image finale : sans sources TypeScript, sans outils de build, utilisateur non root ---
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/server.js"]
