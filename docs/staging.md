# Mettre le staging en service

Le staging est une copie de la production, avec ses propres données et ses propres secrets. Il sert
à essayer DiaBrain en conditions réelles avant de l'ouvrir. Suivre les étapes dans l'ordre : chacune
se termine par une vérification. N'y mettre que des données inventées.

Les adresses en `exemple.fr` sont à remplacer par les vôtres.

## Ce qui tourne

| Élément       | Rôle                                       | Accès public                  |
| ------------- | ------------------------------------------ | ----------------------------- |
| Site          | Next.js, `app.staging.exemple.fr`          | Oui, HTTPS                    |
| API           | Image `runtime`, `api.staging.exemple.fr`  | Oui, HTTPS, derrière le proxy |
| Worker        | Même image, commande `node dist/worker.js` | Non                           |
| ClamAV        | Antivirus des documents                    | Non                           |
| PostgreSQL 17 | Base                                       | Non                           |
| Stockage S3   | Documents du coffre-fort                   | URL signées seulement         |
| Brevo         | Envoi des e-mails                          | Service externe               |

Le worker est indispensable : sans lui, ni rappels, ni documents vérifiés, ni renvoi d'e-mails.

## 1. Réunir les accès

- [ ] Hébergeur certifié **HDS** pour la base, le stockage, les sauvegardes et les journaux.
      Demander le certificat et vérifier que chaque service utilisé est dans son périmètre.
- [ ] Un domaine, avec deux sous-domaines : un pour le site, un pour l'API.
- [ ] Un compte Brevo, avec le domaine d'expédition validé (enregistrements SPF, DKIM et DMARC).

## 2. Créer la base, le stockage et l'antivirus

**Base.** PostgreSQL 17, chiffrée au repos, joignable par le réseau privé. L'utilisateur doit pouvoir
créer des tables, des fonctions et des déclencheurs. L'adresse se termine par `?sslmode=require`.

**Stockage.** Un bucket privé, chiffré, réservé au staging, avec une clé d'accès limitée à ce bucket.
Règle CORS, dans la syntaxe S3 (la présentation varie selon l'hébergeur) :

```json
[
  {
    "AllowedOrigins": ["https://app.staging.exemple.fr"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["content-type", "x-amz-server-side-encryption"],
    "MaxAgeSeconds": 3600
  }
]
```

**Antivirus.** `clamd`, par exemple l'image `clamav/clamav`, sur le port privé 3310. Il charge ses
signatures en mémoire : prévoir environ 4 Go. `StreamMaxLength` doit dépasser 20 Mo, la taille
maximale d'un document.

Vérification de l'antivirus, à faire à la main : prendre la ligne de test inoffensive publiée sur
eicar.org et l'envoyer à `clamdscan -` dans le conteneur ClamAV. La réponse doit contenir `FOUND`.

## 3. Préparer les secrets

Les générer pour le staging et les ranger dans le gestionnaire de secrets de l'hébergeur. Ne pas les
réutiliser en production, ni les mettre dans le dépôt ou une conversation.

`JWT_ACCESS_SECRET` :

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

`DATA_ENCRYPTION_KEYS` :

```powershell
node -e "console.log('k1:'+require('crypto').randomBytes(32).toString('base64url'))"
```

Clés VAPID, pour les notifications du navigateur (facultatif) :

```powershell
npx web-push generate-vapid-keys
```

## 4. Configurer l'API et le worker

Les deux reçoivent **les mêmes variables**. `NODE_ENV=production` est déjà dans l'image. S'il manque
une valeur ou si l'une est dangereuse, le démarrage s'arrête en nommant la variable, jamais sa valeur.

| Variable                                | Valeur pour le staging                                           |
| --------------------------------------- | ---------------------------------------------------------------- |
| `APP_ENV`                               | `staging`                                                        |
| `DATABASE_URL`                          | Secret, avec `?sslmode=require`                                  |
| `APP_URL`                               | `https://app.staging.exemple.fr`                                 |
| `API_CORS_ORIGIN`                       | `https://app.staging.exemple.fr`                                 |
| `TRUST_PROXY`                           | `true`, si l'API n'est joignable que par le proxy                |
| `JWT_ACCESS_SECRET`                     | Secret de l'étape 3                                              |
| `DATA_ENCRYPTION_KEYS`                  | Secret de l'étape 3                                              |
| `MAIL_TRANSPORT`                        | `brevo`                                                          |
| `BREVO_API_KEY`                         | Secret                                                           |
| `MAIL_FROM`                             | `DiaBrain <no-reply@exemple.fr>`, sur le domaine validé          |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | Selon l'hébergeur                                                |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY`        | Secrets                                                          |
| `S3_FORCE_PATH_STYLE`                   | `true` par défaut ; `false` si l'hébergeur le demande            |
| `S3_SSE`                                | `AES256` ou `aws:kms`, selon l'hébergeur                         |
| `CLAMAV_HOST`, `CLAMAV_PORT`            | Adresse privée de ClamAV, `3310`                                 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Facultatif, les deux ensemble                                    |
| `VAPID_SUBJECT`                         | `mailto:` suivi de votre adresse de contact, avec les clés VAPID |

Les autres variables de [.env.example](../.env.example) ont une valeur par défaut qui convient.

## 5. Construire et déployer l'API

Depuis la racine du dépôt :

```powershell
docker build -f apps/api/Dockerfile --target migrate -t diabrain-api-migrate .
```

```powershell
docker build -f apps/api/Dockerfile --target runtime -t diabrain-api .
```

Envoyer les deux images dans le registre privé de l'hébergeur, puis lancer dans cet ordre :

1. **Migrations** : un passage de `diabrain-api-migrate`, avec `DATABASE_URL` seulement. Attendre
   `All migrations have been successfully applied`.
2. **Catalogue du matériel** : la même image, avec la commande
   `npx --no-install tsx prisma/catalog-import.ts`. Attendre `Catalogue importé`.
3. **API** : `diabrain-api`, port 4000. Sonde de vivacité `/health`, sonde de disponibilité
   `/health/ready`.
4. **Worker** : `diabrain-api`, avec la commande `node dist/worker.js`. Désactiver la sonde de l'image
   (`--no-healthcheck` avec Docker) : elle interroge le port 4000, que le worker n'ouvre pas.

Vérification : `https://api.staging.exemple.fr/health/ready` répond `{"status":"ok"}` et le journal
du worker contient `worker démarré`.

## 6. Compiler et déployer le site

Ces deux adresses sont inscrites dans le site **à la compilation** : les changer demande de
recompiler. Pour `STORAGE_PUBLIC_URL`, prendre l'hôte S3 si `S3_FORCE_PATH_STYLE=true`, sinon
`https://<bucket>.<hôte S3>`.

```powershell
$env:NEXT_PUBLIC_API_URL = 'https://api.staging.exemple.fr'
```

```powershell
$env:STORAGE_PUBLIC_URL = 'https://s3.exemple.fr'
```

```powershell
pnpm install --frozen-lockfile
```

```powershell
pnpm turbo run build --filter=@diabrain/web
```

Le site se lance avec `pnpm --filter @diabrain/web start` (port 3000). Il lui faut un hébergement
Node.js 22 : un simple dépôt de fichiers perdrait les en-têtes de sécurité. Le dépôt ne fournit pas
d'image Docker pour le site.

Sur le proxy, pour le site et l'API : certificat TLS, redirection de HTTP vers HTTPS, et en-tête
`Strict-Transport-Security: max-age=31536000`. L'API l'envoie déjà, le site non.

## 7. Lancer l'essai complet

Choisir une adresse que vous pouvez lire et qui n'a pas de compte sur ce staging. Depuis la racine
du dépôt, avec Node.js 22 :

```powershell
node scripts/staging-check.mjs --api https://api.staging.exemple.fr --web https://app.staging.exemple.fr --email vous@exemple.fr
```

Le script crée un compte, puis demande de **coller le lien reçu par e-mail**, sans l'ouvrir : il ne
sert qu'une fois. Compter ensuite deux à cinq minutes. Répondre dans les dix minutes, avant la fin
de la session.

Il contrôle : HTTPS et HSTS, la CSP, les origines autorisées, l'inscription, l'e-mail, le lien
d'urgence, l'envoi et la vérification d'un document, un rappel, l'export et la suppression du compte
et de son fichier. Il finit par la liste des étapes en échec, avec la variable à regarder.

Le compte d'essai est supprimé à la fin. Si le script est coupé avant, demander un nouveau mot de
passe depuis la page de connexion, puis supprimer le compte dans Réglages.

## 8. Vérifier à la main

Ce que le script ne voit pas :

- [ ] Sur un vrai téléphone : installer la PWA, couper le réseau, modifier un stock, rétablir le
      réseau, retrouver la modification sur un autre appareil.
- [ ] Recevoir une notification du navigateur, si les clés VAPID sont configurées.
- [ ] Déposer puis ouvrir une photo depuis le téléphone.
- [ ] Recevoir l'e-mail de mot de passe oublié et changer le mot de passe.
- [ ] Dans le journal de l'API, `remoteAddress` montre votre adresse et non celle du proxy. Sinon,
      tous les visiteurs partagent la même limite de demandes.
- [ ] Dans le journal du **proxy**, les adresses `/v1/emergency/…` n'apparaissent pas en entier. Le jeton
      qu'elles contiennent ouvre la carte d'urgence d'une personne. L'API le masque dans son propre
      journal, le proxy est à régler chez l'hébergeur.
- [ ] Restreindre l'accès au site du staging, ou au moins empêcher son indexation.

## 9. Alertes et sauvegardes

- [ ] Brancher les alertes sur les signaux de [maintenance.md](maintenance.md#surveiller), en
      commençant par `/health/ready`, l'arrêt du worker et les réponses 500.
- [ ] Provoquer une alerte (arrêter le worker) et vérifier que quelqu'un la reçoit.
- [ ] Activer les sauvegardes chiffrées de la base et du bucket. Noter leur durée de conservation dans
      la politique de confidentialité.
- [ ] Restaurer une sauvegarde dans une **nouvelle** base, y brancher l'API et retrouver un compte et
      un document connus. Noter le temps nécessaire.

La remise en phase des appareils après une restauration n'est pas encore écrite : voir
[maintenance.md](maintenance.md#sauvegarder-et-restaurer). À régler avant la production.

## À chaque nouvelle version

Migrations, puis API et worker ensemble, puis site, puis l'essai complet de l'étape 7. Pour revenir en
arrière, redéployer l'image précédente. Les migrations ne se défont pas : vérifier avant de déployer
que l'ancienne version fonctionne encore avec la base migrée.
