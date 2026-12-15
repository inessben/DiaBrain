import { PLAN_LIMITS, nextOccurrence, nextOccurrences, type ReminderInput } from '@diabrain/core';
import type { PrismaClient, Reminder, ReminderKind } from '@prisma/client';
import { mapEnums, toDb } from '../../lib/enums.js';
import { badRequest, notFound, planRequired } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toData(input: Partial<ReminderInput>) {
  const { kind, ...rest } = input;
  return { ...rest, ...(kind && { kind: toDb<ReminderKind>(kind) }) };
}

/** `automatic` : rappel créé par DiaBrain depuis un autre module (source = objet d'origine). */
export function presentReminder(r: Reminder, now = new Date()) {
  const { sourceType, sourceId, ...rest } = r;
  return {
    ...mapEnums(rest, ['kind']),
    automatic: sourceType !== null,
    source: sourceType && sourceId ? { type: sourceType, id: sourceId } : null,
    nextAt: r.active ? nextOccurrence(r.firstAt, r.rrule, now) : null,
  };
}

/**
 * Agenda d'un profil : rappels ponctuels déjà dus (encore actifs, donc à traiter) puis
 * occurrences à venir dans la fenêtre. Utilisé par les Rappels et par Mon Brain.
 */
export function reminderAgenda(
  reminders: readonly Reminder[],
  now: Date,
  days: number,
  limit: number,
) {
  const item = (r: Reminder, at: Date, overdue: boolean) => ({
    reminderId: r.id,
    title: r.title,
    kind: mapEnums(r, ['kind']).kind,
    automatic: r.sourceType !== null,
    at,
    overdue,
  });
  const active = reminders.filter((r) => r.active);
  const overdue = active
    .filter((r) => !r.rrule && r.firstAt < now)
    .sort((a, b) => a.firstAt.getTime() - b.firstAt.getTime())
    .map((r) => item(r, r.firstAt, true));
  const to = new Date(now.getTime() + days * DAY_MS);
  const next = active
    .flatMap((r) =>
      nextOccurrences(r.firstAt, r.rrule, { from: now, to, limit }).map((at) => item(r, at, false)),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  return [...overdue, ...next].slice(0, limit);
}

/** Rappels : routines et notifications. L'envoi des notifications sera un worker séparé. */
export class ReminderService {
  constructor(
    private readonly db: PrismaClient,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async list(userId: string, profileId: string) {
    await this.access.profile(userId, profileId, 'reminders', 'read');
    const reminders = await this.db.reminder.findMany({
      where: { profileId },
      orderBy: { firstAt: 'asc' },
    });
    const now = new Date();
    return reminders.map((r) => presentReminder(r, now));
  }

  /**
   * Agenda : occurrences à venir (rappels manuels et automatiques). Les rappels en retard
   * encore actifs et non récurrents sont inclus : ils restent à traiter.
   */
  async upcoming(
    userId: string,
    profileId: string,
    { days, limit }: { days: number; limit: number },
  ) {
    await this.access.profile(userId, profileId, 'reminders', 'read');
    const reminders = await this.db.reminder.findMany({ where: { profileId, active: true } });
    return reminderAgenda(reminders, new Date(), days, limit);
  }

  async create(userId: string, profileId: string, input: ReminderInput) {
    const { plan } = await this.access.profile(userId, profileId, 'reminders', 'write');
    if (input.active) await this.assertActiveQuota(profileId, plan);
    const reminder = await this.db.reminder.create({
      data: { ...input, kind: toDb<ReminderKind>(input.kind), profileId },
    });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'create',
      entity: 'Reminder',
      entityId: reminder.id,
    });
    return presentReminder(reminder);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<ReminderInput>) {
    const { plan } = await this.access.profile(userId, profileId, 'reminders', 'write');
    const current = await this.find(profileId, id);
    if (current.sourceType && input.kind && toDb(input.kind) !== current.kind) {
      throw badRequest(
        'AUTOMATIC_REMINDER',
        "Le type d'un rappel automatique ne peut pas changer.",
      );
    }
    if (!current.sourceType && input.active && !current.active) {
      await this.assertActiveQuota(profileId, plan);
    }
    const reminder = await this.db.reminder.update({ where: { id }, data: toData(input) });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Reminder',
      entityId: id,
    });
    return presentReminder(reminder);
  }

  async delete(userId: string, profileId: string, id: string) {
    await this.access.profile(userId, profileId, 'reminders', 'write');
    await this.find(profileId, id);
    await this.db.reminder.delete({ where: { id } });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'delete',
      entity: 'Reminder',
      entityId: id,
    });
  }

  private async find(profileId: string, id: string) {
    const reminder = await this.db.reminder.findFirst({ where: { id, profileId } });
    if (!reminder) throw notFound();
    return reminder;
  }

  /** Seuls les rappels manuels comptent : les rappels automatiques ne coûtent rien. */
  private async assertActiveQuota(profileId: string, plan: keyof typeof PLAN_LIMITS) {
    const max = PLAN_LIMITS[plan].maxActiveReminders;
    const active = await this.db.reminder.count({
      where: { profileId, active: true, sourceType: null },
    });
    if (active >= max) throw planRequired(`L'offre gratuite est limitée à ${max} rappels actifs.`);
  }
}
