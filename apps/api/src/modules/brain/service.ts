import {
  brainActions,
  emergencyCardGaps,
  expiryStatus,
  hasFeature,
  type BrainInput,
} from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { fromDb } from '../../lib/enums.js';
import { planRequired } from '../../lib/errors.js';
import { planOf, type AccessService, type ProfileScope } from '../../services/access.js';
import { presentBag } from '../bags/service.js';
import { reminderAgenda } from '../reminders/service.js';
import { presentSupply } from '../supplies/service.js';
import { computeTravelPlan } from '../trips/service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Documents signalés s'ils expirent dans ce délai. */
const DOCUMENT_WATCH_DAYS = 60;

/**
 * Mon Brain : l'écran d'accueil d'un profil. Agrège stocks, sacs, rappels, voyage, documents,
 * carte d'urgence et Timeline, puis en déduit les actions prioritaires (`brainActions`).
 * Une section vaut null quand l'utilisateur n'y a pas accès (offre ou partage DiaCircle).
 */
export class BrainService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
  ) {}

  async summary(userId: string, profileId: string, now = new Date()) {
    return this.build(await this.access.scope(userId, profileId), now);
  }

  /**
   * Mode parent : synthèse de chaque enfant suivi, qu'il soit géré par ce compte ou partagé
   * avec lui en tant que tuteur (rôle guardian dans DiaCircle, ex. co-parent).
   */
  async parentOverview(userId: string, now = new Date()) {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true },
    });
    const [own, shared] = await Promise.all([
      this.db.profile.findMany({
        where: { ownerId: userId, isManagedChild: true },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.db.circleMember.findMany({
        where: {
          userId,
          role: 'GUARDIAN',
          acceptedAt: { not: null },
          revokedAt: null,
          profile: { isManagedChild: true },
        },
        select: { profileId: true },
      }),
    ]);
    if (own.length > 0 && !hasFeature(planOf(user), 'parent-mode')) {
      throw planRequired('Le Mode parent fait partie de DiaBrain+.');
    }
    const ids = [...own.map((p) => p.id), ...shared.map((s) => s.profileId)];
    const children = [];
    for (const id of ids) {
      try {
        const s = await this.summary(userId, id, now);
        const schoolBag = s.bags?.find((b) => b.activity === 'school');
        const schoolPlan = s.documents?.find((d) => d.kind === 'school-plan');
        children.push({
          profile: s.profile,
          access: s.access,
          actions: s.actions,
          urgentCount: s.actions.filter((a) => a.priority === 'urgent').length,
          school: {
            bag: schoolBag
              ? { id: schoolBag.id, name: schoolBag.name, ready: schoolBag.ready }
              : null,
            plan:
              s.documents === null
                ? null
                : schoolPlan
                  ? { id: schoolPlan.id, expiry: schoolPlan.expiry }
                  : 'missing',
          },
          emergencyCard: s.emergencyCard,
        });
      } catch {
        // Partage devenu inaccessible (offre du titulaire) : l'enfant est simplement omis.
      }
    }
    return { children };
  }

  private async build(scope: ProfileScope, now: Date) {
    const can = (f: ProfileScope['readable'][number]) => scope.readable.includes(f);
    const profileId = scope.profileId;
    const soon = new Date(now.getTime() + DOCUMENT_WATCH_DAYS * DAY_MS);

    const [supplies, bags, reminders, trip, documents, card, devices, timeline] = await Promise.all(
      [
        can('stocks')
          ? this.db.supplyItem.findMany({ where: { profileId }, orderBy: { name: 'asc' } })
          : null,
        can('smart-bags')
          ? this.db.bag.findMany({
              where: { profileId },
              include: {
                items: {
                  orderBy: { label: 'asc' },
                  include: { supplyItem: { select: { id: true, quantity: true } } },
                },
              },
              orderBy: { name: 'asc' },
            })
          : null,
        can('reminders') ? this.db.reminder.findMany({ where: { profileId, active: true } }) : null,
        can('dia-travel')
          ? this.db.trip.findFirst({
              where: { profileId, endDate: { gte: now } },
              orderBy: { startDate: 'asc' },
            })
          : undefined,
        can('dia-vault')
          ? this.db.vaultDocument.findMany({
              where: {
                profileId,
                uploadedAt: { not: null },
                processingStatus: { not: 'REJECTED' },
                OR: [{ expiresAt: { lte: soon } }, { kind: 'SCHOOL_PLAN' }],
              },
              orderBy: { expiresAt: 'asc' },
            })
          : null,
        can('emergency-card')
          ? this.db.emergencyCard.findUnique({ where: { profileId }, include: { contacts: true } })
          : undefined,
        can('equipment-catalog')
          ? this.db.profileDevice.findMany({
              where: { profileId, OR: [{ endedAt: null }, { endedAt: { gt: now } }] },
              select: { brand: true, model: true },
            })
          : [],
        can('timeline')
          ? this.db.timelineEvent.findMany({
              where: { profileId, ...(!scope.isOwner && { feature: { in: scope.readable } }) },
              orderBy: { occurredAt: 'desc' },
              take: 5,
            })
          : null,
      ],
    );

    const stockView = supplies?.map((s) => presentSupply(s, now)) ?? null;
    const bagView =
      bags?.map((b) => {
        const p = presentBag(b);
        return {
          id: p.id,
          name: p.name,
          activity: p.activity as string,
          ready: p.readiness.ready,
          completion: p.readiness.completion,
          canRefill: p.readiness.canRefill,
          lastCheckAt: p.lastCheckAt,
        };
      }) ?? null;
    const docView =
      documents?.map((d) => ({
        id: d.id,
        title: d.title,
        kind: fromDb(d.kind),
        expiresAt: d.expiresAt,
        expiry: expiryStatus(d.expiresAt, now, DOCUMENT_WATCH_DAYS),
      })) ?? null;
    const cardView =
      card === undefined
        ? null
        : {
            exists: Boolean(card),
            gaps: emergencyCardGaps(card),
            updatedAt: card?.updatedAt ?? null,
            // Matériel en cours d'utilisation absent de la carte : à y reporter (un tiers
            // doit savoir qu'une pompe ou un capteur est porté).
            suggestedEquipment: devices
              .map((d) =>
                d.model.toLowerCase().startsWith(d.brand.toLowerCase())
                  ? d.model
                  : `${d.brand} ${d.model}`,
              )
              .filter(
                (name) =>
                  !card?.equipment.some((e) => e.toLowerCase().includes(name.toLowerCase())),
              ),
          };
    const plan = trip ? await computeTravelPlan(this.db, scope, trip) : null;
    const tripView =
      trip === undefined
        ? null
        : trip
          ? {
              id: trip.id,
              destination: trip.destination,
              startDate: trip.startDate,
              endDate: trip.endDate,
              daysUntil: Math.max(
                0,
                Math.ceil((trip.startDate.getTime() - now.getTime()) / DAY_MS),
              ),
              prepared: Boolean(trip.bagId),
              ready: plan?.ready ?? false,
            }
          : { next: null };
    // Les rappels automatiques reprennent des alertes déjà listées (stocks, documents) : on ne
    // garde que les rappels manuels pour les actions, mais l'agenda les montre tous.
    const agenda = reminders ? reminderAgenda(reminders, now, 7, 10) : null;
    const overdue =
      reminders
        ?.filter((r) => !r.sourceType && !r.rrule && r.firstAt <= now)
        .map((r) => ({ id: r.id, title: r.title, at: r.firstAt })) ?? [];

    const input: BrainInput = {
      now,
      isManagedChild: scope.isManagedChild,
      ...(stockView && { supplies: stockView }),
      ...(bagView && { bags: bagView }),
      ...(docView && { documents: docView }),
      ...(cardView && { emergencyCard: { gaps: cardView.gaps } }),
      nextTrip: trip
        ? { id: trip.id, destination: trip.destination, startDate: trip.startDate, plan }
        : null,
      dueReminders: overdue,
    };

    return {
      generatedAt: now,
      profile: { id: profileId, firstName: scope.firstName, isManagedChild: scope.isManagedChild },
      access: {
        role: scope.role,
        plan: scope.plan,
        features: scope.readable,
        canWrite: scope.canWrite,
      },
      actions: brainActions(input),
      stocks: stockView && {
        total: stockView.length,
        alerts: stockView
          .filter((s) => s.level !== 'ok' || s.expiry === 'expired' || s.expiry === 'expiring-soon')
          .map((s) => ({
            id: s.id,
            name: s.name,
            quantity: s.quantity,
            level: s.level,
            expiry: s.expiry,
          })),
      },
      bags: bagView,
      reminders: agenda,
      trip: tripView,
      documents: docView,
      emergencyCard: cardView,
      timeline,
    };
  }
}
