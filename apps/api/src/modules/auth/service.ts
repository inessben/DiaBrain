import {
  TERMS_VERSION,
  type AuthTokens,
  type LoginInput,
  type RegisterInput,
} from '@diabrain/core';
import { Prisma, type AuthTokenPurpose, type PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env.js';
import {
  getDummyHash,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
} from '../../lib/crypto.js';
import { badRequest, conflict, notFound, unauthorized } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mail.js';
import type { AuditService } from '../../services/audit.js';
import { PrivacyService } from '../privacy/service.js';

/** Jeton d'accès : `sub` = compte, `sid` = famille de sessions (appareil). */
export type SignAccessToken = (userId: string, sessionId: string) => string;

/** Contexte de la requête, pour nommer la session dans la liste des appareils. */
export interface ClientInfo {
  deviceName?: string | undefined;
  userAgent?: string | undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const INVALID_LINK = () =>
  badRequest('INVALID_TOKEN', 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.');

/**
 * Authentification : comptes, sessions par appareil, vérification d'adresse, mot de passe.
 *
 * - jetons envoyés par e-mail : aléatoires (256 bits), à usage unique, à durée limitée,
 *   stockés hachés ; un nouveau jeton invalide les précédents du même usage ;
 * - réinitialisation et changement de mot de passe : toutes les sessions sont révoquées ;
 * - la demande de réinitialisation répond de la même façon que l'e-mail existe ou non.
 */
export class AuthService {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Env,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
    private readonly signAccessToken: SignAccessToken,
  ) {}

  async register(input: RegisterInput, client: ClientInfo = {}): Promise<AuthTokens> {
    const passwordHash = await hashPassword(input.password);
    let user;
    try {
      user = await this.db.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            email: input.email,
            passwordHash,
            firstName: input.firstName ?? null,
            ...(input.locale && { locale: input.locale }),
            ...(input.timezone && { timezone: input.timezone }),
            termsAcceptedAt: new Date(),
            termsVersion: TERMS_VERSION,
          },
        });
        // Preuve du consentement (RGPD, art. 7.1) : journal des consentements.
        await PrivacyService.recordInitial(tx, created.id, {
          productNews: input.productNews ?? false,
        });
        return created;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw conflict('EMAIL_TAKEN', 'Un compte existe déjà avec cette adresse.');
      }
      throw err;
    }
    await this.audit.record({
      actorId: user.id,
      action: 'create',
      entity: 'User',
      entityId: user.id,
    });
    await this.sendVerification(user.id, user.email);
    return this.issue(user.id, randomToken(16), { ...client, deviceName: input.deviceName });
  }

  async login(input: LoginInput, client: ClientInfo = {}): Promise<AuthTokens> {
    const user = await this.db.user.findUnique({ where: { email: input.email } });
    // Vérification systématique : même durée que l'e-mail existe ou non.
    const ok = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
    if (!user || !ok)
      throw unauthorized(
        'Adresse e-mail ou mot de passe incorrect. Vérifiez les deux, puis réessayez.',
      );
    await this.audit.record({ actorId: user.id, action: 'login', entity: 'Session' });
    return this.issue(user.id, randomToken(16), { ...client, deviceName: input.deviceName });
  }

  /** Rotation : chaque jeton de rafraîchissement ne sert qu'une fois. */
  async refresh(refreshToken: string): Promise<AuthTokens> {
    const session = await this.db.session.findUnique({
      where: { tokenHash: sha256(refreshToken) },
    });
    if (!session) throw unauthorized('Session invalide.');

    if (session.revokedAt) {
      // Jeton déjà utilisé : probable vol. On révoque toute la famille de sessions.
      await this.db.session.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.forgetPush(session.userId, session.familyId);
      await this.audit.record({
        actorId: session.userId,
        action: 'session-reuse',
        entity: 'Session',
      });
      throw unauthorized('Session invalide.');
    }
    if (session.expiresAt <= new Date()) throw unauthorized('Session expirée.');

    // Révocation conditionnelle : deux rafraîchissements concurrents ne peuvent pas réussir tous les deux.
    const { count } = await this.db.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date(), lastUsedAt: new Date() },
    });
    if (count === 0) throw unauthorized('Session invalide.');
    return this.issue(session.userId, session.familyId, {
      deviceName: session.deviceName ?? undefined,
      userAgent: session.userAgent ?? undefined,
    });
  }

  async logout(refreshToken: string): Promise<void> {
    const session = await this.db.session.findUnique({
      where: { tokenHash: sha256(refreshToken) },
    });
    if (!session) return;
    await this.revokeFamily(session.userId, session.familyId);
  }

  /** Déconnexion de tous les appareils. */
  async logoutAll(userId: string): Promise<void> {
    await this.db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.forgetPush(userId);
    await this.audit.record({ actorId: userId, action: 'logout', entity: 'Session' });
  }

  /** Appareils connectés : une entrée par famille de sessions encore valide. */
  async sessions(userId: string, currentSessionId: string | undefined) {
    const sessions = await this.db.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    return sessions.map((s) => ({
      id: s.familyId,
      deviceName: s.deviceName,
      userAgent: s.userAgent,
      lastActiveAt: s.createdAt,
      expiresAt: s.expiresAt,
      current: s.familyId === currentSessionId,
    }));
  }

  /** Déconnecte un appareil. */
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const { count } = await this.revokeFamily(userId, sessionId);
    if (count === 0) throw notFound();
  }

  // --- Vérification de l'adresse e-mail -------------------------------------------------

  async requestVerification(userId: string): Promise<{ alreadyVerified: boolean }> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) return { alreadyVerified: true };
    await this.sendVerification(user.id, user.email);
    return { alreadyVerified: false };
  }

  async verifyEmail(token: string): Promise<void> {
    const row = await this.consumeToken(token, 'VERIFY_EMAIL');
    const user = await this.db.user.findUniqueOrThrow({ where: { id: row.userId } });
    // Le jeton ne vaut que pour l'adresse à laquelle il a été envoyé.
    if (user.email !== row.email) throw INVALID_LINK();
    if (!user.emailVerifiedAt) {
      await this.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    }
    await this.audit.record({
      actorId: user.id,
      action: 'verify-email',
      entity: 'User',
      entityId: user.id,
    });
  }

  // --- Mot de passe ---------------------------------------------------------------------

  /** Toujours la même réponse : on ne révèle pas si un compte existe. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user) return;
    const token = await this.createToken(
      user.id,
      user.email,
      'RESET_PASSWORD',
      this.env.PASSWORD_RESET_TTL_MINUTES * MINUTE_MS,
    );
    await this.mailer.send({
      to: user.email,
      template: 'reset-password',
      subject: 'Réinitialiser votre mot de passe DiaBrain',
      text:
        'Pour choisir un nouveau mot de passe, ouvrez ce lien ' +
        `(valable ${this.env.PASSWORD_RESET_TTL_MINUTES} minutes) :\n` +
        `${this.env.APP_URL}/reinitialiser-mot-de-passe?token=${token}\n\n` +
        "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.",
    });
    await this.audit.record({
      actorId: user.id,
      action: 'password-reset-request',
      entity: 'User',
      entityId: user.id,
    });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const row = await this.consumeToken(token, 'RESET_PASSWORD');
    const user = await this.db.user.findUniqueOrThrow({ where: { id: row.userId } });
    if (user.email !== row.email) throw INVALID_LINK();
    await this.db.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        // Le lien reçu prouve la possession de l'adresse.
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
      },
    });
    await this.afterPasswordChange(user.id, user.email);
  }

  /** Changement depuis l'application : les autres appareils sont déconnectés. */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    client: ClientInfo = {},
    currentSessionId?: string,
  ): Promise<AuthTokens> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw unauthorized('Mot de passe incorrect.');
    }
    if (currentPassword === newPassword) {
      throw badRequest('SAME_PASSWORD', 'Choisissez un mot de passe différent.');
    }
    await this.db.user.update({
      where: { id: userId },
      data: { passwordHash: await hashPassword(newPassword), passwordChangedAt: new Date() },
    });
    const sessionId = randomToken(16);
    // Cet appareil reste connecté, sous une nouvelle session : ses notifications le suivent.
    if (currentSessionId) {
      await this.db.pushDevice.updateMany({
        where: { userId, sessionId: currentSessionId },
        data: { sessionId },
      });
    }
    await this.afterPasswordChange(userId, user.email, sessionId);
    return this.issue(userId, sessionId, client);
  }

  // --- Interne --------------------------------------------------------------------------

  private async afterPasswordChange(userId: string, email: string, keepSessionId?: string) {
    await this.db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.forgetPush(userId, undefined, keepSessionId);
    await this.db.authToken.updateMany({
      where: { userId, purpose: 'RESET_PASSWORD', usedAt: null },
      data: { usedAt: new Date() },
    });
    await this.audit.record({
      actorId: userId,
      action: 'password-change',
      entity: 'User',
      entityId: userId,
    });
    await this.mailer.send({
      to: email,
      template: 'password-changed',
      subject: 'Votre mot de passe DiaBrain a été modifié',
      text:
        'Le mot de passe de votre compte DiaBrain vient d’être modifié et vos appareils ont été ' +
        "déconnectés. Si vous n'êtes pas à l'origine de ce changement, réinitialisez-le " +
        `immédiatement : ${this.env.APP_URL}/mot-de-passe-oublie`,
    });
  }

  private async sendVerification(userId: string, email: string) {
    const token = await this.createToken(
      userId,
      email,
      'VERIFY_EMAIL',
      this.env.EMAIL_VERIFICATION_TTL_HOURS * HOUR_MS,
    );
    await this.mailer.send({
      to: email,
      template: 'verify-email',
      subject: 'Confirmez votre adresse e-mail DiaBrain',
      text:
        'Bienvenue sur DiaBrain. Confirmez votre adresse en ouvrant ce lien :\n' +
        `${this.env.APP_URL}/verifier-email?token=${token}`,
    });
  }

  private async createToken(
    userId: string,
    email: string,
    purpose: AuthTokenPurpose,
    ttlMs: number,
  ): Promise<string> {
    const token = randomToken(32);
    await this.db.$transaction([
      this.db.authToken.updateMany({
        where: { userId, purpose, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.db.authToken.create({
        data: {
          userId,
          email,
          purpose,
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + ttlMs),
        },
      }),
    ]);
    return token;
  }

  /** Consomme un jeton : usage unique garanti même en cas de requêtes concurrentes. */
  private async consumeToken(token: string, purpose: AuthTokenPurpose) {
    const row = await this.db.authToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt <= new Date()) {
      throw INVALID_LINK();
    }
    const { count } = await this.db.authToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 0) throw INVALID_LINK();
    return row;
  }

  private async revokeFamily(userId: string, familyId: string) {
    const result = await this.db.session.updateMany({
      where: { userId, familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.forgetPush(userId, familyId);
    if (result.count > 0)
      await this.audit.record({ actorId: userId, action: 'logout', entity: 'Session' });
    return result;
  }

  /** Une session révoquée ne doit plus rien recevoir : ses inscriptions push disparaissent. */
  private async forgetPush(userId: string, sessionId?: string, exceptSessionId?: string) {
    await this.db.pushDevice.deleteMany({
      where: {
        userId,
        ...(sessionId && { sessionId }),
        // Inscriptions anciennes sans session connue : supprimées elles aussi.
        ...(exceptSessionId && {
          OR: [{ sessionId: null }, { sessionId: { not: exceptSessionId } }],
        }),
      },
    });
  }

  /** Entretien : sessions et jetons d'e-mail arrivés à échéance, devenus inutilisables. */
  async purgeExpired(now = new Date()): Promise<number> {
    const [sessions, tokens] = await Promise.all([
      this.db.session.deleteMany({ where: { expiresAt: { lt: now } } }),
      this.db.authToken.deleteMany({ where: { expiresAt: { lt: now } } }),
    ]);
    return sessions.count + tokens.count;
  }

  private async issue(userId: string, familyId: string, client: ClientInfo): Promise<AuthTokens> {
    const refreshToken = randomToken(32);
    // Le compte sert encore : une suppression pour inactivité annoncée est annulée.
    await this.db.user.update({
      where: { id: userId },
      data: { lastActiveAt: new Date(), inactivityNoticeAt: null },
    });
    await this.db.session.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
        deviceName: client.deviceName ?? null,
        userAgent: client.userAgent?.slice(0, 300) ?? null,
      },
    });
    return {
      accessToken: this.signAccessToken(userId, familyId),
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
    };
  }
}
