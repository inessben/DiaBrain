# DESIGN.md : direction visuelle de DiaBrain

Ce fichier donne la direction des interfaces web et mobile. Toute nouvelle page part d'ici,
puis passe le filtre antislop (`anti-slop/`).

## Lecture du produit

Lecture : application d'organisation du quotidien pour des personnes vivant avec un diabète de
type 1 et leurs proches, dans un langage éditorial calme et très lisible.

**Réglages : ÉNERGIE 2 / RYTHME 3 (pages principales), RYTHME 2 (pages de module) / MOUVEMENT 1.**

- ÉNERGIE 2 : la marque doit se voir (grands titres, un bleu franc, un point couleur), sans
  ajouter de stress à un public qui en a déjà assez.
- RYTHME 3 sur l'accueil : chaque section a sa propre composition (déclaration typographique,
  index filtrable, parcours dépliables, bloc sombre d'urgence, liste des offres).
  RYTHME 2 sur les pages de module : même gabarit d'une page à l'autre, pour que l'on s'y
  retrouve sans réfléchir.
- MOUVEMENT 1 : survols, focus et transitions courtes seulement. Rien ne bouge tout seul ;
  `prefers-reduced-motion` coupe toutes les transitions.

## Références et ce qu'on en garde

Demandé par la propriétaire du produit : s'appuyer sur deux sites en adaptant leur structure.

| Référence                 | Utilisée pour               | Ce qu'on en reprend                                                                                                                                                                                                                                                      |
| ------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Aldmere (gabarit Webflow) | Pages principales           | En-tête fixe avec bouton d'action en capsule ; grands titres serrés terminés par un point ; ligne d'intro « titre à gauche, texte à droite » ; étapes en panneaux dépliables côte à côte ; liste d'offres en lignes ; pied de page plein bleu avec le nom en très grand. |
| Glooko XT                 | Pages secondaires (modules) | Bandeau de page avec titre et sous-titre ; grands panneaux teintés aux coins arrondis ; filtres en pastilles ; contenu groupé par catégorie.                                                                                                                             |

Ce qu'on ne reprend pas : les photos de personnes (aucune image réelle disponible), les chiffres
et témoignages (aucune donnée réelle), le bleu exact et la police des références.

## Identité

**Motif : le point.** Chaque grand titre finit par un point de couleur accent, comme le
logotype « DiaBrain. ». Raison : la promesse du produit est de « mettre un point » à ce qui
encombre la tête (sac vérifié, stock à jour, ordonnance rangée). Le point est le seul geste
décoratif répété.

**Logo : provisoire.** Le logotype est le nom « DiaBrain » composé dans la police de la marque,
suivi du point. L'icône d'application (`apps/web/public/icon.svg`) est un « D » sur fond bleu,
marqué provisoire en attendant un vrai logo.

## Couleurs

Trois couleurs de marque + un accent. Le rouge d'urgence est sémantique : il ne sert qu'à la
carte d'urgence et aux erreurs.

| Rôle              | Clair                 | Sombre                              | Pourquoi                                                                             |
| ----------------- | --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------ |
| Encre (texte)     | `#0D1B2E`             | `#EAF0F8`                           | Bleu nuit plutôt que noir : plus doux à lire longtemps.                              |
| Bleu de marque    | `#1F48C7`             | `#8CA8FF`                           | Le cercle bleu est le symbole international du diabète.                              |
| Teinte de panneau | `#E3ECF7`             | `#172840`                           | Regroupe les contenus sans bordures ni ombres.                                       |
| Accent            | `#B85A0A`             | `#F2A33A`                           | Abricot : le point final et les mots clés de la déclaration. Jamais sur les boutons. |
| DiaBrain+ (texte) | `#8A4B06`             | `#F5B866`                           | Même famille que l'accent : l'offre se repère sans couleur de plus.                  |
| Urgence           | `#B42318`             | `#C4261A` (fond), `#FF8A80` (texte) | Rouge réservé à l'urgence et aux erreurs.                                            |
| Fond / surface    | `#F4F7FB` / `#FFFFFF` | `#0A1422` / `#111E31`               |                                                                                      |

Contrastes mesurés (WCAG AA) : texte secondaire `#4A5870` sur teinte 6,03:1 ; blanc sur bleu
7,47:1 ; blanc sur rouge 6,57:1 ; accent clair sur fond 4,34:1 (réservé aux grands titres) ;
en sombre, texte secondaire `#A9B6CA` sur teinte 7,24:1.

## Typographie

**Atkinson Hyperlegible Next** (web), polices système (mobile).

- Raison : police dessinée par le Braille Institute pour les personnes malvoyantes. Le DT1
  expose à la rétinopathie, et l'app affiche des quantités, des dates et des numéros de lot où
  confondre 1, l et I, ou 0 et O, coûte cher.
- Mobile : police système, pour respecter la taille de texte choisie dans le téléphone.
- Titres en 800, interlettrage serré (-0,03 em) ; texte courant en 400, 1,0625 rem, interligne 1,55.
- Pas de capitales espacées : les sur-titres sont en minuscules, en gras, couleur bleu.

## Formes et espacements

- Rayons : 8 px (champs, petites pastilles), 20 px (panneaux), capsule (boutons seulement).
  La capsule signale « ceci est une action ».
- Pas d'ombres : la hiérarchie vient de la teinte des panneaux. Une seule ombre, sur l'en-tête
  fixe quand on défile, pour le détacher du contenu.
- Espacements sur une échelle de 4 px ; sections de 96 px (bureau) et 64 px (mobile).
- Cibles tactiles d'au moins 44 px ; le bouton « Carte d'urgence » fait 48 px.

## Thèmes

Clair par défaut, sombre selon le réglage du système, et bascule manuelle mémorisée (web).
Raison : l'app sert le soir et la nuit (rappels, préparation du sac du lendemain).

## Ton

Français simple, phrases courtes, deuxième personne du pluriel. Pas de jargon marketing, pas de
chiffres sans source. Les modules ont des noms français.
