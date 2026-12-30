import { RETENTION } from '@diabrain/core';
import type { Prisma, PrismaClient } from '@prisma/client';
import { silentLogger, type Logger } from '../lib/logger.js';
import type { Mailer } from '../lib/mail.js';
import type { AccountService } from '../modules/account/service.js';

const DAY_MS = 24 * 3600_000;
const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** Comptes sans activité depuis `since`, hors ceux qui servent encore autrement. */
const inactiveSince = (since: Date, now: Date): Prisma.UserWhereInput => ({
  lastActiveAt: { lt: since },
  // DiaBrain+ en cours : un abonnement payé n'est pas un compte abandonné.
  OR: [{ plan: 'FREE' }, { planExpiresAt: { not: null, lt: now } }],
  // Carte d'urgence consultée par son lien (carnet scolaire, écran verrouillé).
  profiles: { none: { emergencyShares: { some: { lastAccessAt: { gte: since } } } } },
});

/**
 * Comptes inactifs : un e-mail prévient, puis le compte est effacé si rien ne s'est passé.
 * Aucun compte n'est effacé sans que le fournisseur ait accepté cet e-mail
 * `RETENTION.inactiveNoticeDays` plus tôt, même si le worker est resté longtemps arrêté.
 */
export class InactiveAccounts {
  constructor(
    private readonly db: PrismaClient,
    private readonly account: Pick<AccountService, 'erase'>,
    private readonly mailer: Mailer,
    private readonly appUrl: string,
    private readonly log: Logger = silentLogger,
  ) {}

  async run(now = new Date(), limit = 100): Promise<{ warned: number; erased: number }> {
    const { inactiveAccountDays, inactiveNoticeDays } = RETENTION;
    const warnable = inactiveSince(daysBefore(now, inactiveAccountDays - inactiveNoticeDays), now);
    // Compte qui sert de nouveau (abonnement, lien d'urgence) : il faudra prévenir à nouveau.
    await this.db.user.updateMany({
      where: { inactivityNoticeAt: { not: null }, NOT: warnable },
      data: { inactivityNoticeAt: null },
    });
    return { warned: await this.warn(warnable, now, limit), erased: await this.erase(now, limit) };
  }

  private async warn(where: Prisma.UserWhereInput, now: Date, limit: number): Promise<number> {
    const users = await this.db.user.findMany({
      where: { ...where, inactivityNoticeAt: null },
      select: { id: true, email: true, timezone: true },
      orderBy: { lastActiveAt: 'asc' },
      take: limit,
    });
    let warned = 0;
    for (const user of users) {
      // Réservation : un seul worker prévient, et seulement si le compte est toujours inactif.
      const { count } = await this.db.user.updateMany({
        where: { ...where, id: user.id, inactivityNoticeAt: null },
        data: { inactivityNoticeAt: now },
      });
      if (count === 0) continue;
      try {
        await this.notify(user, now);
        warned++;
      } catch (err) {
        this.log.warn({ err, userId: user.id }, 'compte inactif : e-mail refusé, à réessayer');
        await this.db.user.updateMany({
          where: { id: user.id, inactivityNoticeAt: now },
          data: { inactivityNoticeAt: null },
        });
      }
    }
    return warned;
  }

  private async notify(user: { email: string; timezone: string }, now: Date): Promise<void> {
    const deadline = new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'long',
      timeZone: user.timezone,
    }).format(new Date(now.getTime() + RETENTION.inactiveNoticeDays * DAY_MS));
    const message = {
      to: user.email,
      template: 'account-inactive' as const,
      subject: 'Votre compte DiaBrain sera bientôt supprimé',
      text:
        "Vous n'avez pas utilisé DiaBrain depuis longtemps. Sans connexion de votre part, votre " +
        `compte et toutes ses données seront supprimés définitivement à partir du ${deadline}.\n\n` +
        `Pour le garder, connectez-vous : ${this.appUrl}/connexion\n\n` +
        'Pour garder une copie de vos données, connectez-vous puis ouvrez Réglages, ' +
        '« Exporter mes données ». Si vous ne voulez plus du compte, vous n’avez rien à faire.',
    };
    await (this.mailer.sendNow?.(message) ?? this.mailer.send(message));
  }

  private async erase(now: Date, limit: number): Promise<number> {
    const where: Prisma.UserWhereInput = {
      ...inactiveSince(daysBefore(now, RETENTION.inactiveAccountDays), now),
      inactivityNoticeAt: { lte: daysBefore(now, RETENTION.inactiveNoticeDays) },
    };
    const users = await this.db.user.findMany({
      where,
      select: { id: true },
      orderBy: { lastActiveAt: 'asc' },
      take: limit,
    });
    let erased = 0;
    for (const { id } of users) {
      // Relu juste avant : la personne a pu se reconnecter pendant ce passage.
      const user = await this.db.user.findFirst({ where: { ...where, id } });
      if (!user) continue;
      try {
        await this.account.erase(id, user.email, where);
        erased++;
      } catch (err) {
        this.log.error({ err, userId: id }, 'compte inactif : suppression à réessayer');
      }
    }
    return erased;
  }
}
