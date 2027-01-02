# Maintenance et évolution

Pour qui exploite ou fait évoluer DiaBrain. Le fonctionnement est décrit dans
[architecture.md](architecture.md), l'installation et la configuration dans
[environments.md](environments.md).

## Surveiller

| Signal                                        | Sens                                       | Réaction                                                  |
| --------------------------------------------- | ------------------------------------------ | --------------------------------------------------------- |
| `/health/ready` en échec                      | Base injoignable                           | Voir « Base indisponible »                                |
| Réponses 503 `UNAVAILABLE`                    | Base saturée ou conflit passager           | Les clients réessaient seuls. Si cela dure : connexions   |
| Réponses 500                                  | Défaut du code                             | Journal de l'erreur, test qui la reproduit, correction    |
| Journal `événement abandonné`                 | Un abonné a échoué 10 fois                 | Voir « Files bloquées »                                   |
| Journal `e-mail abandonné`                    | Le service d'e-mail refuse ou est en panne | Vérifier `BREVO_API_KEY`, puis « Files bloquées »         |
| Journal `réponse rejouable non mémorisée`     | Écriture faite, réponse non gardée         | Rare et sans perte. Si répété : base saturée              |
| Aucun rappel envoyé, documents « en attente » | Le worker ne tourne pas                    | Relancer le worker : les rappels manqués sont rattrapés\* |

\* dans la limite de `REMINDER_CATCHUP_MINUTES`.

Aucune alerte n'est branchée : c'est à faire avec l'outil de l'hébergeur avant la production.

État des files, à lancer sur la base (aucune donnée de santé dans le résultat) :

```sql
SELECT 'événements' AS file, count(*) FILTER (WHERE "deadAt" IS NULL) AS en_attente,
       count(*) FILTER (WHERE "deadAt" IS NOT NULL) AS abandonnes
  FROM "OutboxEvent" WHERE "completedAt" IS NULL
UNION ALL
SELECT 'e-mails', count(*) FILTER (WHERE "deadAt" IS NULL),
       count(*) FILTER (WHERE "deadAt" IS NOT NULL)
  FROM "MailQueue" WHERE "sentAt" IS NULL
UNION ALL
SELECT 'documents', count(*), 0
  FROM "VaultDocument" WHERE "processingStatus" = 'PENDING';
```

## Incidents

**Base indisponible.** L'API répond 503 avec `retry-after`. Les applications gardent les données
et les saisies sur l'appareil et renvoient tout au retour. Rien à rejouer à la main.

**Files bloquées.** Corriger d'abord la cause, puis remettre les lignes abandonnées en file. Les
abonnés sont idempotents : rejouer un événement ne crée pas de doublon.

```sql
UPDATE "OutboxEvent" SET "deadAt" = NULL, attempts = 0, "nextAttemptAt" = now()
 WHERE "deadAt" IS NOT NULL AND "completedAt" IS NULL;
```

**Offre d'un compte incorrecte.** L'offre est recalculée depuis `Subscription` à chaque événement
du fournisseur. Ne pas modifier `User.plan` à la main : le prochain événement l'écraserait.
Demander au fournisseur de renvoyer l'événement. S'il n'avait pas pu être appliqué, il n'est pas
pris pour un doublon.

**Compte compromis ou téléphone perdu.** Changer le mot de passe ferme les autres sessions et
supprime leurs inscriptions aux notifications. Un jeton d'accès déjà délivré reste valable 15
minutes au plus.

**Fuite d'un secret.**

| Secret                   | Rotation                                                                                                                              | Effet                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `JWT_ACCESS_SECRET`      | Remplacer et redémarrer                                                                                                               | Les appareils renouvellent seuls leur jeton                   |
| `DATA_ENCRYPTION_KEYS`   | Ajouter la nouvelle clé **en tête**, garder l'ancienne. Aucune tâche ne rechiffre l'existant : la retirer rend illisible ce qui reste | Nouveaux jetons push et e-mails chiffrés avec la nouvelle clé |
| `BILLING_WEBHOOK_SECRET` | Remplacer en même temps chez le relais de paiement                                                                                    | Les événements signés avec l'ancien secret sont refusés       |
| Clés VAPID               | Remplacer les deux                                                                                                                    | Chaque navigateur doit réactiver ses notifications            |
| Clés S3                  | Créer la nouvelle, déployer, révoquer l'ancienne                                                                                      | Les URL signées en cours (5 min) échouent à la révocation     |

## Sauvegarder et restaurer

À organiser chez l'hébergeur : la base **et** le bucket, chiffrés, dans un périmètre HDS. Conserver
`DATA_ENCRYPTION_KEYS` à part : sans elle, une sauvegarde restaurée perd les jetons push et les
e-mails en file (pas les données de santé).

Après une restauration, la base est plus ancienne que les appareils. Vider `SyncChange` ne suffit
pas à les réaligner de façon sûre : la procédure reste à écrire et à essayer sur le staging avant
toute mise en production.

## Faire évoluer

### Ajouter une route

1. Schéma d'entrée dans `packages/core/src/schemas`, avec les briques de `common.ts` :
   `dateSchema` (jamais `z.coerce.date()`, qui lit `null` comme 1970), `nonEmptyText`,
   `MAX_QUANTITY`.
2. Service dans `apps/api/src/modules/<module>/service.ts`, qui commence par
   `access.profile(userId, profileId, fonctionnalité, mode)`.
3. Une ligne dans `ROUTES` de `permissions-matrix.test.ts`. Sans elle, la suite échoue : la route
   est alors essayée par 14 types d'utilisateurs.
4. La route dans le tableau « Routes » d'[architecture.md](architecture.md).

### Écrire sans défaut de concurrence

Un double appui ou deux appareils suffisent à envoyer la même demande deux fois au même moment.

| Situation                                 | Outil                                                    |
| ----------------------------------------- | -------------------------------------------------------- |
| Création limitée par l'offre              | `quotas.reserve(plan, quota, ctx, (tx) => …)`            |
| Modifier selon l'état lu (sac, voyage…)   | `lockRow(tx, table, id)`, **puis** lire l'état avec `tx` |
| Création unique sans ligne à verrouiller  | `lockKey(tx, clé)`                                       |
| Changer une quantité de stock             | `moveStock` (`services/stock-ledger.ts`), jamais à côté  |
| Changer un abonnement                     | `SubscriptionService.transaction`, qui recalcule l'offre |
| Écriture en base **et** fichier à effacer | Fichier d'abord, ligne ensuite                           |

Dans une transaction, toujours passer `tx` : une lecture faite avec `this.db` ne voit pas les
modifications en cours. Ne jamais avaler une erreur dans `catch` sans vérifier son type : une panne
de base prise pour « aucun accès » ferait effacer les données des appareils.

### Ajouter une entité synchronisée

Type dans `SYNC_ENTITIES`, déclencheur PostgreSQL dans une migration, type et mutations dans
`packages/client` (`entities.ts`, `mutations.ts`). `client.test.ts` vérifie l'ensemble de bout en
bout.

### Migrations

Relire le SQL généré avant de l'appliquer. `schema.prisma` ne sait pas décrire les déclencheurs ni
l'index `SyncChange_txid_seq_idx` : Prisma propose de **supprimer cet index** à chaque nouvelle
migration. Retirer la ligne `DROP INDEX "SyncChange_txid_seq_idx"`, sinon la synchronisation
ralentit.

Toute clé étrangère ajoutée demande un index, sauf vers le catalogue (tables petites, presque
jamais effacées).

### Dépendances

`pnpm outdated -r`, une famille à la fois (Expo avec `npx expo install --check`), puis les
vérifications complètes. La version de `prisma` et celle de `@prisma/client` doivent être égales.

`pnpm.overrides` (`package.json`) force des versions corrigées de dépendances indirectes. À retirer
quand Expo, Next et Prisma les demandent eux-mêmes. `pnpm audit --prod` signale encore des paquets
sans correctif compatible avec Expo 54 (`tar`, `image-size`, `decode-uri-component`, `minimatch`, `glob`) :
à revoir à la prochaine version d'Expo.

## Tests

| Suite                                  | Ce qu'elle garantit                                                   |
| -------------------------------------- | --------------------------------------------------------------------- |
| `packages/core`                        | Règles pures : offres, droits, récurrences, voyages                   |
| `packages/client`                      | File hors ligne, fusion, reprise après erreur                         |
| `permissions-matrix.test.ts`           | Chaque route de profil × 14 types d'utilisateurs                      |
| `robustness.test.ts`                   | Demandes simultanées, pannes, entrées extrêmes, appareils et sessions |
| `journeys.test.ts`, `accounts.test.ts` | Parcours complets, comptes, abonnements                               |
| `client.test.ts`                       | Le vrai client contre la vraie API                                    |
| `platform.test.ts`, `privacy.test.ts`  | Notifications, fichiers, synchronisation, RGPD                        |

Un fichier seul : `pnpm --filter @diabrain/api test src/modules/robustness.test.ts`. Les suites de
l'API partagent une base et s'exécutent l'une après l'autre. Pour les lancer en parallèle, donner à
chaque processus sa propre base (`TEST_DATABASE_URL`, nom finissant par `_test`).

Les mots de passe sont hachés à coût réduit pendant les tests (`src/test/setup.ts`), jamais
ailleurs.

Non couvert par les tests automatiques : l'interface web et mobile, un vrai téléphone, les vraies
boutiques d'applications, le stockage S3 réel, l'antivirus réel. Les deux derniers se vérifient sur le
staging avec `scripts/staging-check.mjs` ([staging.md](staging.md)).

## Mesures de référence

Relevées en local le 20 décembre 2026 (compte de 6 profils, 480 consommables, 360 rappels). Elles
servent à repérer une régression, pas à promettre un temps de réponse.

| Lecture                             | Médiane |
| ----------------------------------- | ------- |
| `/v1/me`                            | 17 ms   |
| `/v1/profiles/:id/brain`            | 37 ms   |
| `/v1/parent/overview` (5 enfants)   | 69 ms   |
| `/v1/sync/changes`, premier envoi   | 158 ms  |
| Passage des rappels, 20 000 rappels | 1,3 s   |

Le passage des rappels relit tous les rappels récurrents chaque minute. Vers quelques centaines de
milliers, il faudra enregistrer la prochaine date de chaque rappel et ne lire que ceux qui sont dus.

## Limites connues

- Si l'API s'arrête net entre une écriture et la mémorisation de sa réponse, le renvoi après deux
  minutes exécute l'écriture une seconde fois.
- Si la réponse à un renouvellement de session se perd, l'appareil est déconnecté : l'ancien jeton
  n'est jamais accepté deux fois. Choix de sécurité ; les données locales sont conservées.
- Les « Prochaines étapes » d'[architecture.md](architecture.md) listent ce qui reste à construire.

## Avant la production

Rien n'est déployé et aucun paiement n'est actif. Validation explicite requise pour : l'hébergement
HDS, les secrets de production, les sauvegardes et un essai de restauration, les alertes, les
fournisseurs de paiement, la relecture du catalogue par un professionnel, les essais sur de vrais
téléphones et un test d'intrusion.
