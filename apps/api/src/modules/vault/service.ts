import { type VaultDocumentInput, type VaultUploadInput } from '@diabrain/core';
import type { DocumentKind, PrismaClient, VaultDocument } from '@prisma/client';
import { randomToken } from '../../lib/crypto.js';
import { fromDb, mapEnums, toDb } from '../../lib/enums.js';
import { conflict, notFound } from '../../lib/errors.js';
import type { ObjectStorage } from '../../lib/storage/types.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { EventBus } from '../../services/events.js';
import type { QuotaService } from '../../services/quota.js';

/**
 * La clé de stockage et la mécanique de traitement restent internes. `processing` dit au
 * client si le fichier est vérifié (`ready`), en cours (`pending`) ou refusé, avec le motif.
 */
export function presentDocument(document: VaultDocument) {
  const {
    storageKey: _key,
    processingStatus,
    processingError,
    processingAttempts: _attempts,
    processingNextAt: _next,
    processedAt,
    duplicateOfId,
    ...doc
  } = document;
  const status = fromDb<'pending' | 'ready' | 'rejected'>(processingStatus);
  return {
    ...mapEnums(doc, ['kind', 'scanStatus']),
    processing: {
      status,
      reason: status === 'rejected' ? processingError : null,
      processedAt,
      duplicateOfId,
    },
  };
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
    private readonly quotas: QuotaService,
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
    // Clé opaque : aucun nom de fichier ni donnée personnelle dans le stockage.
    const storageKey = `profiles/${profileId}/${randomToken(24)}`;
    // Quota par compte titulaire, tous profils confondus (envois en attente inclus).
    const doc = await this.quotas.reserve(
      plan,
      'vaultStorageMb',
      { ownerId },
      (tx) =>
        tx.vaultDocument.create({
          data: { ...input, kind: toDb<DocumentKind>(input.kind), profileId, storageKey },
        }),
      input.sizeBytes,
    );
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
      throw conflict('UPLOAD_MISMATCH', 'Le fichier est arrivé incomplet. Envoyez-le à nouveau.');
    }
    // Finalisation et événement dans la même transaction : pas de document envoyé sans
    // rappel ni Timeline, même en cas d'arrêt du processus entre les deux.
    const { saved, recorded } = await this.db.$transaction(async (tx) => {
      const saved = await tx.vaultDocument.update({
        where: { id },
        // Le worker vérifie le fichier (type réel, antivirus, empreinte) dès que possible.
        data: { uploadedAt: new Date(), processingStatus: 'PENDING', processingNextAt: new Date() },
      });
      const recorded = await this.events.record(tx, {
        type: 'document.uploaded',
        profileId,
        actorId: userId,
        document: saved,
      });
      return { saved, recorded };
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'VaultDocument',
      entityId: id,
    });
    await this.events.dispatch(recorded);
    return presentDocument(saved);
  }

  async download(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'dia-vault', 'read');
    const doc = await this.find(profileId, id);
    if (!doc.uploadedAt) throw notFound();
    if (doc.processingStatus === 'REJECTED') {
      throw conflict('DOCUMENT_REJECTED', 'Ce fichier a été refusé et supprimé.');
    }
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
    // Fichier d'abord : si le stockage est en panne, le document reste listé et la suppression
    // se refait, au lieu de laisser un fichier de santé que plus rien ne référence.
    await this.storage.delete([doc.storageKey]);
    await this.db.vaultDocument.delete({ where: { id } });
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
