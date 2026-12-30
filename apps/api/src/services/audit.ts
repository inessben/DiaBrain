import type { PrismaClient } from '@prisma/client';

export type AuditAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'read-shared'
  | 'read-public'
  | 'write-shared'
  | 'login'
  | 'logout'
  | 'session-reuse'
  | 'verify-email'
  | 'password-reset-request'
  | 'password-change'
  | 'transfer'
  | 'subscription'
  | 'consent-grant'
  | 'consent-withdraw'
  | 'export';

export interface AuditEntry {
  actorId: string | null;
  profileId?: string | null;
  action: AuditAction;
  /** Type d'objet concerné (nom de modèle), jamais son contenu. */
  entity: string;
  entityId?: string | null;
}

/** Traçabilité HDS : qui a fait quoi, sur quel objet, quand. Aucune donnée de santé. */
export class AuditService {
  constructor(private readonly db: PrismaClient) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.db.auditLog.create({
      data: {
        actorId: entry.actorId,
        profileId: entry.profileId ?? null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
      },
    });
  }

  /** Entretien : traces plus anciennes que la durée de conservation. */
  async purge(olderThan: Date): Promise<number> {
    const { count } = await this.db.auditLog.deleteMany({
      where: { createdAt: { lt: olderThan } },
    });
    return count;
  }
}
