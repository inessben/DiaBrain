import { PLAN_LIMITS, featuresForPlan, type Plan } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { verifyPassword } from '../../lib/crypto.js';
import { fromDb } from '../../lib/enums.js';
import { notFound, unauthorized } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import type { AuditService } from '../../services/audit.js';

const finite = (n: number) => (Number.isFinite(n) ? n : null);

export class AccountService {
  constructor(
    private readonly db: PrismaClient,
    private readonly storage: ObjectStorage,
    private readonly audit: AuditService,
  ) {}

  async me(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        plan: true,
        createdAt: true,
        profiles: {
          select: { id: true, firstName: true, isManagedChild: true },
          orderBy: { createdAt: 'asc' },
        },
        circleShares: {
          where: { acceptedAt: { not: null }, revokedAt: null },
          select: {
            role: true,
            sharedFeatures: true,
            profile: { select: { id: true, firstName: true } },
          },
        },
      },
    });
    if (!user) throw notFound();
    const plan = fromDb<Plan>(user.plan);
    return {
      id: user.id,
      email: user.email,
      plan,
      createdAt: user.createdAt,
      features: featuresForPlan(plan),
      limits: Object.fromEntries(Object.entries(PLAN_LIMITS[plan]).map(([k, v]) => [k, finite(v)])),
      profiles: user.profiles,
      sharedWithMe: user.circleShares.map((s) => ({
        ...s.profile,
        role: fromDb(s.role),
        sharedFeatures: s.sharedFeatures,
      })),
    };
  }

  /** RGPD — droit à la portabilité : toutes les données du compte, en JSON. */
  async export(userId: string) {
    const user = await this.db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        plan: true,
        createdAt: true,
        profiles: {
          include: {
            emergencyCard: { include: { contacts: true } },
            supplies: true,
            bags: { include: { items: true } },
            reminders: true,
            trips: true,
            documents: { omit: { storageKey: true } },
            timeline: true,
            circle: true,
            stockMovements: true,
            emergencyShares: { omit: { tokenHash: true } },
          },
        },
      },
    });
    if (!user) throw notFound();
    return { exportedAt: new Date(), user };
  }

  /** RGPD — droit à l'effacement : compte, profils, données et fichiers. Confirmation par mot de passe. */
  async delete(userId: string, password: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw unauthorized('Mot de passe incorrect.');
    }
    const documents = await this.db.vaultDocument.findMany({
      where: { profile: { ownerId: userId } },
      select: { storageKey: true },
    });
    await this.db.user.delete({ where: { id: userId } });
    await this.storage.delete(documents.map((d) => d.storageKey));
    await this.audit.record({ actorId: null, action: 'delete', entity: 'User', entityId: userId });
  }
}
