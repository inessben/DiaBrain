# DESIGN.md : direction visuelle de DiaBrain

Ce fichier donne la direction du site, de la PWA et de l'application iOS et Android. Toute nouvelle
page part d'ici, puis passe le filtre antislop (`anti-slop/`).

## Référence

La composition s'inspire du template Aldmere (Webflow), choisi par la propriétaire du produit. On en
reprend la mise en page, jamais les photos, les textes ni le code.

| Repris du template                                 | Chez DiaBrain                                                                      |
| -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Photo plein écran, titre blanc géant dans le ciel  | Photo de famille fondue dans un ciel bleu : aucun texte ne couvre un visage        |
| Trois chiffres, puis une phrase géante illustrée   | Trois faits vérifiables, puis le lien entre les modules, ponctué de leurs icônes   |
| Cartes côte à côte : photo, bleu pâle, bleu vif    | Les quatre parcours, un seul ouvert                                                |
| Texte fixe à gauche, colonnes de 850 px à droite   | Quatre familles de modules : photo ou aplat, avec un extrait annoncé comme exemple |
| Écran bleu, une phrase au centre                   | La carte d'urgence, à la place des témoignages                                     |
| Tarifs et questions : titre à gauche, lignes fines | Offres, puis ce que DiaBrain ne fait pas                                           |
| Contact : étapes à gauche, formulaire à droite     | Étapes, puis le vrai formulaire d'inscription                                      |
| Bouton arrondi à pastille fléchée                  | « Créer un compte » seulement : la pastille reste rare                             |
| Pied de page bleu, nom géant en bas                | « DiaBrain. » en dégradé, sur toute la largeur                                     |

Écarté : les témoignages et les articles (nous n'en avons pas de vrais), les petites capitales
(quatrième taille de texte), le défilement ralenti et les chiffres qui roulent.

## Lecture du produit

Lecture : application d'organisation du quotidien pour des personnes vivant avec un diabète de
type 1 et leurs proches, dans un langage sobre, aéré, où une seule chose attire l'œil par écran.

**Réglages : ÉNERGIE 2 / RYTHME 3 / MOUVEMENT 2.**

- ÉNERGIE 2 : l'accueil parle fort par la taille de ses titres et son ciel ; les écrans de travail
  restent calmes.
- RYTHME 3 : chaque section de l'accueil a sa composition ; les écrans de travail partagent un seul
  gabarit, pour que l'on s'y retrouve sans réfléchir.
- MOUVEMENT 2 : réponse au toucher, survol, progression ; sur l'accueil seulement, le contenu apparaît
  une seule fois, à l'ouverture ou au défilement, et les photos glissent légèrement. Rien ne boucle ;
  `prefers-reduced-motion` coupe toutes les transitions.

## Les règles

1. **Une police** : Open Sans, partout, en 400 et 600.
2. **Trois tailles** : texte 16 px, sous-titre 24 px, titre de 36 à 56 px selon l'écran, jusqu'à
   112 px sur l'accueil et au pied de page. Une page n'en montre jamais plus de trois : la hiérarchie vient du poids, de l'encre douce et de l'espace.
3. **Un accent** : le bleu. Il ne colore que ce qui se touche ou se clique (boutons, liens, cases,
   focus). Un titre ou un chiffre n'est jamais bleu. Le bleu vif peut aussi servir de surface sur les
   pages publiques (`--blue`), toujours sous du texte blanc.
4. **Une bibliothèque d'icônes** : Phosphor, graisse « regular », via `components/icons.tsx`. Aucun
   SVG dessiné à la main. Une icône accompagne toujours un texte, visible ou lu.
5. **Une ombre** à peine visible (`--shadow`), sur les surfaces blanches posées sur le fond.
6. **De l'air** : sections de 80 à 160 px, panneaux de 24 à 48 px, texte de 60 caractères au plus.
7. **Une réponse immédiate** : à l'appui, un bouton se resserre sans délai ; une action qui attend le
   réseau montre une icône qui tourne et « Un instant ».

Exception assumée : le rouge. Il ne sert qu'aux erreurs et à la confirmation d'une suppression, où la
couleur évite une perte de données. Il est toujours doublé d'une icône et d'un texte.

### Sur iOS et Android

Mêmes règles, dans `apps/mobile/theme.ts` et `components/ui.tsx`. Ce qui change :

- Le titre fait 36 px, la valeur du site sur petit écran. Les tailles suivent le réglage de texte du
  téléphone ; seuls les cinq onglets sont limités, sinon leurs libellés seraient coupés.
- Les icônes viennent de `phosphor-react-native`, importées une par une dans `components/icons.tsx`.
- Les boîtes de dialogue et les sélecteurs de date sont ceux du système, avec sa police (loi de Jakob).

## Les lois d'UX, et où elles s'appliquent

| Loi                            | Application                                                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Effet esthétique-utilisabilité | Trois tailles, un accent, une ombre, une forme par usage : la cohérence donne confiance avant même l'usage.                               |
| Loi de Hick                    | Un bouton principal par écran. Navigation réduite à 4 liens (visiteur) et 6 (compte). Actions rares repliées dans « Autres actions ».     |
| Loi de Miller                  | Modules rangés en 4 familles, premiers pas en 4 étapes au plus, 5 onglets sur téléphone.                                                  |
| Loi de Fitts                   | Cibles de 48 px, boutons principaux de 52 px et pleine largeur sur téléphone, ligne entière cliquable, onglets sous le pouce.             |
| Seuil de Doherty (400 ms)      | Écritures enregistrées d'abord sur l'appareil ; état « appuyé » à 0 ms ; attente toujours montrée.                                        |
| Effet Von Restorff             | Un seul bouton principal par écran. Sur l'accueil, la carte d'urgence occupe un écran bleu à elle seule.                                  |
| Effet de gradient d'objectif   | Progression du sac (« 3 sur 4 ») et des premiers pas, avec la première étape déjà faite.                                                  |
| Règle du pic et de la fin      | Pic : « Tout est dans le sac. Vous pouvez partir. » Fin : l'accueil se termine par une proposition claire, la suppression par un message. |
| Loi de Jakob                   | Logo à gauche, cloche et engrenage à droite, onglets en bas, œil pour afficher le mot de passe, liens soulignés.                          |

## Identité

**Motif : la phrase finie.** Chaque grand titre se termine par un point, comme le logotype
« DiaBrain. ». Raison : la promesse est de « mettre un point » à ce qui encombre la tête. Le point a la
couleur du texte : il n'est pas cliquable.

**Preuve plutôt que promesse.** L'accueil montre un vrai contrôle de sac, que l'on peut cocher, dans la
famille « Sorties et voyages ».

**Photo d'accueil.** Une famille chez elle : DiaBrain sert aussi les parents et les proches. Rien ne dit
ni ne laisse croire que ces personnes utilisent DiaBrain. Versions allégées par
`apps/web/scripts/build-hero.mjs`, qui produit aussi les cadrages des parcours et des familles.

**Logo : provisoire.** Le nom « DiaBrain. » en Open Sans. L'icône d'application
(`apps/web/public/icon.svg`) est un « D. » blanc sur fond bleu, en attendant un vrai logo.

## Couleurs

| Rôle        | Clair     | Sombre    | Pourquoi                                                                                |
| ----------- | --------- | --------- | --------------------------------------------------------------------------------------- |
| Fond        | `#F6F9FD` | `#0A111F` | Blanc très légèrement bleuté, comme un ciel voilé.                                      |
| Surface     | `#FFFFFF` | `#131D30` | Panneaux et champs.                                                                     |
| Teinte      | `#E6EEF9` | `#1D2940` | Survol, étiquettes, cartes fermées.                                                     |
| Ciel        | `#A8CEF6` | `#1B3462` | Fond des écrans hors accueil, si besoin. Jamais sous un texte doux : 4,36 de contraste. |
| Encre       | `#0B1A38` | `#EEF3FB` | Texte, titres.                                                                          |
| Encre douce | `#4A5874` | `#AEBAD0` | Texte secondaire.                                                                       |
| Accent      | `#1A4FF0` | `#9DB4FF` | Bleu vif du template ; le cercle bleu est aussi le symbole international du diabète.    |
| Nuit        | `#0B1A38` | `#000000` | Carte d'urgence seulement.                                                              |
| Erreur      | `#B42318` | `#FF9A91` | Erreurs et suppression.                                                                 |

## Typographie

**Open Sans**, choix de la propriétaire du produit : neutre, très lisible à l'écran, dessinée avec des
formes ouvertes. Elle remplace Atkinson Hyperlegible Next, conçue pour la basse vision. Contrepartie :
le « I » et le « l » s'y ressemblent davantage. Les quantités sont en chiffres tabulaires.

## Formes

- Ce qui se presse est arrondi (boutons, filtres). Ce qui se lit ou se remplit garde des angles :
  12 px (champs, messages, étiquettes) et 24 px (panneaux). La forme dit donc ce qui est cliquable.
- Espacements sur une échelle de 8 px.

## Messages d'erreur

Dire ce qui s'est passé, ce que deviennent les données, et quoi faire. Jamais de code (« 404 »), de
mot technique (« requête », « ressource », « interne ») ni de reproche.

## Thèmes

Clair par défaut, sombre selon le réglage du système, et bascule manuelle mémorisée. Raison : l'app
sert le soir et la nuit (rappels, préparation du sac du lendemain).

## Ton

Français simple, phrases courtes, deuxième personne du pluriel. Pas de jargon marketing, pas de
chiffres sans source. Les modules ont des noms français.
