import type { AuthTokens, LoginInput, RegisterInput } from '@diabrain/core';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { Env } from '../../config/env.js';
import {
  getDummyHash,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
} from '../../lib/crypto.js';
import { conflict, unauthorized } from '../../lib/errors.js';
import type { AuditService } from '../../services/audit.js';

export type SignAccessToken = (userId: string) => string;

const DAY_MS = 24 * 60 * 60 * 1000;

export class AuthService {
  constructor(
    private readonly db: PrismaClient,
    private readonly env: Env,
    private readonly audit: AuditService,
    private readonly signAccessToken: SignAccessToken,
  ) {}

  async register(input: RegisterInput): Promise<AuthTokens> {
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await this.db.user.create({ data: { email: input.email, passwordHash } });
      return this.issue(user.id, randomToken(16));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw conflict('EMAIL_TAKEN', 'Un compte existe déjà avec cette adresse.');
      }
      throw err;
    }
  }

  async login(input: LoginInput): Promise<AuthTokens> {
    const user = await this.db.user.findUnique({ where: { email: input.email } });
    // Vérification systématique : même durée que l'e-mail existe ou non.
    const ok = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
    if (!user || !ok) throw unauthorized('Identifiants invalides.');
    await this.audit.record({ actorId: user.id, action: 'login', entity: 'Session' });
    return this.issue(user.id, randomToken(16));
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
    return this.issue(session.userId, session.familyId);
  }

  async logout(refreshToken: string): Promise<void> {
    const session = await this.db.session.findUnique({
      where: { tokenHash: sha256(refreshToken) },
    });
    if (!session) return;
    await this.db.session.updateMany({
      where: { familyId: session.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({ actorId: session.userId, action: 'logout', entity: 'Session' });
  }

  /** Déconnexion de tous les appareils. */
  async logoutAll(userId: string): Promise<void> {
    await this.db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({ actorId: userId, action: 'logout', entity: 'Session' });
  }

  private async issue(userId: string, familyId: string): Promise<AuthTokens> {
    const refreshToken = randomToken(32);
    await this.db.session.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * DAY_MS),
      },
    });
    return {
      accessToken: this.signAccessToken(userId),
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
    };
  }
}
