/** Erreur métier transmise au client avec un code stable (les messages peuvent évoluer). */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    /** Informations structurées pour le client (ex. quota atteint), jamais de donnée de santé. */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (code: string, message: string) => new AppError(400, code, message);
export const unauthorized = (message = 'Authentification requise.') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (code: string, message: string) => new AppError(403, code, message);
/** Utilisé aussi pour un accès refusé : on ne révèle pas l'existence d'une ressource d'autrui. */
export const notFound = (message = "Cet élément n'existe plus, ou n'est plus partagé avec vous.") =>
  new AppError(404, 'NOT_FOUND', message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);

/** Fonctionnalité réservée à DiaBrain+. */
export const planRequired = (message: string) => new AppError(402, 'PLAN_REQUIRED', message);

/** Limite de l'offre atteinte : le client peut proposer DiaBrain+ ou un nettoyage. */
export const quotaExceeded = (message: string, details: Record<string, unknown>) =>
  new AppError(402, 'QUOTA_EXCEEDED', message, details);

/**
 * Consentement au traitement des données de santé absent, retiré ou à renouveler (nouvelle
 * version des conditions) : le client affiche le texte en vigueur (`GET /v1/me/consents`).
 */
export const consentRequired = () =>
  new AppError(
    403,
    'CONSENT_REQUIRED',
    'Votre accord au traitement de vos données de santé est nécessaire pour continuer.',
  );
