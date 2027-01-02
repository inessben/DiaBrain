# Environnements

La même image et le même code tournent partout. Seule la configuration change : elle passe par
les variables d'environnement et est validée au démarrage par `apps/api/src/config/env.ts`.

| Environnement | `NODE_ENV`    | `APP_ENV`    | Base                       | Stockage fichiers         | Secrets                 |
| ------------- | ------------- | ------------ | -------------------------- | ------------------------- | ----------------------- |
| Local         | `development` | `local`      | Postgres Docker `diabrain` | SeaweedFS Docker (S3)     | `.env` (non versionné)  |
| Tests         | `test`        | `test`       | Postgres `diabrain_test`   | En mémoire                | Valeurs de test codées  |
| CI            | `test`        | `test`       | Service Postgres GitHub    | En mémoire                | Variables du workflow   |
| Staging       | `production`  | `staging`    | Postgres managé HDS, dédié | S3 HDS, bucket dédié, SSE | Gestionnaire de secrets |
| Production    | `production`  | `production` | Postgres managé HDS        | S3 HDS, SSE KMS           | Gestionnaire de secrets |

`NODE_ENV=production` active les contrôles stricts : secrets d'exemple refusés, secret JWT de
64 caractères au moins, CORS en HTTPS uniquement, chiffrement S3 obligatoire, e-mails réellement
envoyés (`MAIL_TRANSPORT=brevo`). Staging tourne
donc avec les mêmes garanties que la production, sans jamais partager ses données ni ses
secrets.

## Local

Prérequis : Node.js 22+, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env     # puis remplacer chaque « change-me »
pnpm db:up               # Postgres (+ base diabrain_test) et stockage S3 local
pnpm db:migrate          # applique les migrations à la base de dev
pnpm db:seed             # données fictives + compte de démo (refusé en production)
pnpm dev                 # API :4000, web :3000, Expo
```

- Les ports Docker sont liés à `127.0.0.1` uniquement.
- Si le port 5432 est pris, changer `POSTGRES_PORT` et le port dans `DATABASE_URL` et
  `TEST_DATABASE_URL`.
- La base `diabrain_test` est créée au **premier** démarrage du volume Postgres. Si le volume
  existait déjà, la créer une fois à la main :
  `docker compose exec postgres createdb -U diabrain diabrain_test`.

## Tests

```bash
pnpm test
```

- Les tests unitaires tournent toujours.
- Les tests d'intégration de l'API s'exécutent si `TEST_DATABASE_URL` est défini. Le nom de la
  base doit se terminer par `_test` (garde-fou). Les migrations y sont appliquées avec
  `prisma migrate deploy`. Rien n'est effacé : chaque test crée ses propres comptes.
- Le stockage S3 est remplacé par un stockage en mémoire.

## Migrations

| Commande                          | Usage                                                         |
| --------------------------------- | ------------------------------------------------------------- |
| `pnpm db:migrate`                 | Dev : crée une migration depuis `schema.prisma` et l'applique |
| `pnpm db:deploy`                  | Applique les migrations en attente (staging, production)      |
| `docker build --target migrate …` | Image du job de migration exécuté avant chaque déploiement    |

Une migration ne doit jamais être modifiée une fois fusionnée. En production, on n'utilise que
`migrate deploy`, jamais `migrate reset` ni `db push`.

## Staging et production

Mise en service pas à pas et essai complet : [staging.md](staging.md).

Image de l'API (build depuis la racine) :

```bash
docker build -f apps/api/Dockerfile --target runtime -t diabrain-api .
docker build -f apps/api/Dockerfile --target migrate -t diabrain-api-migrate .
```

Ordre de déploiement : job `migrate`, puis nouvelle version de `runtime`. Les sondes
`/health` (vivacité) et `/health/ready` (base joignable) sont prévues pour l'orchestrateur.

Exigences d'hébergement (données de santé) :

- Hébergeur certifié **HDS** pour la base, le stockage objet, les sauvegardes et les journaux.
- Base et stockage chiffrés au repos. Connexions TLS (`?sslmode=require` dans `DATABASE_URL`).
- Bucket DiaVault privé, sans accès public. CORS du bucket limité aux origines des clients.
- Secrets injectés par le gestionnaire de secrets de l'hébergeur, jamais dans l'image. Rotation
  de `JWT_ACCESS_SECRET` : déconnecte les jetons d'accès en cours (15 min au plus).
- `TRUST_PROXY=true` derrière un load balancer, pour que la limite de débit voie la vraie IP.
- Sauvegardes chiffrées de la base, avec restauration testée régulièrement.

## Pages légales

Textes communs au web et au mobile dans `packages/core/src/legal.ts`. Avant l'ouverture : remplacer
chaque `[À COMPLÉTER : …]`, puis faire relire par un juriste. L'avis « Texte provisoire » disparaît
de lui-même quand il n'en reste plus. Les durées annoncées suivent `jobs.ts` et les variables par
défaut. La trace des accès, les comptes inactifs et l'âge minimum se règlent dans
`packages/core/src/retention.ts`, que les textes reprennent : valeurs proposées, à faire valider.

## Site web

`pnpm --filter @diabrain/web build` demande `NEXT_PUBLIC_API_URL` et, dès que l'API est en HTTPS,
`STORAGE_PUBLIC_URL` (origine des URL signées du stockage). La CSP est fixée à la compilation : une
image par environnement. Ne pas lancer `next build` seul, `scripts/csp.mjs` doit passer après.

## Variables

Voir `.env.example`, qui sert de référence commentée. Variables publiques des clients :
`NEXT_PUBLIC_API_URL` (web) et `EXPO_PUBLIC_API_URL` (mobile). Elles sont incluses dans le
code livré aux appareils et ne doivent donc jamais contenir de secret.
