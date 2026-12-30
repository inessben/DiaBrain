/**
 * Durées de conservation et âge minimum. Seul endroit à modifier : l'API les applique et la
 * politique de confidentialité les affiche. Valeurs proposées, à faire valider par un juriste
 * avant l'ouverture au public.
 */
export const RETENTION = {
  /** Trace des accès et des actions (`AuditLog`). */
  auditDays: 365,
  /** Compte sans aucune activité : supprimé après ce délai. */
  inactiveAccountDays: 730,
  /** Délai laissé entre l'e-mail de prévenance et la suppression du compte inactif. */
  inactiveNoticeDays: 30,
} as const;

/** Âge à partir duquel un mineur consent seul (France, loi Informatique et Libertés, art. 45). */
export const MIN_ACCOUNT_AGE = 15;

export const MIN_AGE_LABEL = `J'ai ${MIN_ACCOUNT_AGE} ans ou plus.`;
export const MIN_AGE_HINT = `Avant ${MIN_ACCOUNT_AGE} ans, un parent crée le compte et y ajoute le profil de son enfant.`;
