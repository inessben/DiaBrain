import type { PrismaClient } from '@prisma/client';
import { forbidden, notFound } from '../lib/errors.js';

/**
 * Accepter ce qui a été adressé à un e-mail (partage, relation, transfert) exige d'avoir
 * prouvé la possession de cette adresse : sinon, créer un compte avec l'e-mail d'autrui
 * suffirait à intercepter ses invitations.
 */
export async function verifiedUser(db: PrismaClient, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, emailVerifiedAt: true, firstName: true },
  });
  if (!user) throw notFound();
  if (!user.emailVerifiedAt) {
    throw forbidden('EMAIL_NOT_VERIFIED', "Confirmez d'abord votre adresse e-mail.");
  }
  return user;
}

/** Nom affiché d'un compte auprès d'un autre : prénom saisi, sinon l'adresse. */
export const displayName = (u: { firstName: string | null; email: string }) =>
  u.firstName ?? u.email;
