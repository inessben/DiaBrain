import { VAULT_MAX_FILE_BYTES } from './schemas/vault.js';
import { MIN_ACCOUNT_AGE, RETENTION } from './retention.js';
import { MEDICAL_DISCLAIMER } from './safety.js';
import { TERMS_VERSION } from './schemas/auth.js';

/**
 * Pages légales, communes au web et au mobile. Les faits techniques (données, durées, services)
 * suivent le code : les corriger ici quand il change.
 *
 * Un passage `[À COMPLÉTER : …]` est mis en évidence à l'écran, et la page se présente comme
 * provisoire tant qu'il en reste. Après l'ouverture au public, un changement de fond demande une
 * nouvelle `TERMS_VERSION`, donc un nouvel accord de chaque utilisateur.
 */
export type LegalId = 'legal-notice' | 'privacy' | 'terms';

export interface LegalSection {
  /** Ancre de la section. */
  id: string;
  title: string;
  text?: string[];
  list?: string[];
  /** Texte placé après la liste. */
  after?: string[];
}

export interface LegalDocument {
  id: LegalId;
  path: '/mentions-legales' | '/confidentialite' | '/conditions';
  title: string;
  summary: string;
  sections: LegalSection[];
}

const CONTACT = '[À COMPLÉTER : adresse e-mail de contact]';
const HOST = "[À COMPLÉTER : nom, adresse et téléphone de l'hébergeur certifié HDS]";
const VAULT_MAX_MB = VAULT_MAX_FILE_BYTES / 1024 / 1024;

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [
  {
    id: 'legal-notice',
    path: '/mentions-legales',
    title: 'Mentions légales',
    summary: 'Qui édite DiaBrain, qui héberge vos données et comment nous joindre.',
    sections: [
      {
        id: 'editeur',
        title: 'Éditeur',
        list: [
          'Nom ou raison sociale : [À COMPLÉTER : nom ou raison sociale]',
          'Forme juridique et capital : [À COMPLÉTER : forme et capital, si société]',
          'Adresse : [À COMPLÉTER : adresse du siège ou du domicile professionnel]',
          "Immatriculation : [À COMPLÉTER : SIREN et ville du registre, s'il y a lieu]",
          "TVA intracommunautaire : [À COMPLÉTER : numéro, s'il y a lieu]",
          'Téléphone : [À COMPLÉTER : numéro de téléphone]',
          `E-mail : ${CONTACT}`,
        ],
      },
      {
        id: 'publication',
        title: 'Direction de la publication',
        text: ['[À COMPLÉTER : prénom et nom de la personne responsable de la publication]'],
      },
      {
        id: 'hebergement',
        title: 'Hébergement',
        list: [
          `Données, documents et sauvegardes : ${HOST}`,
          "Site web, s'il est hébergé ailleurs : [À COMPLÉTER : nom, adresse et téléphone]",
        ],
      },
      {
        id: 'sante',
        title: 'Ce que DiaBrain ne fait pas',
        text: [
          MEDICAL_DISCLAIMER,
          "En cas d'urgence en France, appelez le 15 ou le 112. La carte d'urgence de DiaBrain ne prévient pas les secours.",
        ],
      },
      {
        id: 'propriete',
        title: 'Propriété intellectuelle',
        text: [
          "Le nom DiaBrain, les textes, le code et l'apparence du service appartiennent à leur éditeur, sauf mention contraire. Ce que vous enregistrez dans DiaBrain reste à vous.",
          'La police Atkinson Hyperlegible Next, utilisée sur le site, est publiée par le Braille Institute sous licence libre SIL Open Font License.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    path: '/confidentialite',
    title: 'Politique de confidentialité',
    summary: 'Quelles données DiaBrain enregistre, pourquoi, combien de temps, et vos droits.',
    sections: [
      {
        id: 'responsable',
        title: 'Qui est responsable de vos données',
        text: [
          'Le responsable du traitement est [À COMPLÉTER : nom ou raison sociale et adresse].',
          `Pour toute question sur vos données : ${CONTACT}. Délégué à la protection des données : [À COMPLÉTER : nom et contact, ou retirer cette phrase si aucun délégué n'est désigné].`,
        ],
      },
      {
        id: 'donnees',
        title: 'Les données enregistrées',
        list: [
          'Votre compte : adresse e-mail, mot de passe (une empreinte, jamais le mot de passe lui-même), prénom, langue, fuseau horaire, offre et accords donnés.',
          'Les personnes suivies : prénom, et si vous les indiquez, nom, date de naissance, année de diagnostic et notes.',
          "Votre organisation : matériel et stocks, sacs, rappels, voyages, et la carte d'urgence (allergies, équipement, consignes).",
          "Les personnes à prévenir : nom, lien et téléphone. Demandez-leur leur accord avant de les inscrire sur la carte d'urgence.",
          `Les documents que vous déposez dans le coffre-fort, jusqu'à ${VAULT_MAX_MB} Mo chacun.`,
          'Vos appareils : nom, type de navigateur ou de téléphone, dates de connexion, et identifiant de notification si vous les activez.',
          'La trace des accès à vos données : qui, quand, quelle rubrique. Jamais le contenu consulté.',
          "Les journaux techniques du serveur, qui contiennent l'adresse IP.",
        ],
        after: [
          "DiaBrain n'a aucun champ pour vos glycémies ou vos doses. Si vous en écrivez dans une note ou en déposez dans un document, elles sont conservées telles quelles et ne sont jamais interprétées.",
        ],
      },
      {
        id: 'finalites',
        title: 'Pourquoi, et sur quelle base',
        list: [
          'Enregistrer, synchroniser et partager vos données de santé : votre accord explicite (RGPD, article 9.2.a), donné à la création du compte.',
          "Gérer votre compte et fournir le service : l'exécution du contrat (article 6.1.b).",
          "Protéger les comptes, tracer les accès et corriger les pannes : l'intérêt légitime d'un service sûr (article 6.1.f).",
          'Vous écrire à propos des nouveautés : votre accord, facultatif et séparé (article 6.1.a).',
        ],
        after: [
          "Vos données ne sont ni vendues ni utilisées pour de la publicité. DiaBrain ne prend aucune décision automatisée à votre sujet : les rappels et les suggestions d'organisation restent des aides.",
        ],
      },
      {
        id: 'accord',
        title: 'Retirer votre accord',
        text: [
          "Dans Réglages, « Mes accords », vous pouvez retirer votre accord à tout moment. Le service se met alors en pause : ni synchronisation, ni rappels, ni partages, et le lien d'urgence ne s'ouvre plus. Rien n'est effacé. Vous pouvez toujours exporter vos données ou supprimer votre compte.",
        ],
      },
      {
        id: 'destinataires',
        title: 'Qui y a accès',
        list: [
          'Les proches que vous invitez, pour les seules rubriques que vous leur ouvrez. Vous pouvez arrêter un partage à tout moment.',
          "Toute personne qui possède votre lien d'urgence, pour la seule carte d'urgence, jusqu'à ce que vous le révoquiez.",
          `L'hébergeur des données : ${HOST}.`,
          "Brevo, pour l'envoi des e-mails du compte : votre adresse et le texte du message.",
          'Pour les notifications, si vous les activez : Expo, puis Apple ou Google sur téléphone ; le service de votre navigateur sur ordinateur. Ils reçoivent un texte général comme « Vous avez un rappel. », sans donnée de santé.',
          "L'équipe de DiaBrain, dans la limite de ce que demandent l'assistance et la sécurité : [À COMPLÉTER : personnes habilitées et règles d'accès].",
        ],
      },
      {
        id: 'transferts',
        title: "Hors de l'Union européenne",
        text: [
          "Les données de santé sont conservées ici : [À COMPLÉTER : pays d'hébergement].",
          "Certains services de notification peuvent traiter l'identifiant technique de votre appareil aux États-Unis. Garanties prévues : [À COMPLÉTER : clauses contractuelles types ou autre garantie, pour chaque prestataire].",
        ],
      },
      {
        id: 'durees',
        title: 'Combien de temps',
        list: [
          "Compte, personnes suivies et documents : jusqu'à ce que vous les supprimiez.",
          `Compte inactif : supprimé après ${RETENTION.inactiveAccountDays} jours sans activité. Un e-mail vous prévient au moins ${RETENTION.inactiveNoticeDays} jours avant ; il suffit d'ouvrir DiaBrain pour garder le compte. Ne sont pas concernés un abonnement DiaBrain+ en cours, ni un compte dont le lien d'urgence a servi pendant cette période.`,
          'Notifications lues : 180 jours.',
          'Connexion d’un appareil : 30 jours sans utilisation.',
          'E-mails mis en attente quand un envoi échoue : effacés au bout de 7 jours environ.',
          `Trace des accès : ${RETENTION.auditDays} jours. Après la suppression du compte, elle ne contient plus que des identifiants, sans nom ni adresse.`,
          'Journaux techniques et adresse IP : [À COMPLÉTER : durée].',
          'Sauvegardes : [À COMPLÉTER : durée avant effacement].',
        ],
      },
      {
        id: 'droits',
        title: 'Vos droits',
        list: [
          'Consulter et corriger vos données : directement dans l’application.',
          'Les récupérer : Réglages, « Exporter mes données ».',
          'Les effacer : Réglages, « Supprimer mon compte ».',
          `Limiter ou refuser un traitement, ou prévoir ce que deviendront vos données après votre décès : écrivez à ${CONTACT}.`,
        ],
        after: [
          'Nous répondons dans un délai d’un mois. Si la réponse ne vous convient pas, vous pouvez adresser une réclamation à la CNIL, sur cnil.fr.',
        ],
      },
      {
        id: 'enfants',
        title: 'Enfants et proches aidés',
        text: [
          "Un parent ou un représentant légal peut suivre un enfant depuis son propre compte. En créant le profil d'une autre personne, vous confirmez avoir le droit de le faire et l'informer dans la mesure du possible.",
          `Il faut avoir au moins ${MIN_ACCOUNT_AGE} ans pour créer son propre compte. Avant cet âge, un parent ou un représentant légal crée le sien et y ajoute le profil de l'enfant.`,
        ],
      },
      {
        id: 'appareil',
        title: 'Ce qui est gardé sur votre appareil',
        text: [
          "DiaBrain n'utilise ni cookie, ni mesure d'audience, ni traceur publicitaire. L'application garde sur l'appareil votre session, vos réglages et une copie de vos données, pour fonctionner sans réseau.",
          "Se déconnecter efface cette copie. Si la session expire ou si l'appareil est déconnecté à distance, la carte d'urgence y reste lisible jusqu'à ce que vous la supprimiez.",
        ],
      },
      {
        id: 'securite',
        title: 'Sécurité',
        text: [
          "Les mots de passe ne sont jamais conservés en clair, les documents sont contrôlés avant d'être disponibles et chaque accès d'un proche est tracé. Mesures de l'hébergeur : [À COMPLÉTER : chiffrement, certification HDS, sauvegardes].",
          'Si une fuite de données présente un risque élevé pour vous, nous vous en informons et prévenons la CNIL.',
        ],
      },
    ],
  },
  {
    id: 'terms',
    path: '/conditions',
    title: "Conditions d'utilisation",
    summary: 'Ce que vous pouvez attendre de DiaBrain, et ce que nous attendons de vous.',
    sections: [
      {
        id: 'objet',
        title: 'Ce que fait DiaBrain',
        text: [
          "DiaBrain aide les personnes vivant avec un diabète de type 1 et leurs proches à s'organiser : matériel, stocks, sacs, rappels, voyages, documents et carte d'urgence.",
          'Ces conditions sont conclues entre vous et [À COMPLÉTER : nom ou raison sociale]. Vous les acceptez en créant un compte.',
        ],
      },
      {
        id: 'medical',
        title: 'Un outil d’organisation, pas un soin',
        text: [MEDICAL_DISCLAIMER, "En cas d'urgence en France, appelez le 15 ou le 112."],
      },
      {
        id: 'compte',
        title: 'Votre compte',
        list: [
          'Donnez une adresse e-mail valide et gardez votre mot de passe pour vous.',
          'Déconnectez depuis les réglages un appareil perdu ou volé, puis changez votre mot de passe.',
          `Il faut avoir au moins ${MIN_ACCOUNT_AGE} ans. Avant cet âge, un parent ou un représentant légal crée son compte et y ajoute le profil de l'enfant.`,
        ],
      },
      {
        id: 'usage',
        title: 'Vos engagements',
        list: [
          'Vérifiez ce que vous saisissez : quantités, dates, allergies et consignes sont affichées telles quelles.',
          "N'enregistrez les données d'une autre personne que si vous en avez le droit.",
          "Ne déposez aucun fichier illicite ou malveillant, et n'essayez pas d'accéder aux données d'autrui.",
        ],
      },
      {
        id: 'partages',
        title: 'Partages et lien d’urgence',
        text: [
          "Vous choisissez les proches invités et ce qu'ils peuvent voir ou modifier. Vous restez responsable de ces choix.",
          "Le lien d'urgence ouvre votre carte sans mot de passe : donnez-le avec prudence et révoquez-le s'il a circulé.",
        ],
      },
      {
        id: 'rappels',
        title: 'Rappels et disponibilité',
        text: [
          "Un rappel peut arriver en retard ou ne pas s'afficher : téléphone éteint, notifications bloquées, réseau absent ou panne. Ne comptez pas sur DiaBrain seul pour un acte de santé important.",
          'Nous faisons de notre mieux pour garder le service accessible, sans pouvoir le garantir à tout moment. Gardez une copie de vos documents importants.',
        ],
      },
      {
        id: 'offres',
        title: 'Offres',
        text: [
          "L'offre gratuite comprend des limites, indiquées dans la présentation des offres. DiaBrain+ les élargit.",
          "Prix, durée, renouvellement, résiliation et droit de rétractation de DiaBrain+ : [À COMPLÉTER : à rédiger avant l'ouverture des abonnements].",
          "Quand DiaBrain+ s'arrête, rien n'est supprimé : les rubriques concernées passent en lecture seule et les partages sont suspendus.",
        ],
      },
      {
        id: 'fin',
        title: 'Arrêter',
        text: [
          `Un compte sans activité pendant ${RETENTION.inactiveAccountDays} jours est supprimé, après un e-mail envoyé au moins ${RETENTION.inactiveNoticeDays} jours avant.`,
          'Vous pouvez supprimer votre compte à tout moment depuis les réglages. La suppression est définitive : exportez vos données avant.',
          "Nous pouvons suspendre un compte qui met en danger le service ou d'autres personnes. Règles de préavis et de recours : [À COMPLÉTER : préavis, motifs et contact].",
          'Si DiaBrain devait fermer : [À COMPLÉTER : préavis et délai laissé pour exporter ses données].',
        ],
      },
      {
        id: 'responsabilite',
        title: 'Responsabilité',
        text: [
          '[À COMPLÉTER : limites de responsabilité, à faire rédiger par un juriste]. Aucune clause ne retire les droits que la loi vous donne en tant que consommateur.',
        ],
      },
      {
        id: 'changements',
        title: 'Changements',
        text: [
          'Si ces conditions changent sur le fond, DiaBrain vous demande un nouvel accord. Sans lui, le service se met en pause et vos données restent exportables et supprimables.',
        ],
      },
      {
        id: 'litiges',
        title: 'Droit applicable et litiges',
        text: [
          `Ces conditions suivent le droit français. En cas de problème, écrivez d'abord à ${CONTACT}.`,
          'Vous pouvez ensuite saisir gratuitement le médiateur de la consommation : [À COMPLÉTER : nom, adresse et site du médiateur].',
        ],
      },
    ],
  },
];

export const getLegalDocument = (id: LegalId): LegalDocument =>
  LEGAL_DOCUMENTS.find((d) => d.id === id)!;

const [LEGAL_YEAR, LEGAL_MONTH] = TERMS_VERSION.split('-').map(Number);
/** « Version de décembre 2026 ». */
export const LEGAL_VERSION_LABEL = `Version de ${new Intl.DateTimeFormat('fr-FR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}).format(new Date(Date.UTC(LEGAL_YEAR!, LEGAL_MONTH! - 1)))}`;

const MISSING = /(\[À COMPLÉTER : [^\]]+\])/;

/** Découpe un texte pour mettre en évidence les passages à compléter. */
export const legalParts = (text: string) =>
  text
    .split(MISSING)
    .filter(Boolean)
    .map((part) => ({ text: part, missing: MISSING.test(part) }));

/** Nombre de passages à compléter ; zéro : le document n'est plus provisoire. */
export const legalMissing = (doc: LegalDocument): number =>
  doc.sections
    .flatMap((s) => [...(s.text ?? []), ...(s.list ?? []), ...(s.after ?? [])])
    .flatMap(legalParts)
    .filter((p) => p.missing).length;

export const legalDraftNotice = (missing: number) =>
  `Texte provisoire : ${missing} ${missing > 1 ? 'passages restent' : 'passage reste'} à compléter, et l'ensemble doit être relu par un juriste avant l'ouverture au public.`;
