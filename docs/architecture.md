# Architecture DiaBrain

## Vue d'ensemble

Monorepo TypeScript géré avec **pnpm workspaces** et **Turborepo**.

```
apps/
  api/      API Fastify + Prisma (PostgreSQL) : source de vérité et synchronisation
  web/      Next.js (App Router) : client web installable en PWA
  mobile/   Expo + Expo Router : applications iOS et Android
packages/
  core/     Domaine partagé : fonctionnalités, offres, schémas zod, règles métier
docker/     Services locaux (init Postgres, stockage S3 local)
docs/       Architecture, environnements
```

Les trois clients importent `@diabrain/core`. Le serveur et les appareils partagent donc le même
catalogue de fonctionnalités, les mêmes schémas de validation et les mêmes règles (stocks,
Ready Check, DiaTravel).

```
 Web / PWA ─┐                         ┌─ PostgreSQL (données, chiffrées au repos)
 iOS ───────┼── HTTPS + JWT ── API ───┤
 Android ───┘          │              └─ Stockage S3 (fichiers DiaVault, chiffrés)
                       │                    ▲
                       └─ URL signées ──────┘  (les fichiers ne transitent pas par l'API)
```

## API (`apps/api`)

### Couches

```
src/
  server.ts            Démarrage, arrêt propre (SIGTERM)
  app.ts               Composition : plugins de sécurité, services, routes /v1
  config/env.ts        Configuration validée (zod) ; règles plus strictes en production
  plugins/             auth (JWT), errors (format d'erreur unique)
  services/
    container.ts       Injection des dépendances (db, stockage, env) dans les services
    access.ts          Contrôle d'accès central aux profils (titulaire, DiaCircle, offre)
    audit.ts           Journal d'audit (HDS)
    timeline.ts        Écriture des événements de Timeline
  modules/<module>/
    routes.ts          HTTP : validation des entrées (schémas de core), codes de statut
    service.ts         Règles métier, accès, quotas, persistance
  lib/                 crypto, erreurs, conversion d'énumérations, stockage objet
  test/                Outils de test (app de test, création de comptes)
```

Les routes ne contiennent pas de logique métier. Elles valident l'entrée puis appellent un
service. Les services ne dépendent pas de Fastify, ce qui permet de les tester et de les
réutiliser, par exemple dans un futur worker de notifications.

### Correspondance fonctionnalités → code

| Fonctionnalité          | Domaine (`packages/core`)            | API (`modules/`)                       | Données (`prisma`)                    |
| ----------------------- | ------------------------------------ | -------------------------------------- | ------------------------------------- |
| Comptes, sessions       | `schemas/auth.ts`                    | `auth`, `account`                      | `User`, `Session`                     |
| Mon Brain               | `schemas/profile.ts`                 | `profiles`                             | `Profile`                             |
| Brain Scan              | —                                    | — (à venir)                            | `VaultDocument.scanStatus/scanResult` |
| DiaVault                | `schemas/vault.ts`                   | `vault`                                | `VaultDocument` + stockage S3         |
| Smart Bags              | `schemas/bags.ts`                    | `bags`                                 | `Bag`, `BagItem`                      |
| Ready Check & Bag Reset | `bags.ts` (`readyCheck`, `resetBag`) | `bags` (`/ready-check`, `/reset`)      | `Bag.lastCheckAt/lastResetAt`         |
| Gestion des stocks      | `schemas/stock.ts`, `stock.ts`       | `supplies`                             | `SupplyItem`                          |
| Rappels                 | `schemas/reminders.ts` (RRULE)       | `reminders`                            | `Reminder`                            |
| DiaTravel               | `schemas/travel.ts`, `travel.ts`     | `trips`                                | `Trip`                                |
| Timeline                | —                                    | `timeline` (lecture), `TimelineWriter` | `TimelineEvent`                       |
| DiaCircle               | `schemas/circle.ts`                  | `circle`                               | `CircleMember`                        |
| Mode parent             | `profileSchema.isManagedChild`       | `profiles` (plusieurs profils = Plus)  | `Profile` (plusieurs par `User`)      |
| Carte d'urgence         | `emergencyCardSchema`                | `profiles` (`/emergency-card`)         | `EmergencyCard`, `EmergencyContact`   |
| Catalogue matériel      | —                                    | `catalog` (public)                     | `CatalogItem`, `CatalogCompatibility` |
| Traçabilité             | —                                    | `AuditService`                         | `AuditLog`                            |

### Routes

Toutes les routes métier sont versionnées sous `/v1`. Les données d'un profil sont imbriquées
sous `/v1/profiles/:profileId/...`.

| Méthode | Chemin                                                        | Accès                        |
| ------- | ------------------------------------------------------------- | ---------------------------- |
| GET     | `/health`, `/health/ready`                                    | public (sondes)              |
| GET     | `/v1/features`, `/v1/plans`, `/v1/catalog[/:id]`              | public                       |
| POST    | `/v1/auth/register`, `/login`, `/refresh`, `/logout`          | public, limite renforcée     |
| POST    | `/v1/auth/logout-all`                                         | connecté                     |
| GET/DEL | `/v1/me`, `GET /v1/me/export`                                 | connecté (RGPD)              |
| CRUD    | `/v1/profiles[/:profileId]`                                   | titulaire                    |
| GET/PUT | `/v1/profiles/:id/emergency-card`                             | titulaire ou proche autorisé |
| CRUD    | `/v1/profiles/:id/supplies`, `/bags`, `/reminders`, `/trips`  | titulaire ou proche autorisé |
| PATCH   | `/v1/profiles/:id/bags/:bagId/items/:itemId`                  | idem (Ready Check)           |
| POST    | `/v1/profiles/:id/bags/:bagId/ready-check`, `/reset`          | idem                         |
| CRUD    | `/v1/profiles/:id/vault/documents` + `/complete`, `/download` | titulaire ou proche autorisé |
| GET     | `/v1/profiles/:id/timeline?before=&limit=`                    | titulaire ou proche autorisé |
| CRUD    | `/v1/profiles/:id/circle`                                     | titulaire                    |
| GET     | `/v1/circle/invitations`, `POST .../:id/accept`               | invité                       |
| DELETE  | `/v1/circle/memberships/:id`                                  | proche (quitter un partage)  |

Erreurs : `{ "error": { "code", "message", "issues"? } }`. Codes HTTP : 400 validation,
401 non authentifié, 402 offre insuffisante, 403 partage en lecture seule, 404 introuvable
**ou non autorisé**, 409 conflit, 429 trop de requêtes.

Énumérations : l'API expose le format kebab-case de `core` (`pump-consumable`) et la base
stocke le format Prisma (`PUMP_CONSUMABLE`). La conversion se fait dans les services
(`lib/enums.ts`).

## Sécurité

| Sujet            | Mesure                                                                                                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mots de passe    | scrypt (N=2¹⁷, sel aléatoire), 12 caractères minimum, comparaison à temps constant, même réponse que l'e-mail existe ou non.                                                                                              |
| Sessions         | Jeton d'accès JWT HS256 de 15 min. Jeton de rafraîchissement aléatoire de 30 j, stocké haché (SHA-256), à usage unique. Sa réutilisation révoque la famille de sessions.                                                  |
| Contrôle d'accès | Un seul point d'entrée (`AccessService.profile`) : titulaire, ou proche DiaCircle accepté, non révoqué, sur la fonctionnalité partagée, avec le bon rôle. 404 plutôt que 403 pour ne pas révéler l'existence d'un profil. |
| Offres           | `minPlan` des fonctionnalités et `PLAN_LIMITS` appliqués côté serveur (402). L'offre du **titulaire** du profil fait foi.                                                                                                 |
| Entrées          | Validation zod de chaque corps, paramètre et requête. Corps limité à 1 Mo. Mises à jour partielles sans injection de valeurs par défaut (`parsePatch`).                                                                   |
| HTTP             | helmet (HSTS, nosniff, CSP…), CORS sur liste blanche, limite de débit globale et limite renforcée sur `/auth`.                                                                                                            |
| Fichiers         | Envoi et téléchargement par URL S3 signées de 5 min. Type et taille sont signés, puis la taille est revérifiée à la finalisation. Clés opaques, jamais exposées. Liste blanche de types MIME, 20 Mo max, quota par offre. |
| Journaux         | En-têtes `authorization` et `cookie` masqués. Aucune donnée de santé journalisée. Messages d'erreur 500 génériques.                                                                                                       |
| Audit            | `AuditLog` : qui, quoi, sur quel objet, quand, sans contenu. Tout accès d'un proche y est tracé.                                                                                                                          |
| RGPD             | Export complet (`GET /v1/me/export`), suppression du compte et des fichiers (`DELETE /v1/me`, confirmée par mot de passe).                                                                                                |
| Configuration    | En production, l'API refuse de démarrer avec un secret d'exemple, un secret JWT de moins de 64 caractères, un CORS non HTTPS ou un stockage non chiffré.                                                                  |

## Principes

- **Pas de décision médicale.** Le code ne manipule que de la logistique : objets, quantités de
  consommables, dates, documents, partages. Il ne calcule aucune dose et n'interprète aucune
  donnée glycémique. Tous les clients affichent `MEDICAL_DISCLAIMER`.
- **Confidentialité.** En production, les données de santé sont hébergées chez un hébergeur HDS
  et chiffrées au repos (base et stockage objet). Le partage DiaCircle est explicite, fait
  fonctionnalité par fonctionnalité, et révocable.
- **Fiabilité hors ligne.** Le service worker de la PWA met en cache la carte d'urgence
  (`apps/web/public/sw.js`). Le mobile devra la stocker localement.

## Prochaines étapes

1. Envoi des e-mails transactionnels : vérification d'adresse, invitation DiaCircle,
   réinitialisation du mot de passe.
2. Synchronisation hors ligne : suppressions logiques (`deletedAt`) et route
   `GET /changes?since=`. Les champs `updatedAt` sont déjà en place sur les modèles synchronisés.
3. Worker de notifications des rappels (Web Push, Expo Notifications) et nettoyage des envois
   DiaVault jamais finalisés.
4. Brain Scan : pipeline d'extraction asynchrone, résultats relus par l'utilisateur.
5. Abonnement DiaBrain+ : paiement et webhooks qui mettent à jour `User.plan`.
6. Clients web et mobile : client API typé sur ces routes. L'interface viendra ensuite.
