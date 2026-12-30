import {
  analyzeDocumentText,
  type DocumentKind,
  type ScanApplyInput,
  type ScanResult,
  type SupplyCategory,
} from '@diabrain/core';
import type {
  DocumentKind as DbDocumentKind,
  Prisma,
  PrismaClient,
  SupplyCategory as DbCategory,
  SupplyItem,
} from '@prisma/client';
import { fromDb, mapEnums, toDb } from '../../lib/enums.js';
import { lockRow, type Db } from '../../lib/db.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';
import type { DomainEvent, EventBus } from '../../services/events.js';
import type { QuotaService } from '../../services/quota.js';
import { moveStock } from '../../services/stock-ledger.js';
import { VISIBLE } from '../catalog/service.js';
import { presentDocument } from '../vault/service.js';

type StoredScan = ScanResult & { appliedAt?: string };

/**
 * Brain Scan : analyse d'un document DiaVault et report, après relecture, vers les autres
 * modules. Le texte (OCR sur l'appareil) n'est jamais conservé ; seule la proposition l'est.
 *
 * Parcours : DiaVault (document) → Brain Scan (proposition) → validation → Stocks
 * (création / réapprovisionnement) + DiaVault (type, dates) → Rappels (péremption,
 * renouvellement) + Timeline, via les événements.
 */
export class ScanService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly events: EventBus,
    private readonly quotas: QuotaService,
  ) {}

  async scan(userId: string, profileId: string, documentId: string, text: string) {
    const { plan, ownerId } = await this.access.profile(userId, profileId, 'brain-scan', 'write');
    await this.access.profile(userId, profileId, 'dia-vault', 'write');
    const doc = await this.find(profileId, documentId);
    // Analyses mensuelles du compte titulaire (quel que soit l'auteur : titulaire ou proche).
    await this.quotas.consume(plan, ownerId, 'maxScansPerMonth');
    const [catalog, supplies] = await Promise.all([
      this.db.catalogItem.findMany({
        where: VISIBLE,
        select: { id: true, brand: true, model: true, category: true },
      }),
      this.db.supplyItem.findMany({
        where: { profileId },
        select: { id: true, name: true, category: true, catalogItemId: true },
      }),
    ]);
    const result = analyzeDocumentText(text, {
      catalog: catalog.map((c) => ({ ...c, category: fromDb<SupplyCategory>(c.category) })),
      supplies: supplies.map((s) => ({ ...s, category: fromDb<SupplyCategory>(s.category) })),
    });
    const saved = await this.db.vaultDocument.update({
      where: { id: doc.id },
      data: { scanStatus: 'DONE', scanResult: result as unknown as Prisma.InputJsonValue },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'VaultDocument',
      entityId: doc.id,
    });
    await this.events.publish({
      type: 'scan.completed',
      profileId,
      actorId: userId,
      documentId: doc.id,
      title: doc.title,
      suggestions: result.supplies.length,
    });
    return { document: presentDocument(saved), result };
  }

  async get(userId: string, profileId: string, documentId: string) {
    await this.access.profile(userId, profileId, 'brain-scan', 'read');
    await this.access.profile(userId, profileId, 'dia-vault', 'read');
    const doc = await this.find(profileId, documentId);
    return { status: fromDb(doc.scanStatus), result: doc.scanResult as StoredScan | null };
  }

  /** Applique les propositions retenues par l'utilisateur, une seule fois par analyse. */
  async apply(userId: string, profileId: string, documentId: string, input: ScanApplyInput) {
    await this.access.profile(userId, profileId, 'brain-scan', 'write');
    if (input.updateDocument) await this.access.profile(userId, profileId, 'dia-vault', 'write');
    if (input.supplies.length) await this.access.profile(userId, profileId, 'stocks', 'write');
    const counts = { created: 0, restocked: 0 };
    // Écritures et événements dans une seule transaction (outbox) : stocks, document et
    // rappels ne peuvent pas diverger, même si le processus s'arrête au milieu.
    const { document, supplies, recorded } = await this.db.$transaction(async (tx) => {
      // Lu après la réservation : un second envoi simultané trouve l'analyse déjà appliquée.
      await lockRow(tx, 'VaultDocument', documentId);
      const doc = await this.find(profileId, documentId, tx);
      const result = doc.scanResult as StoredScan | null;
      if (doc.scanStatus !== 'DONE' || !result) {
        throw conflict('SCAN_MISSING', "Ce document n'a pas encore été analysé.");
      }
      if (result.appliedAt)
        throw conflict('SCAN_ALREADY_APPLIED', 'Cette analyse a déjà été appliquée.');
      for (const s of input.supplies) {
        if (!result.supplies[s.index]) throw badRequest('SCAN_INDEX', 'Proposition inconnue.');
      }
      const touched: { event: 'created' | 'moved'; supply: SupplyItem; delta: number }[] = [];
      for (const choice of input.supplies) {
        const suggestion = result.supplies[choice.index]!;
        const targetId = choice.supplyItemId;
        if (targetId) {
          const supply = await moveStock(tx, {
            profileId,
            supplyItemId: targetId,
            delta: choice.quantity,
            reason: 'scan',
            note: doc.title,
            actorId: userId,
          });
          touched.push({ event: 'moved', supply, delta: choice.quantity });
          counts.restocked++;
        } else {
          const created = await tx.supplyItem.create({
            data: {
              profileId,
              name: (choice.name ?? suggestion.label).slice(0, 200),
              category: toDb<DbCategory>(suggestion.category),
              catalogItemId: suggestion.catalogItemId ?? null,
              quantity: 0,
            },
          });
          const supply = await moveStock(tx, {
            profileId,
            supplyItemId: created.id,
            delta: choice.quantity,
            reason: 'scan',
            note: doc.title,
            actorId: userId,
          });
          touched.push({ event: 'created', supply, delta: choice.quantity });
          counts.created++;
        }
      }
      const stored: StoredScan = { ...result, appliedAt: new Date().toISOString() };
      const document = await tx.vaultDocument.update({
        where: { id: doc.id },
        data: {
          scanResult: stored as unknown as Prisma.InputJsonValue,
          ...(input.updateDocument && {
            ...(result.detectedKind && {
              kind: toDb<DbDocumentKind>(result.detectedKind as DocumentKind),
            }),
            ...(result.issuedAt && { issuedAt: new Date(result.issuedAt) }),
            ...(result.expiresAt && { expiresAt: new Date(result.expiresAt) }),
          }),
        },
      });
      const events: DomainEvent[] = [];
      for (const t of touched) {
        events.push(
          t.event === 'created'
            ? { type: 'supply.created', profileId, actorId: userId, supply: t.supply }
            : {
                type: 'stock.moved',
                profileId,
                actorId: userId,
                supply: t.supply,
                delta: t.delta,
                reason: 'scan',
              },
        );
      }
      if (input.updateDocument) {
        events.push({ type: 'document.updated', profileId, actorId: userId, document });
      }
      events.push({
        type: 'scan.applied',
        profileId,
        actorId: userId,
        documentId: doc.id,
        title: document.title,
        ...counts,
      });
      const recorded = await this.events.record(tx, ...events);
      return { document, supplies: touched, recorded };
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'VaultDocument',
      entityId: documentId,
    });
    await this.events.dispatch(recorded);
    return {
      document: presentDocument(document),
      supplies: supplies.map((s) => mapEnums(s.supply, ['category'])),
      ...counts,
    };
  }

  private async find(profileId: string, id: string, db: Db = this.db) {
    // Un fichier refusé (type, contenu actif, antivirus) n'alimente aucun autre module.
    const doc = await db.vaultDocument.findFirst({
      where: { id, profileId, uploadedAt: { not: null }, processingStatus: { not: 'REJECTED' } },
    });
    if (!doc) throw notFound();
    return doc;
  }
}
