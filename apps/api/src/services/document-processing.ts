import { createHash } from 'node:crypto';
import {
  VAULT_MAX_FILE_BYTES,
  detectFileType,
  pdfHasActiveContent,
  retryDelayMs,
  type FileRejectionReason,
} from '@diabrain/core';
import type { PrismaClient, VaultDocument } from '@prisma/client';
import type { FileScanner } from '../lib/antivirus.js';
import { silentLogger, type Logger } from '../lib/logger.js';
import type { ObjectStorage } from '../lib/storage/types.js';
import type { AuditService } from './audit.js';
import type { EventBus } from './events.js';

export type ProcessingOutcome = 'ready' | 'rejected' | 'retry' | 'skipped';

/**
 * Traitement des documents DiaVault après envoi (worker).
 *
 * Le client envoie le fichier directement au stockage (URL signée) : l'API ne l'a jamais
 * vu. Avant de le tenir pour fiable, le worker le relit et vérifie :
 *  1. présence et taille exacte (déjà contrôlées à la finalisation, revérifiées ici) ;
 *  2. type réel par signature, identique au type déclaré (pas d'exécutable déguisé) ;
 *  3. PDF sans contenu actif (JavaScript, lancement, pièces jointes) ;
 *  4. antivirus (ClamAV en production) ;
 *  5. empreinte SHA-256 (intégrité, détection des doublons dans le profil).
 *
 * Un fichier refusé est supprimé du stockage ; ses métadonnées restent avec le motif, pour
 * que l'utilisateur sache quoi renvoyer. Une erreur technique (stockage ou antivirus
 * indisponible) ne refuse jamais un fichier : il reste en attente et sera relancé.
 */
export class DocumentProcessor {
  constructor(
    private readonly db: PrismaClient,
    private readonly storage: ObjectStorage,
    private readonly scanner: FileScanner,
    private readonly events: EventBus,
    private readonly audit: AuditService,
    private readonly log: Logger = silentLogger,
    private readonly options: { maxAttempts?: number; leaseMs?: number } = {},
  ) {}

  /** Réserve et traite les documents en attente (plusieurs workers possibles). */
  async processDue(limit = 10): Promise<Record<ProcessingOutcome, number>> {
    const leaseMs = this.options.leaseMs ?? 5 * 60_000;
    // Horloge de l'application, comme les échéances qu'elle écrit (celle de la base peut dériver).
    const now = new Date();
    const claimed = await this.db.$queryRaw<{ id: string }[]>`
      UPDATE "VaultDocument" SET "processingNextAt" = ${new Date(now.getTime() + leaseMs)}
      WHERE id IN (
        SELECT id FROM "VaultDocument"
        WHERE "uploadedAt" IS NOT NULL AND "processingStatus" = 'PENDING'
          AND "processingNextAt" <= ${now}
        ORDER BY "uploadedAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    const counts: Record<ProcessingOutcome, number> = {
      ready: 0,
      rejected: 0,
      retry: 0,
      skipped: 0,
    };
    for (const { id } of claimed) counts[await this.process(id)]++;
    return counts;
  }

  async process(id: string): Promise<ProcessingOutcome> {
    const doc = await this.db.vaultDocument.findUnique({ where: { id } });
    if (!doc || !doc.uploadedAt || doc.processingStatus !== 'PENDING') return 'skipped';
    try {
      const content = await this.storage.read(doc.storageKey, VAULT_MAX_FILE_BYTES);
      if (!content) return this.reject(doc, 'missing');
      if (content.length !== doc.sizeBytes) return this.reject(doc, 'size-mismatch');
      const type = detectFileType(content);
      if (!type) return this.reject(doc, 'unknown-type');
      if (type !== doc.mimeType) return this.reject(doc, 'type-mismatch');
      if (type === 'application/pdf' && pdfHasActiveContent(content)) {
        return this.reject(doc, 'active-content');
      }
      const verdict = await this.scanner.scan(content);
      if (!verdict.clean) {
        // La signature est journalisée pour l'exploitation, jamais le contenu.
        this.log.warn(
          { documentId: doc.id, signature: verdict.signature },
          'fichier infecté refusé',
        );
        return this.reject(doc, 'malware');
      }
      return this.accept(doc, createHash('sha256').update(content).digest('hex'));
    } catch (err) {
      return this.postpone(doc, err);
    }
  }

  /** Envois jamais finalisés (fichier non envoyé ou finalisation oubliée) : supprimés. */
  async cleanupAbandoned(olderThan: Date, limit = 200): Promise<number> {
    const stale = await this.db.vaultDocument.findMany({
      where: { uploadedAt: null, createdAt: { lt: olderThan } },
      select: { id: true, storageKey: true },
      take: limit,
    });
    if (stale.length === 0) return 0;
    // Stockage d'abord : une ligne sans fichier se rattrape, un fichier sans ligne non.
    await this.storage.delete(stale.map((d) => d.storageKey));
    const { count } = await this.db.vaultDocument.deleteMany({
      where: { id: { in: stale.map((d) => d.id) }, uploadedAt: null },
    });
    return count;
  }

  private async accept(doc: VaultDocument, sha256: string): Promise<ProcessingOutcome> {
    const duplicate = await this.db.vaultDocument.findFirst({
      where: { profileId: doc.profileId, sha256, id: { not: doc.id }, processingStatus: 'READY' },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    const updated = await this.db.vaultDocument.updateMany({
      where: { id: doc.id, processingStatus: 'PENDING' },
      data: {
        processingStatus: 'READY',
        sha256,
        duplicateOfId: duplicate?.id ?? null,
        processedAt: new Date(),
        processingError: null,
        processingNextAt: null,
      },
    });
    if (updated.count === 0) return 'skipped';
    await this.events.publish({
      type: 'document.verified',
      profileId: doc.profileId,
      actorId: null,
      documentId: doc.id,
      title: doc.title,
      duplicateOfId: duplicate?.id ?? null,
    });
    return 'ready';
  }

  private async reject(doc: VaultDocument, reason: FileRejectionReason) {
    await this.storage.delete([doc.storageKey]);
    const updated = await this.db.vaultDocument.updateMany({
      where: { id: doc.id, processingStatus: 'PENDING' },
      data: {
        processingStatus: 'REJECTED',
        processingError: reason,
        processedAt: new Date(),
        processingNextAt: null,
      },
    });
    if (updated.count === 0) return 'skipped' as const;
    await this.audit.record({
      actorId: null,
      profileId: doc.profileId,
      action: 'update',
      entity: 'VaultDocument',
      entityId: doc.id,
    });
    await this.events.publish({
      type: 'document.rejected',
      profileId: doc.profileId,
      actorId: null,
      documentId: doc.id,
      title: doc.title,
      reason,
    });
    return 'rejected' as const;
  }

  private async postpone(doc: VaultDocument, err: unknown): Promise<ProcessingOutcome> {
    const attempts = doc.processingAttempts + 1;
    const exhausted = attempts >= (this.options.maxAttempts ?? 8);
    this.log.error(
      { err, documentId: doc.id, attempts, exhausted },
      'traitement du document reporté',
    );
    await this.db.vaultDocument.update({
      where: { id: doc.id },
      data: {
        processingAttempts: attempts,
        processingError: exhausted ? 'processing-failed' : 'processing-delayed',
        // Épuisé : plus de relance automatique, le document reste en attente (supervision).
        processingNextAt: exhausted ? null : new Date(Date.now() + retryDelayMs(attempts)),
      },
    });
    return 'retry';
  }
}
