import { retryDelayMs } from '@diabrain/core';
import type { PrismaClient } from '@prisma/client';
import { silentLogger, type Logger } from '../lib/logger.js';
import type { MailMessage, Mailer } from '../lib/mail.js';
import type { SecretBox } from '../lib/secret-box.js';

const CONTEXT = 'mail-queue';

/**
 * Envoi fiable des e-mails transactionnels : tentative immédiate, puis, si le fournisseur
 * échoue, mise en file (`MailQueue`) et relance par le worker. L'action de l'utilisateur
 * (inscription, invitation…) n'échoue jamais à cause du fournisseur d'e-mails.
 *
 * Le message en file contient parfois un lien de connexion : il est chiffré (SecretBox) et
 * supprimé dès qu'il est envoyé ou abandonné.
 */
export class ReliableMailer implements Mailer {
  constructor(
    private readonly db: PrismaClient,
    private readonly transport: Mailer,
    private readonly box: SecretBox,
    private readonly log: Logger = silentLogger,
    private readonly maxAttempts = 8,
  ) {}

  async send(message: MailMessage): Promise<void> {
    try {
      await this.transport.send(message);
    } catch (err) {
      this.log.warn({ err, template: message.template }, 'e-mail mis en file après un échec');
      await this.db.mailQueue.create({
        data: {
          template: message.template,
          sealed: this.box.seal(JSON.stringify(message), CONTEXT),
          attempts: 1,
          lastError: String((err as Error).message ?? err).slice(0, 300),
          nextAttemptAt: new Date(Date.now() + retryDelayMs(1)),
        },
      });
    }
  }

  async sendNow(message: MailMessage): Promise<void> {
    await this.transport.send(message);
  }

  /** Worker : relance des messages en file (réservation exclusive entre workers). */
  async retryDue(limit = 20): Promise<{ sent: number; failed: number }> {
    // Horloge de l'application, comme les échéances qu'elle écrit (celle de la base peut dériver).
    const now = new Date();
    const claimed = await this.db.$queryRaw<{ id: string; sealed: string; attempts: number }[]>`
      UPDATE "MailQueue" SET "nextAttemptAt" = ${new Date(now.getTime() + 5 * 60_000)}
      WHERE id IN (
        SELECT id FROM "MailQueue"
        WHERE "sentAt" IS NULL AND "deadAt" IS NULL AND "nextAttemptAt" <= ${now}
        ORDER BY "createdAt" LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, sealed, attempts`;
    const result = { sent: 0, failed: 0 };
    for (const row of claimed) {
      try {
        await this.transport.send(JSON.parse(this.box.open(row.sealed, CONTEXT)) as MailMessage);
        // Envoyé : le contenu (et le lien) n'est pas conservé.
        await this.db.mailQueue.update({
          where: { id: row.id },
          data: { sentAt: new Date(), sealed: '', lastError: null },
        });
        result.sent++;
      } catch (err) {
        const attempts = row.attempts + 1;
        const dead = attempts >= this.maxAttempts;
        await this.db.mailQueue.update({
          where: { id: row.id },
          data: {
            attempts,
            lastError: String((err as Error).message ?? err).slice(0, 300),
            nextAttemptAt: new Date(Date.now() + retryDelayMs(attempts)),
            ...(dead && { deadAt: new Date(), sealed: '' }),
          },
        });
        if (dead) this.log.error({ mailId: row.id }, 'e-mail abandonné');
        result.failed++;
      }
    }
    return result;
  }
}
