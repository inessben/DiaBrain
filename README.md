# DiaBrain

**L'assistant du quotidien pour les personnes vivant avec un diabète de type 1.**

## Objectif

Réduire la charge mentale liée au DT1 en centralisant l'organisation quotidienne dans une seule plateforme.

## Fonctionnalités

Les noms affichés sont en français ; le nom interne (identifiant de code) est entre parenthèses.

- **Mon espace** (`my-brain`) : espace personnel et informations utilisateur.
- **Analyse de documents** (`brain-scan`) : analyse et structuration de documents.
- **Coffre-fort** (`dia-vault`) : stockage sécurisé des documents.
- **Sacs** (`smart-bags`) : gestion des sacs selon les activités.
- **Vérification des sacs** (`ready-check`) : préparation et réorganisation des sacs.
- **Stocks** : consommables, quantités et expirations.
- **Rappels** : routines et notifications personnalisées.
- **Voyages** (`dia-travel`) : organisation des déplacements.
- **Historique** (`timeline`) : historique personnel.
- **Proches** (`dia-circle`) : partage avec les proches.
- **Mode parent** : accompagnement d'un enfant.
- **Carte d'urgence** : informations essentielles accessibles rapidement.
- **Catalogue matériel** : dispositifs DT1, caractéristiques, versions, compatibilités et
  disponibilités par pays, chaque fait sourcé ; équipements personnalisés ; choix de la région.

## Plateformes

Web, PWA, iOS et Android, avec synchronisation des données.

## Modèle économique

Freemium avec une offre gratuite et un abonnement DiaBrain+.

## Principes fondamentaux

Sécurité et confidentialité des données, personnalisation et fiabilité. DiaBrain est un assistant d'organisation : il ne réalise aucun diagnostic, calcul de dosage ou décision thérapeutique.

## Développement

Monorepo TypeScript (pnpm + Turborepo). Détails dans [docs/architecture.md](docs/architecture.md)
(couches, routes, sécurité) et [docs/environments.md](docs/environments.md) (local, tests, CI,
staging, production), exploitation et évolution dans [docs/maintenance.md](docs/maintenance.md),
mise en service du staging dans [docs/staging.md](docs/staging.md).

| Dossier           | Rôle                                                             |
| ----------------- | ---------------------------------------------------------------- |
| `apps/api`        | API Fastify + Prisma/PostgreSQL : auth, accès, modules, stockage |
| `apps/web`        | Client web Next.js, installable en PWA                           |
| `apps/mobile`     | Applications iOS et Android (Expo)                               |
| `packages/core`   | Domaine partagé : fonctionnalités, offres, schémas, règles       |
| `packages/client` | Client partagé : copie locale, hors ligne, synchronisation       |

Prérequis : Node.js 22+, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env          # puis remplacer chaque « change-me »
pnpm db:up                    # PostgreSQL + stockage S3 local
pnpm db:migrate               # migrations
pnpm db:seed                  # catalogue sourcé + données fictives de développement
pnpm dev                      # API :4000, web :3000, Expo
```

Notifications de la PWA : renseigner `VAPID_PUBLIC_KEY` et `VAPID_PRIVATE_KEY` dans `.env`
(`npx web-push generate-vapid-keys`). Sur un téléphone, Expo Go
retrouve seul l'API de l'ordinateur (même réseau, port 4000) ; `EXPO_PUBLIC_API_URL` la remplace. Les notifications à distance sur
iOS et Android demandent un projet EAS (`extra.eas.projectId` dans `apps/mobile/app.json`) et des
clés APNs et FCM ; les rappels locaux fonctionnent sans.

Vérifications : `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`.
