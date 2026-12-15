import { PLAN_LIMITS, type VaultDocumentInput, type VaultUploadInput } from '@diabrain/core';
import type { DocumentKind, PrismaClient, VaultDocument } from '@prisma/client';
import { randomToken } from '../../lib/crypto.js';
import { mapEnums, toDb } from '../../lib/enums.js';
import { conflict, notFound, planRequired } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';

const MB = 1024 * 1024;

/** La clé de stockage reste interne : elle ne sort jamais de l'API. */
export function presentDocument({ storageKey: _key, ...doc }: VaultDocument) {
  return mapEnums(doc, ['kind', 'scanStatus']);
}

/**
 * DiaVault. Flux d'envoi en deux temps :
 *  1. POST /documents → métadonnées + URL signée (type et taille imposés) ;
 *  2. le client envoie le fichier directement au stockage, puis POST /documents/:id/complete.
 */
export class VaultService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
    private readonly storage: ObjectStorage,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'dia-vault', 'read');
    const docs = await this.db.vaultDocument.findMany({
      where: { profileId, uploadedAt: { not: null } },
      orderBy: { createdAt: 'desc' },
    });
    return docs.map(presentDocument);
  }

  async createUpload(userId: string, profileId: string, input: VaultUploadInput) {
    const { plan, ownerId } = await this.access.profile(userId, profileId, 'dia-vault', 'write');
    // Quota par compte titulaire, tous profils confondus (envois en attente inclus).
    const used = await this.db.vaultDocument.aggregate({
      where: { profile: { ownerId } },
      _sum: { sizeBytes: true },
    });
    const quota = PLAN_LIMITS[plan].vaultStorageMb * MB;
    if ((used._sum.sizeBytes ?? 0) + input.sizeBytes > quota) {
      throw planRequired('Espace DiaVault insuffisant pour votre offre.');
    }
    // Clé opaque : aucun nom de fichier ni donnée personnelle dans le stockage.
    const storageKey = `profiles/${profileId}/${randomToken(24)}`;
    const doc = await this.db.vaultDocument.create({
      data: { ...input, kind: toDb<DocumentKind>(input.kind), profileId, storageKey },
    });
    const upload = await this.storage.presignUpload(storageKey, {
      contentType: input.mimeType,
      contentLength: input.sizeBytes,
    });
    return { document: presentDocument(doc), upload };
  }

  async complete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-vault', 'write');
    const doc = await this.find(profileId, id);
    if (doc.uploadedAt) return presentDocument(doc);
    const size = await this.storage.size(doc.storageKey);
    if (size === null) throw conflict('UPLOAD_MISSING', "Le fichier n'a pas été reçu.");
    if (size !== doc.sizeBytes) {
      await this.storage.delete([doc.storageKey]);
      throw conflict('UPLOAD_MISMATCH', 'Le fichier reçu ne correspond pas à la déclaration.');
    }
    const saved = await this.db.vaultDocument.update({
      where: { id },
      data: { uploadedAt: new Date() },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'VaultDocument',
      entityId: id,
    });
    await this.events.publish({
      type: 'document.uploaded',
      profileId,
      actorId: userId,
      document: saved,
    });
    return presentDocument(saved);
  }

  async download(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-vault', 'read');
    const doc = await this.find(profileId, id);
    if (!doc.uploadedAt) throw notFound();
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'read-shared',
      entity: 'VaultDocument',
      entityId: id,
    });
    return this.storage.presignDownload(doc.storageKey);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<VaultDocumentInput>) {
    await this.access.profile(userId, profileId, 'dia-vault', 'write');
    await this.find(profileId, id);
    const { kind, ...rest } = input;
    const doc = await this.db.vaultDocument.update({
      where: { id },
      data: { ...rest, ...(kind && { kind: toDb<DocumentKind>(kind) }) },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'VaultDocument',
      entityId: id,
    });
    await this.events.publish({
      type: 'document.updated',
      profileId,
      actorId: userId,
      document: doc,
    });
    return presentDocument(doc);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-vault', 'write');
    const doc = await this.find(profileId, id);
    await this.db.vaultDocument.delete({ where: { id } });
    await this.storage.delete([doc.storageKey]);
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'VaultDocument',
      entityId: id,
    });
    if (doc.uploadedAt) {
      await this.events.publish({
        type: 'document.deleted',
        profileId,
        actorId: userId,
        documentId: id,
        title: doc.title,
      });
    }
  }

  private async find(profileId: string, id: string) {
    const doc = await this.db.vaultDocument.findFirst({ where: { id, profileId } });
    if (!doc) throw notFound();
    return doc;
  }
}
