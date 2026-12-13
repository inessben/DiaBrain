import { PLAN_LIMITS, type ReminderInput } from '@diabrain/core';
import type { PrismaClient, ReminderKind } from '@prisma/client';
import { mapEnums, toDb } from '../../lib/enums.js';
import { notFound, planRequired } from '../../lib/errors.js';
import type { AccessService } from '../../services/access.js';
import type { AuditService } from '../../services/audit.js';

function toData(input: Partial<ReminderInput>) {
  const { kind, ...rest } = input;
  return { ...rest, ...(kind && { kind: toDb<ReminderKind>(kind) }) };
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
    return reminders.map((r) => mapEnums(r, ['kind']));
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
    return mapEnums(reminder, ['kind']);
  }

  async update(userId: string, profileId: string, id: string, input: Partial<ReminderInput>) {
    const { plan } = await this.access.profile(userId, profileId, 'reminders', 'write');
    const current = await this.find(profileId, id);
    if (input.active && !current.active) await this.assertActiveQuota(profileId, plan);
    const reminder = await this.db.reminder.update({ where: { id }, data: toData(input) });
    await this.audit.record({
      actorId: userId,
      profileId,
      action: 'update',
      entity: 'Reminder',
      entityId: id,
    });
    return mapEnums(reminder, ['kind']);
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

  private async assertActiveQuota(profileId: string, plan: keyof typeof PLAN_LIMITS) {
    const max = PLAN_LIMITS[plan].maxActiveReminders;
    const active = await this.db.reminder.count({ where: { profileId, active: true } });
    if (active >= max) throw planRequired(`L'offre gratuite est limitée à ${max} rappels actifs.`);
  }
}
