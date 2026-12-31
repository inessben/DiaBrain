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
  client/   Client partagé : copie locale, écritures hors ligne, synchronisation
docker/     Services locaux (init Postgres, stockage S3 local)
docs/       Architecture, environnements
```

Les clients importent `@diabrain/core` et `@diabrain/client`. Le serveur et les appareils partagent donc le même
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
  worker.ts            Tâches de fond (processus séparé, plusieurs exemplaires possibles)
  app.ts               Composition : plugins de sécurité, services, routes /v1
  integrations.ts      Services externes : stockage S3, e-mail, antivirus, push, chiffrement
  jobs.ts              Tâches périodiques : outbox, documents, rappels, push, e-mails, entretien
  config/env.ts        Configuration validée (zod) ; règles plus strictes en production
  plugins/             auth (JWT), errors (format d'erreur unique), idempotency (rejeu sûr)
  services/
    container.ts       Injection des dépendances (db, stockage, env) dans les services
    access.ts          Contrôle d'accès central aux profils (titulaire, DiaCircle, offre)
    audit.ts           Journal d'audit (HDS)
    events.ts          Bus d'événements métier avec outbox (interconnexion fiable des modules)
    document-processing.ts  Vérification des fichiers DiaVault (type réel, antivirus, empreinte)
    notification-*.ts  Abonné « notifications » et envoi push (relances, désactivation)
    reminder-notifier.ts    Rappels dus → notifications (rattrapage sans doublon)
    mail-queue.ts      Envoi fiable des e-mails (file chiffrée, relances)
    timeline.ts        Projection des événements dans la Timeline
    auto-reminders.ts  Rappels automatiques (stocks, DiaVault, DiaTravel)
    stock-ledger.ts    Registre des stocks : seule écriture des quantités, historisée
  modules/<module>/
    routes.ts          HTTP : validation des entrées (schémas de core), codes de statut
    service.ts         Règles métier, accès, quotas, persistance
  lib/                 crypto, SecretBox, erreurs, énumérations, stockage objet, push, antivirus
  test/                Outils de test (app de test, création de comptes)
```

Les routes ne contiennent pas de logique métier. Elles valident l'entrée puis appellent un
service. Les services ne dépendent pas de Fastify, ce qui permet de les tester et de les
réutiliser, par exemple dans un futur worker de notifications.

### Correspondance fonctionnalités → code

| Fonctionnalité          | Domaine (`packages/core`)                      | API (`modules/`)                    | Données (`prisma`)                     |
| ----------------------- | ---------------------------------------------- | ----------------------------------- | -------------------------------------- |
| Comptes, sessions       | `schemas/auth.ts`, `schemas/account.ts`        | `auth`, `account`                   | `User`, `Session`, `AuthToken`         |
| Bénéficiaires           | `permissions.ts` (`BENEFICIARY_KINDS`)         | `profiles`, `beneficiaries`         | `Profile.kind`, `ProfileTransfer`      |
| Relations entre comptes | `schemas/account.ts` (`RELATION_KINDS`)        | `relations`                         | `AccountRelation`                      |
| Permissions             | `permissions.ts` (`ownerLevel`, `memberLevel`) | `AccessService`                     | `CircleMember.writeFeatures/expiresAt` |
| Offres, quotas          | `plans.ts` (`PLAN_LIMITS`, `quotaStatus`)      | `QuotaService`, `billing`           | `UsageCounter`                         |
| Abonnements             | `subscription.ts` (`entitlementFrom`)          | `billing` (`SubscriptionService`)   | `Subscription`, `BillingEvent`         |
| Mon Brain               | `brain.ts` (`brainActions`), `profile.ts`      | `brain` (`/brain`), `profiles`      | `Profile` + agrégation                 |
| Brain Scan              | `scan.ts` (`analyzeDocumentText`)              | `scan`                              | `VaultDocument.scanStatus/scanResult`  |
| DiaVault                | `schemas/vault.ts`                             | `vault`                             | `VaultDocument` + stockage S3          |
| Smart Bags              | `schemas/bags.ts`, `bags.ts`                   | `bags`                              | `Bag`, `BagItem`                       |
| Ready Check & Bag Reset | `bags.ts` (`readyCheck`, `refillFromStock`)    | `bags` (`/ready-check`, `/refill`…) | `Bag.lastCheckAt/lastResetAt`          |
| Gestion des stocks      | `schemas/stock.ts`, `stock.ts`                 | `supplies`, `stock-ledger`          | `SupplyItem`, `StockMovement`          |
| Rappels                 | `recurrence.ts` (RRULE), `automation.ts`       | `reminders`, `auto-reminders`       | `Reminder` (+ `sourceType/sourceId`)   |
| DiaTravel               | `travel.ts` (`travelPlan`), `schemas/travel`   | `trips` (`/plan`, `/prepare`)       | `Trip` (+ `bagId`, `spareUnits`)       |
| Timeline                | —                                              | `timeline`, `TimelineProjector`     | `TimelineEvent` (+ `actorId`)          |
| DiaCircle               | `schemas/circle.ts`                            | `circle`, `AccessService.scope`     | `CircleMember`                         |
| Mode parent             | `brain.ts`, `profileSchema.isManagedChild`     | `brain` (`/parent/overview`)        | `Profile` (plusieurs par `User`)       |
| Carte d'urgence         | `emergencyCardSchema`, `emergencyShareSchema`  | `profiles`, `emergency`             | `EmergencyCard`, `EmergencyShare`      |
| Catalogue matériel      | `catalog.ts`, `regions.ts`                     | `catalog` (public), `devices`       | `CatalogItem`, `CatalogSource`…        |
| Traçabilité             | —                                              | `AuditService`                      | `AuditLog`                             |

### Interconnexion : événements métier

Les modules ne s'appellent pas entre eux pour leurs effets de bord. Après chaque écriture,
un service publie un événement (`services/events.ts`) ; deux abonnés réagissent :

| Événement                                   | Timeline | Rappels automatiques                                    |
| ------------------------------------------- | -------- | ------------------------------------------------------- |
| `supply.created/updated`, `stock.moved`     | oui¹     | réapprovisionnement (stock bas/vide), péremption (J-30) |
| `supply.deleted`                            | oui      | suppression des rappels du consommable                  |
| `document.uploaded/updated`                 | oui²     | renouvellement du document (J-30 avant expiration)      |
| `document.deleted`                          | oui      | suppression des rappels du document                     |
| `trip.created/updated`                      | oui²     | Ready Check la veille du départ                         |
| `trip.prepared`                             | oui      | + réapprovisionnement J-7 si le plan signale un manque  |
| `trip.deleted`                              | oui      | suppression des rappels du voyage                       |
| `document.rejected`                         | oui      | suppression des rappels du document (+ notification)    |
| `bag.checked/reset/refilled`, `scan.*`      | oui      | —                                                       |
| `emergency-card.*`, `circle.*`, `profile.*` | oui      | —                                                       |

¹ utilisation et réapprovisionnement seulement (pas les ajustements ni les sacs, déjà résumés).
² création seulement.

Règles des rappels automatiques (`core/automation.ts`) : identifiés par
(profil, source, objet, type), créés quand la condition apparaît, mis à jour quand l'objet
change, supprimés quand elle disparaît. Désactivés par l'utilisateur, ils le restent. Ils ne
comptent pas dans le quota de rappels de l'offre gratuite.

Les quantités ne changent que par `moveStock` (stocks, sacs, Brain Scan) : jamais de stock
négatif, même en concurrence, et chaque variation est historisée (`StockMovement`).

### Fiabilité des échanges entre modules

| Mécanisme                   | Garantie                                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outbox (`OutboxEvent`)      | Chaque événement est enregistré avant d'être distribué, dans la transaction de l'écriture quand le service en a une (`events.record(tx)` : DiaVault, Brain Scan). Rien n'est perdu si le processus s'arrête.                 |
| Abonnés isolés              | Un abonné en échec ne fait échouer ni la requête ni les autres abonnés : il reste dans `pending` et le worker le relance (délai exponentiel `retryDelayMs`, 10 tentatives, puis `deadAt` pour la supervision).               |
| Abonnés idempotents         | Timeline : une entrée par événement (`sourceEventId` unique). Rappels automatiques : relecture de l'objet courant (convergent même si un vieil événement est rejoué). Notifications : clé de déduplication.                  |
| Demandes simultanées        | Verrou sur l'objet ou sur le quota (`lib/db.ts`, `QuotaService.reserve`) jusqu'à la fin de la transaction : ni quota dépassé, ni stock ou analyse appliqués deux fois.                                                       |
| Base indisponible           | 503 `UNAVAILABLE` avec `retry-after`, distinct d'une erreur du code : les clients réessaient.                                                                                                                                |
| Réservation entre workers   | `FOR UPDATE SKIP LOCKED` + bail (`nextAttemptAt`) sur l'outbox, les documents, les envois push et les e-mails : plusieurs workers ne traitent jamais la même ligne.                                                          |
| Écritures rejouables        | En-tête `Idempotency-Key` (file hors ligne des clients) : même clé + même requête → même réponse (`idempotent-replayed: true`) ; autre requête → 422 ; requête en cours → 409 ; réponse 5xx non mémorisée. 24 h, par compte. |
| Règles de relance partagées | `core/reliability.ts` (`retryDelayMs`, `isRetryableStatus`) : clients et worker relancent de la même façon.                                                                                                                  |
| Intégrations externes       | E-mails : tentative immédiate puis file chiffrée (`MailQueue`). Push : un envoi par appareil, relancé, abandonné après 24 h. Antivirus ou stockage indisponible : le document reste en attente, jamais accepté par défaut.   |

Les noms d'abonnés (`timeline`, `auto-reminders`, `notifications`) sont enregistrés avec les
événements en attente : ne pas les renommer sans migrer `OutboxEvent.pending`.

### Stockage sécurisé et traitement des documents

**Fichiers.** Envoi direct au stockage S3 par URL signée (l'API ne voit jamais le fichier au
passage), chiffrement côté serveur (SSE obligatoire en production), clés opaques. Après
`…/complete`, le worker relit le fichier et le **vérifie** (`DocumentProcessor`) :

1. présence et taille exacte ;
2. type réel par signature (`core/files.ts`, `detectFileType`), identique au type déclaré ;
3. PDF sans contenu actif (JavaScript, lancement, pièces jointes, formulaires) ;
4. antivirus ClamAV (`clamd`, flux INSTREAM, rien n'est écrit sur disque ; obligatoire en production) ;
5. empreinte SHA-256 (intégrité, doublon dans le profil : `processing.duplicateOfId`).

`processing.status` : `pending` → `ready` ou `rejected` (motif : `unknown-type`,
`type-mismatch`, `active-content`, `malware`, `size-mismatch`, `missing`). Un fichier refusé
est supprimé du stockage, libère le quota, ne peut être ni téléchargé ni analysé (Brain Scan),
retire ses rappels et prévient le titulaire. Une panne (stockage, antivirus) n'est jamais un
refus : relance avec délai croissant, 8 tentatives. Les envois jamais finalisés sont
supprimés après `UPLOAD_ABANDON_HOURS`.

**Secrets en base.** `SecretBox` (AES-256-GCM, contexte lié, trousseau versionné
`DATA_ENCRYPTION_KEYS` : la première clé chiffre, toutes déchiffrent, `reseal` pour la
rotation) chiffre les jetons push et les e-mails en attente (qui peuvent contenir un lien de
connexion). Seule une empreinte SHA-256 sert à l'unicité.

### Synchronisation des appareils

Des déclencheurs PostgreSQL alimentent `SyncChange` pour chaque écriture sur les entités
synchronisées (`core/schemas/sync.ts`, `SYNC_ENTITIES` : profil, stocks, sacs, rappels,
voyages, documents, matériel, carte d'urgence), y compris les cascades et les écritures
automatiques : aucun service ne peut l'oublier.

`GET /v1/sync/changes` : sans curseur, instantané de tous les profils lisibles ; avec
curseur, modifications depuis (état courant ou suppression, une entrée par objet),
paginées (`hasMore`). Le curseur suit l'ordre `(txid, seq)` et ne sert que les transactions
terminées (`txid < pg_snapshot_xmin`) : une transaction longue ne peut pas valider derrière
le curseur d'un appareil (défaut classique d'un compteur ou de `updatedAt`). Chaque réponse
contient `scope` (profils et fonctionnalités lisibles) : le client retire ce qui en sort et
demande `GET /v1/sync/profiles/:id/snapshot` pour ce qui y entre (nouveau partage). Un
curseur illisible ou plus ancien que `SYNC_RETENTION_DAYS` donne **410 `SYNC_RESET`** :
l'appareil repart d'un instantané. Les écritures hors ligne repartent avec leur
`Idempotency-Key`.

### Notifications

| Source                                    | Notification                               | Catégorie   |
| ----------------------------------------- | ------------------------------------------ | ----------- |
| Rappel dû (worker, chaque minute)         | titulaire + proches qui lisent `reminders` | `reminders` |
| `document.rejected`                       | titulaire + proches qui lisent `dia-vault` | `documents` |
| `circle.invited` (invité ayant un compte) | invité (adresse vérifiée)                  | `sharing`   |
| `circle.accepted`, `circle.left`          | titulaire                                  | `sharing`   |

Boîte de réception (`/v1/notifications`) avec le détail ; préférences par catégorie (une
catégorie coupée garde la notification dans la boîte, sans push). **Aucune donnée de santé
chez un fournisseur push** : Expo (iOS, Android) reçoit un texte générique (`PUSH_TEXT`) et
des identifiants ; Web Push (VAPID) n'envoie **aucun contenu**, le service worker lit les
notifications non lues sur l'API. Les points d'envoi Web Push sont limités aux services des
navigateurs (pas de requête vers une adresse arbitraire). Un jeton refusé (`DeviceNotRegistered`, 410) désactive l'appareil. Les rappels manqués pendant une panne sont rattrapés
(`REMINDER_CATCHUP_MINUTES`) sans doublon.

### Worker et tâches de fond

`pnpm --filter @diabrain/api worker` (production : `node dist/worker.js`, même image que
l'API) ; en développement, `WORKER_IN_API=true` les exécute dans l'API.

| Tâche               | Fréquence | Rôle                                                                                                              |
| ------------------- | --------- | ----------------------------------------------------------------------------------------------------------------- |
| `outbox`            | 15 s      | Relance des abonnés en échec                                                                                      |
| `documents`         | 10 s      | Vérification des fichiers DiaVault                                                                                |
| `reminders`         | 1 min     | Rappels dus → notifications                                                                                       |
| `push`              | 10 s      | Envoi push et relances                                                                                            |
| `mail`              | 30 s      | Renvoi des e-mails en file (transport `brevo`)                                                                    |
| `maintenance`       | 1 h       | Envois abandonnés, rétention (sync, outbox, idempotence, notifications, e-mails, sessions échues, traces d'accès) |
| `inactive-accounts` | 1 h       | Comptes inactifs : e-mail de prévenance, puis effacement (`RETENTION`)                                            |

### Catalogue matériel

Le catalogue décrit les dispositifs DT1 (capteurs, lecteurs, pompes, pompes patch, stylos et
capuchons connectés, systèmes automatisés, applications, accessoires, consommables) avec leurs
caractéristiques, versions, compatibilités et disponibilités par pays.

**Aucun fait sans source.** Le catalogue vient d'un seul fichier versionné,
`apps/api/catalog/catalog.json`, relu en revue de code. Chaque appareil, caractéristique,
version, disponibilité et compatibilité y cite une source (`sources[]` : page fabricant, avis
d'une autorité de santé, régulateur), avec une date de consultation. L'import
(`pnpm catalog:import`) refuse le fichier entier si une source manque ou si une référence
est inconnue (`validateCatalogDataset`).

| Règle                        | Mise en œuvre                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Pas de donnée = inconnu      | `availabilityIn` et `assessCompatibility` renvoient `unknown`, jamais un oui/non supposé                                 |
| Pas de transposition de pays | Une compatibilité sourcée pour `US` vaut `unknown` en `FR` (`countryCoverage: not-covered`)                              |
| Versions logicielles         | `minVersionA/B` : `version-too-old` ou `version-to-confirm` si la version n'est pas connue                               |
| Dates                        | `validFrom/validUntil` (ex. fin de prise en charge d'un capteur par une pompe)                                           |
| Relecture                    | `reviewStatus` : `draft` (sourcé, relecture professionnelle en attente) ou `reviewed` ; `unverified` n'est jamais exposé |
| Retrait                      | Un appareil retiré du fichier est masqué (pas supprimé) : les stocks et le matériel liés restent                         |
| Caractéristiques             | Liste fermée `SPEC_KEYS` (logistique et usage), jamais un paramètre thérapeutique                                        |

Le jeu de départ est en `draft` : à faire relire par un professionnel de santé avant mise en
production, et à tenir à jour (les compatibilités évoluent avec les versions et les pays).

**Région.** L'utilisateur choisit son pays (`PUT /v1/me/region`, ISO 3166-1 alpha-2) ; la
région du monde en découle (`regionOf`). `GET /v1/regions` fournit l'annuaire des régions et
pays, nommés dans la langue demandée. Le pays filtre le catalogue (`?country=&available=`) et
sert de pays par défaut pour la vérification du matériel d'un profil.

**Mon matériel et équipement personnalisé.** `/v1/profiles/:id/devices` : appareils du
catalogue (identité copiée du catalogue, version logicielle saisie par l'utilisateur) ou
équipements personnalisés (type, marque, modèle libres). `…/devices/compatibility` évalue
chaque paire du matériel en cours ; un équipement personnalisé ou non listé est toujours
`unknown`. Le matériel porté est suggéré pour la carte d'urgence (Mon Brain).

### Parcours utilisateurs

1. **Ordonnance → stock** : DiaVault (envoi) → Brain Scan (`POST …/scan` avec le texte
   reconnu sur l'appareil ; le texte n'est pas conservé) → relecture → `…/scan/apply` :
   création ou réapprovisionnement des consommables, type et dates du document → rappel de
   renouvellement + Timeline. Aucune posologie n'est extraite, ni dans les quantités ni dans
   les libellés.
2. **Préparer une sortie** : Smart Bags → Ready Check (manques + stock disponible) →
   `…/refill` (le sac se complète depuis le stock, le stock diminue) → stock bas → rappel de
   réapprovisionnement. Au retour : Bag Reset, avec `returnToStock` pour ranger ce qui reste.
3. **Voyager** : DiaTravel → `…/plan` (unités à emporter selon la durée d'usage saisie par
   l'utilisateur, manques, ordonnance et certificat dans DiaVault, carte d'urgence, sac) →
   `…/prepare` (sac de voyage créé et relié, rappels Ready Check J-1 et réappro J-7).
4. **Au quotidien** : Mon Brain (`/brain`) agrège toutes les sections lisibles et en déduit
   les actions prioritaires (`brainActions`) ; l'agenda inclut les rappels dus.
5. **Accompagner un enfant** : Mode parent (`/parent/overview`) : chaque enfant géré ou
   partagé en tant que tuteur, avec cartable (Ready Check), PAI (expiration) et carte
   d'urgence. Un PAI expiré est une action urgente.
6. **Partager** : DiaCircle limite chaque section de Mon Brain et chaque événement de
   Timeline aux fonctionnalités partagées ; les actions d'un proche sont attribuées
   (`TimelineEvent.actorId`).
7. **Urgence** : lien public révocable de la carte (QR code) `GET /v1/emergency/:token`,
   sans compte, jeton haché, consultation auditée (`read-public`) et datée.

### Comptes, bénéficiaires et partage

**Compte et profil personnel.** Le compte (`User`) authentifie et porte le profil personnel du
titulaire (prénom, nom, langue, fuseau horaire : `PATCH /v1/me`), son offre et ses abonnements.
L'inscription exige le consentement explicite au traitement de données de santé
(`acceptTerms`, version `TERMS_VERSION` enregistrée ; voir « Protection des données »). Un lien envoyé par e-mail confirme
l'adresse ; il faut une adresse vérifiée pour accepter ce qui lui est adressé (partage,
relation, transfert) et pour l'essai DiaBrain+, sinon créer un compte avec l'e-mail d'autrui
suffirait à intercepter ses invitations.

**Bénéficiaires.** Un `Profile` est un bénéficiaire : la personne vivant avec un DT1.
`kind` : `self` (soi-même, un seul par compte), `child` (Mode parent), `relative` (proche aidé).
`isManagedChild` est conservé et toujours égal à `kind = child`. `GET /v1/beneficiaries`
liste les bénéficiaires du compte et ceux qui lui sont partagés, avec les droits effectifs.

**Relations entre comptes.** Lien de confiance (co-parent, conjoint, famille, aidant)
proposé par e-mail et accepté par l'autre compte. Il ne donne accès à aucune donnée ; il
permet de partager sans ressaisir d'adresse, avec acceptation immédiate, et y mettre fin
révoque tous les partages entre les deux comptes, dans les deux sens.

**Transfert.** Un bénéficiaire peut changer de titulaire (enfant devenu majeur, co-parent) :
le destinataire accepte (14 jours) et choisit ce que devient le bénéficiaire pour lui ;
toutes les données suivent ; l'ancien titulaire garde, s'il l'a choisi, un accès tuteur.

**Permissions.** Niveaux `none < read < write < manage`, calculés dans `core/permissions.ts`
et appliqués par `AccessService` (modes `read`, `write`, `manage`, `owner`) :

| Qui                         | Niveau sur une fonctionnalité                                                        |
| --------------------------- | ------------------------------------------------------------------------------------ |
| Titulaire                   | `manage` si son offre l'inclut, sinon `read` (une baisse d'offre ne cache rien)      |
| Titulaire, enfant ou proche | `read` sans Mode parent, sauf la carte d'urgence (toujours modifiable)               |
| viewer                      | `read` sur `sharedFeatures`                                                          |
| helper                      | `write` sur `writeFeatures`, `read` sur le reste du partage                          |
| guardian                    | `manage` sur `writeFeatures` (informations du profil, liens de la carte d'urgence)   |
| Tout proche                 | `none` si le partage est échu (`expiresAt`), révoqué, ou si le titulaire est en Free |

Supprimer, transférer et gérer les partages restent réservés au titulaire. DiaCircle et le
Mode parent ne se partagent pas ; une fonctionnalité partagée entraîne ses dépendances en
lecture (`ready-check` → `smart-bags`, `brain-scan` → `dia-vault`). Le titulaire consulte
le journal des accès de ses proches (`…/circle/activity`).

### Protection des données

DiaBrain traite des données de santé (RGPD, art. 9) : consentement explicite, accès tracés et
visibles, export et effacement à la demande. Code : `core/privacy.ts`,
`apps/api/src/modules/privacy`, `AccountService` (export, suppression).

**Consentements.** Deux finalités (`CONSENT_PURPOSES`) : `health-data` (obligatoire) et
`product-news` (facultative, désactivée par défaut, `productNews` à l'inscription). Chaque
accord ou retrait est ajouté à `ConsentRecord` (jamais modifié, sans adresse IP) : c'est la
preuve du consentement. L'état de `health-data` est recopié sur le compte
(`termsAcceptedAt`, `termsVersion`) et contrôlé par `app.authenticate` **à chaque requête** :

| Situation                                               | Effet                                                                                         |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Consentement retiré (`PUT /v1/me/consents/health-data`) | 403 `CONSENT_REQUIRED` pour le titulaire, immédiatement (sans attendre l'expiration du jeton) |
| Nouvelle version des conditions (`TERMS_VERSION`)       | idem jusqu'au nouvel accord, qui doit citer la version en vigueur (sinon 409)                 |
| Proches DiaCircle du titulaire                          | 404 : partages suspendus (`AccessService`)                                                    |
| Lien public de la carte d'urgence                       | 404 : suspendu (la copie hors ligne de l'appareil demeure)                                    |
| Rappels et notifications                                | plus aucun (`profileRecipients`)                                                              |

Rien n'est effacé : un nouvel accord rétablit tout. Restent accessibles sans consentement
(`app.authenticateAccount`) : compte, sessions, mot de passe, consentements, journal d'accès,
abonnement, export et suppression.

**Accès.** `GET /v1/me/access-log` présente au titulaire le journal d'audit qui le concerne :
consultations et modifications des données de ses bénéficiaires par d'autres (proche nommé,
lien d'urgence, traitement automatique, compte supprimé) et événements de son compte
(connexions, mot de passe, consentements, exports). Jamais de contenu. Pagination `before`.
Par profil, `GET …/circle/activity` détaille les accès des proches.

**Export** (`GET /v1/me/export`, droits d'accès et de portabilité). JSON versionné (`format`)
: compte, consentements, sessions, appareils push, notifications, abonnements, usage,
relations, partages, bénéficiaires et toutes leurs données, journal d'accès. Sans secret
(empreintes de mot de passe et de jetons, jetons push chiffrés, clés de stockage) ; chaque
document indique son chemin de téléchargement. Chaque export est audité.

**Effacement** (`DELETE /v1/me`, mot de passe ; `DELETE /v1/profiles/:id` pour un bénéficiaire).
Fichiers supprimés d'abord (un échec n'efface rien et peut être réessayé), puis en une
transaction : invitations reçues révoquées, traces sans clé étrangère purgées
(`PrivacyService.purgeProfiles` : événements de l'outbox, notifications reçues par les proches ;
réponses mémorisées d'`Idempotency-Key`), puis compte et cascade (bénéficiaires, données,
sessions, consentements, notifications, appareils). Conservés : le journal d'audit (traçabilité
HDS, identifiants sans contenu, l'auteur n'est plus rattachable à personne) et le journal de
synchronisation (identifiants seuls, il signale la suppression aux appareils des proches,
purgé après `SYNC_RETENTION_DAYS`). Les e-mails en file, chiffrés, sont purgés après 7 jours.

**Conservation.** Durées et âge minimum dans `packages/core/src/retention.ts`, repris par la
politique de confidentialité. Un compte est inactif quand aucune session n'est ouverte ni renouvelée
(la synchronisation en tâche de fond du téléphone compte comme une activité). Il est prévenu par
e-mail, puis effacé comme par `DELETE /v1/me`. Exemptés : DiaBrain+ en cours, lien d'urgence consulté
pendant la période. Sans e-mail accepté par le fournisseur, rien n'est effacé. L'âge est déclaré à
l'inscription (`oldEnough`), sans demander de date de naissance.

**Périmètre non médical.** Le modèle de données et les schémas d'entrée ne contiennent aucun
champ de dose, de glycémie ou de paramètre de traitement : `privacy.test.ts` le vérifie sur
tous les modèles Prisma et tous les schémas zod de `core` (`OUT_OF_SCOPE_FIELD`). Brain Scan
n'extrait aucune posologie (`stripDoses`). Le texte libre saisi par l'utilisateur (notes,
consignes de la carte d'urgence) est affiché tel quel, jamais interprété.

### Offres, quotas et abonnements

| Limite (`PLAN_LIMITS`)       | Free   | DiaBrain+ | Portée       |
| ---------------------------- | ------ | --------- | ------------ |
| Bénéficiaires                | 1      | 10        | compte       |
| Sacs                         | 2      | illimité  | bénéficiaire |
| Espace DiaVault              | 100 Mo | 5 000 Mo  | compte       |
| Rappels manuels actifs       | 5      | illimité  | bénéficiaire |
| Proches DiaCircle            | 0      | 10        | bénéficiaire |
| Analyses Brain Scan par mois | 0      | 100       | compte       |

Les quotas sont contrôlés par `QuotaService` (402 `QUOTA_EXCEEDED` avec `details` : quota,
limite, usage, `upgradeAvailable`) et exposés par `GET /v1/me/usage`. Les rappels
automatiques et les liens de carte d'urgence ne sont jamais limités : la sécurité ne
dépend pas de l'abonnement.

**Abonnements.** Le paiement est délégué (App Store, Google Play, Stripe) ; DiaBrain ne voit
aucun moyen de paiement. Un adaptateur par fournisseur traduit ses notifications dans
`billingEventSchema` (état complet) et l'envoie signé à `POST /v1/billing/events`
(HMAC-SHA256 de `t.corps`, en-tête `x-diabrain-signature: t=…,v1=…`, 5 min de tolérance).
Idempotent (`BillingEvent`) et insensible à l'ordre (`lastEventAt`). L'essai (14 j, une fois)
et les abonnements offerts sont gérés par DiaBrain (fournisseur `diabrain`).

`User.plan`/`planExpiresAt` est un cache recalculé à chaque changement (`entitlementFrom`) :
actif, essai et résilié ouvrent DiaBrain+ jusqu'à la fin de période ; un échec de paiement
ajoute `BILLING_GRACE_DAYS`. Les droits s'arrêtent à `planExpiresAt` sans tâche planifiée.

**Retour à l'offre gratuite** : rien n'est supprimé ni caché. Les fonctionnalités DiaBrain+
passent en lecture seule, les enfants et proches aidés aussi (sauf la carte d'urgence), les
partages DiaCircle sont suspendus, les quotas dépassés n'empêchent que les créations.

### Routes

Toutes les routes métier sont versionnées sous `/v1`. Les données d'un profil sont imbriquées
sous `/v1/profiles/:profileId/...`.

| Méthode | Chemin                                                        | Accès                        |
| ------- | ------------------------------------------------------------- | ---------------------------- |
| GET     | `/health`, `/health/ready`                                    | public (sondes)              |
| GET     | `/v1/features`, `/v1/plans`, `/v1/regions`                    | public                       |
| GET     | `/v1/catalog?q=&kind=&category=&country=&available=`          | public                       |
| GET     | `/v1/catalog/:id?country=`                                    | public                       |
| PUT     | `/v1/me/region`                                               | connecté                     |
| CRUD    | `/v1/profiles/:id/devices`, `GET …/devices/compatibility`     | titulaire ou proche autorisé |
| POST    | `/v1/auth/register`, `/login`, `/refresh`, `/logout`          | public, limite renforcée     |
| POST    | `/v1/auth/logout-all`, `/password/change`                     | connecté                     |
| GET/DEL | `/v1/auth/sessions[/:id]` (appareils connectés)               | connecté                     |
| POST    | `/v1/auth/verify-email[/request]`, `/password/forgot\|reset`  | public (lien e-mail)         |
| GET/DEL | `/v1/me`, `GET /v1/me/export`                                 | connecté (RGPD)              |
| GET/PUT | `/v1/me/consents[/:purpose]`                                  | connecté (RGPD)              |
| GET     | `/v1/me/access-log?before=&limit=`                            | connecté (RGPD)              |
| PATCH   | `/v1/me` (profil personnel)                                   | connecté                     |
| GET     | `/v1/me/subscription`, `/v1/me/usage`                         | connecté                     |
| POST    | `/v1/me/subscription/trial`, `/cancel`, `/resume`             | connecté                     |
| POST    | `/v1/billing/events`                                          | adaptateur de paiement signé |
| GET     | `/v1/sharing/options`                                         | public                       |
| GET     | `/v1/beneficiaries`, `/v1/profiles/:id/permissions`           | connecté                     |
| POST    | `/v1/profiles/:id/transfer`                                   | titulaire                    |
| GET/POS | `/v1/transfers`, `…/:id/accept`, `…/:id/decline`, DEL `…/:id` | destinataire, émetteur       |
| CRUD    | `/v1/relations`, `…/:id/accept`, `…/:id/decline`              | les deux comptes             |
| GET     | `/v1/sharing`, `/v1/profiles/:id/circle/activity`             | connecté, titulaire          |
| CRUD    | `/v1/profiles[/:profileId]`                                   | titulaire                    |
| GET/PUT | `/v1/profiles/:id/emergency-card`                             | titulaire ou proche autorisé |
| CRUD    | `/v1/profiles/:id/emergency-card/shares`                      | titulaire                    |
| GET     | `/v1/emergency/:token`                                        | public (lien secret)         |
| GET     | `/v1/profiles/:id/brain`                                      | titulaire ou proche          |
| GET     | `/v1/parent/overview`                                         | parent, tuteur               |
| CRUD    | `/v1/profiles/:id/supplies`, `/bags`, `/reminders`, `/trips`  | titulaire ou proche autorisé |
| PATCH   | `/v1/profiles/:id/bags/:bagId/items/:itemId`                  | idem (Ready Check)           |
| POST    | `/v1/profiles/:id/bags/:bagId/ready-check`, `/reset`          | idem                         |
| POST    | `/v1/profiles/:id/bags/:bagId/refill`                         | idem + stocks en écriture    |
| GET/POS | `/v1/profiles/:id/supplies/:supplyId/movements`               | titulaire ou proche autorisé |
| GET     | `/v1/profiles/:id/reminders/upcoming?days=&limit=`            | titulaire ou proche autorisé |
| GET/POS | `/v1/profiles/:id/trips/:tripId/plan`, `/prepare`             | titulaire ou proche autorisé |
| GET/POS | `/v1/profiles/:id/vault/documents/:docId/scan`, `/scan/apply` | DiaBrain+, proche autorisé   |
| CRUD    | `/v1/profiles/:id/vault/documents` + `/complete`, `/download` | titulaire ou proche autorisé |
| GET     | `/v1/profiles/:id/timeline?cursor=&limit=&feature=`           | titulaire ou proche autorisé |
| GET     | `/v1/sync/changes?cursor=&limit=`                             | connecté (profils lisibles)  |
| GET     | `/v1/sync/profiles/:id/snapshot`                              | titulaire ou proche          |
| GET     | `/v1/notifications?unread=&before=&limit=`                    | connecté                     |
| POST    | `/v1/notifications/:id/read`, `/v1/notifications/read-all`    | connecté                     |
| GET/PUT | `/v1/me/notifications/preferences`                            | connecté                     |
| CRUD    | `/v1/me/push-devices`, GET `…/web-config` (clé VAPID)         | connecté                     |
| CRUD    | `/v1/profiles/:id/circle`                                     | titulaire                    |
| GET     | `/v1/circle/invitations`, `POST .../:id/accept`               | invité                       |
| DELETE  | `/v1/circle/memberships/:id`                                  | proche (quitter un partage)  |

Erreurs : `{ "error": { "code", "message", "issues"? } }`. Codes HTTP : 400 validation,
401 non authentifié, 402 offre insuffisante (`PLAN_REQUIRED`) ou quota atteint
(`QUOTA_EXCEEDED`, avec `details`), 403 partage en lecture seule ou adresse non vérifiée, 404 introuvable
**ou non autorisé**, 409 conflit, 503 base momentanément indisponible (`UNAVAILABLE`), 410 synchronisation à reprendre (`SYNC_RESET`), 422 clé
d'idempotence réutilisée, 429 trop de requêtes.

Énumérations : l'API expose le format kebab-case de `core` (`pump-consumable`) et la base
stocke le format Prisma (`PUMP_CONSUMABLE`). La conversion se fait dans les services
(`lib/enums.ts`).

## Clients (web, PWA, iOS, Android)

`packages/client` porte toute la logique ; chaque application ne fournit que sa plateforme
(`Platform` : stockage, secrets, verrou, réseau) et ses écrans.

| Environnement | Stockage                         | Session            | Envoi application fermée             |
| ------------- | -------------------------------- | ------------------ | ------------------------------------ |
| Web et PWA    | IndexedDB, partagé entre onglets | IndexedDB          | Background Sync (Chromium seulement) |
| iOS, Android  | SQLite                           | Trousseau/Keystore | Tâche de fond, quand le système veut |

**Hors ligne.** L'écran affiche la dernière copie reçue plus les écritures en attente. Chaque
écriture garde la même `Idempotency-Key` d'un essai à l'autre : une réponse perdue ne compte pas
deux fois. Un objet créé hors ligne porte un identifiant `local-…`, remplacé à l'envoi. Une
écriture refusée reste visible, à renvoyer ou à abandonner. Au-delà de 23 h d'incertitude, une
écriture non répétable (mouvement de stock) est soumise à l'utilisateur.

**Demandent une connexion** : compte, ouverture et envoi de documents, remplissage d'un sac depuis
le stock, préparation d'un voyage.

**Session révoquée.** L'appareil efface sa copie, sauf la carte d'urgence et les écritures non
envoyées, qui partent si le même compte se reconnecte.

**Mes données** (réglages, web et mobile). Accords (`PUT /v1/me/consents/:purpose`), export JSON et
suppression du compte, accessibles même sans accord en vigueur. Accord retiré : l'état est gardé
sur l'appareil (`Account.healthConsent`), les écrans sont suspendus et le téléphone déprogramme ses
rappels. Compte supprimé : la copie locale est effacée ; les autres appareils gardent la carte
d'urgence jusqu'à sa suppression depuis leurs réglages.

**Fuseau.** Une récurrence garde son heure locale dans le fuseau du titulaire (`User.timezone`,
transmis dans `scope`) : même date dans l'API, sur le téléphone et chez les proches.

**Rappels.** Le téléphone programme lui-même les rappels des 14 prochains jours (50 au plus) et
les déclare à l'API (`PUT /v1/me/push-devices/:id/local-reminders`), qui ne les notifie pas une
seconde fois. Le navigateur, lui, dépend du push : pas de rappel sans réseau. Par défaut, le titre
du rappel n'apparaît pas dans la notification.

**Service worker** (`apps/web/src/sw`, compilé dans `public/sw.js` par `scripts/build-sw.mjs`) :
pages disponibles hors ligne, Background Sync, notifications. L'API n'est jamais mise en cache.

Limites connues :

- deux appareils modifient le même champ hors ligne : la dernière écriture reçue l'emporte (les
  mouvements de stock, eux, s'additionnent) ;
- Android peut décaler un rappel de quelques minutes pour économiser la batterie ;
- sur iOS, une PWA doit être ajoutée à l'écran d'accueil pour recevoir des notifications.

## Sécurité

| Sujet            | Mesure                                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mots de passe    | scrypt (N=2¹⁷, sel aléatoire), 12 caractères minimum, comparaison à temps constant, même réponse que l'e-mail existe ou non.                                                                                                            |
| Sessions         | Jeton d'accès JWT HS256 de 15 min. Jeton de rafraîchissement aléatoire de 30 j, stocké haché (SHA-256), à usage unique. Sa réutilisation révoque la famille de sessions. Fermer une session supprime son inscription aux notifications. |
| Contrôle d'accès | Un seul point d'entrée (`AccessService.profile`) : titulaire, ou proche DiaCircle accepté, non révoqué, sur la fonctionnalité partagée, avec le bon rôle. 404 plutôt que 403 pour ne pas révéler l'existence d'un profil.               |
| Offres           | `minPlan` des fonctionnalités et `PLAN_LIMITS` appliqués côté serveur (402, `QuotaService`). L'offre effective du **titulaire** du profil fait foi.                                                                                     |
| Entrées          | Validation zod de chaque corps, paramètre et requête. Corps limité à 1 Mo. Mises à jour partielles sans injection de valeurs par défaut (`parsePatch`).                                                                                 |
| HTTP             | helmet (HSTS, nosniff, CSP…), CORS sur liste blanche, limite de débit globale et limite renforcée sur `/auth`.                                                                                                                          |
| CSP du site      | Scripts : même origine et empreintes calculées page par page à la compilation (`scripts/csp.mjs`), sans `unsafe-inline`. Connexions limitées à l'API et au stockage.                                                                    |
| Fichiers reçus   | Revérifiés par le worker : signature du type réel, contenu actif des PDF, antivirus ClamAV, empreinte SHA-256. Refusés : supprimés, inutilisables.                                                                                      |
| Secrets en base  | SecretBox AES-256-GCM (jetons push, e-mails en file), trousseau versionné avec rotation ; empreintes pour l'unicité.                                                                                                                    |
| Notifications    | Aucun contenu de santé chez les fournisseurs push (texte générique Expo, Web Push sans contenu) ; points d'envoi limités aux navigateurs.                                                                                               |
| Fichiers         | Envoi et téléchargement par URL S3 signées de 5 min. Type et taille sont signés, puis la taille est revérifiée à la finalisation. Clés opaques, jamais exposées. Liste blanche de types MIME, 20 Mo max, quota par offre.               |
| Journaux         | En-têtes `authorization` et `cookie` masqués. Jeton des liens d'urgence masqué dans les adresses. Aucune donnée de santé journalisée. Messages d'erreur 500 génériques.                                                                 |
| Audit            | `AuditLog` : qui, quoi, sur quel objet, quand, sans contenu. Tout accès d'un proche y est tracé.                                                                                                                                        |
| RGPD             | Consentements versionnés et journalisés, contrôlés à chaque requête ; journal d'accès ; export complet sans secret ; effacement du compte, des fichiers et des traces dérivées (voir « Protection des données »).                       |
| Configuration    | En production, l'API refuse de démarrer avec un secret d'exemple, un secret JWT de moins de 64 caractères, un CORS non HTTPS ou un stockage non chiffré.                                                                                |

## Principes

- **Pas de décision médicale.** Le code ne manipule que de la logistique : objets, quantités de
  consommables, dates, documents, partages. Il ne calcule aucune dose et n'interprète aucune
  donnée glycémique. Tous les clients affichent `MEDICAL_DISCLAIMER`. Un test refuse tout
  champ de dose, de glycémie ou de traitement dans le modèle de données et les schémas.
- **Confidentialité.** En production, les données de santé sont hébergées chez un hébergeur HDS
  et chiffrées au repos (base et stockage objet). Le partage DiaCircle est explicite, fait
  fonctionnalité par fonctionnalité, et révocable.
- **Fiabilité hors ligne.** Les données du compte, carte d'urgence comprise, sont copiées sur
  chaque appareil ; les saisies y sont enregistrées avant d'être envoyées (voir « Clients »).

## Prochaines étapes

1. Écrans manquants sur web et mobile : analyse de documents, historique, proches, mode parent,
   catalogue matériel. Leur page les présente comme « en construction ».
2. Push : exploiter les accusés différés d'Expo (receipts) ; supervision de l'outbox
   (`events.health()` : événements en attente et abandonnés) et des files (alertes).
3. Écritures concurrentes hors ligne : contrôle optimiste (`If-Match` sur `updatedAt`) pour
   signaler un conflit plutôt que d'écraser.
4. Brain Scan : OCR côté serveur pour les PDF sans couche texte (le flux actuel reçoit le
   texte reconnu sur l'appareil), puis reconnaissance enrichie du catalogue.
5. Adaptateurs de paiement (App Store Server Notifications v2, Google RTDN, Stripe) vers
   `POST /v1/billing/events`, et prix affichés depuis les boutiques. Changement d'adresse
   e-mail (avec revérification).
6. Mobile : projet EAS, clés FCM et APNs, puis essais sur de vrais téléphones et publication
   dans les boutiques.
7. Session web : les jetons sont dans IndexedDB. La CSP stricte empêche un script injecté de
   s'exécuter ; un cookie `HttpOnly` ajouterait une seconde barrière.
