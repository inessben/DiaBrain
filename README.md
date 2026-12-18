# DiaBrain

**L'assistant du quotidien pour les personnes vivant avec un diabète de type 1.**

## Objectif

Réduire la charge mentale liée au DT1 en centralisant l'organisation quotidienne dans une seule plateforme.

## Fonctionnalités

- **Mon Brain** : espace personnel et informations utilisateur.
- **Brain Scan** : analyse et structuration de documents.
- **DiaVault** : stockage sécurisé des documents.
- **Smart Bags** : gestion des sacs selon les activités.
- **Ready Check & Bag Reset** : préparation et réorganisation des sacs.
- **Gestion des stocks** : consommables, quantités et expirations.
- **Rappels** : routines et notifications personnalisées.
- **DiaTravel** : organisation des déplacements.
- **Timeline** : historique personnel.
- **DiaCircle** : partage avec les proches.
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
staging, production).

| Dossier         | Rôle                                                             |
| --------------- | ---------------------------------------------------------------- |
| `apps/api`      | API Fastify + Prisma/PostgreSQL : auth, accès, modules, stockage |
| `apps/web`      | Client web Next.js, installable en PWA                           |
| `apps/mobile`   | Applications iOS et Android (Expo)                               |
| `packages/core` | Domaine partagé : fonctionnalités, offres, schémas, règles       |

Prérequis : Node.js 22+, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env          # puis remplacer chaque « change-me »
pnpm db:up                    # PostgreSQL + stockage S3 local
pnpm db:migrate               # migrations
pnpm db:seed                  # catalogue sourcé + données fictives de développement
pnpm dev                      # API :4000, web :3000, Expo
```

Vérifications : `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm format:check`.
