/**
 * Notifications : catégories que l'utilisateur peut couper, et textes envoyés aux
 * fournisseurs push. Un fournisseur (Apple, Google, navigateur) ne reçoit jamais de donnée
 * de santé : le texte est générique, le détail s'affiche dans l'application, après connexion.
 */
export const NOTIFICATION_CATEGORIES = ['reminders', 'documents', 'sharing', 'account'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationCategory, string> = {
  reminders: 'Rappels (routines, stocks, renouvellements, voyages)',
  documents: 'Documents du coffre-fort (vérification, analyse)',
  sharing: 'Partages avec les proches et transferts',
  account: 'Compte et abonnement',
};

/** Texte générique affiché sur l'écran verrouillé, par catégorie. */
export const PUSH_TEXT: Record<NotificationCategory, { title: string; body: string }> = {
  reminders: { title: 'DiaBrain', body: 'Vous avez un rappel.' },
  documents: { title: 'DiaBrain', body: 'Un document a été traité.' },
  sharing: { title: 'DiaBrain', body: 'Du nouveau dans vos partages.' },
  account: { title: 'DiaBrain', body: 'Information sur votre compte.' },
};

export const PUSH_PLATFORMS = ['web', 'expo'] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];
