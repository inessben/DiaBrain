import type { PrismaClient } from '@prisma/client';
import type { Env } from './config/env.js';
import { ClamAvScanner, noScanner, type FileScanner } from './lib/antivirus.js';
import type { Logger } from './lib/logger.js';
import { BrevoMailer, LogMailer, MemoryMailer, type Mailer } from './lib/mail.js';
import { ExpoPushGateway, PushRouter, WebPushGateway, type PushGateway } from './lib/push.js';
import { SecretBox } from './lib/secret-box.js';
import { createS3Storage } from './lib/storage/s3.js';
import type { ObjectStorage } from './lib/storage/types.js';
import { ReliableMailer } from './services/mail-queue.js';

/** Services externes remplaçables (tests, outils) : tout ce qui sort du processus. */
export interface Integrations {
  storage: ObjectStorage;
  mailer: Mailer;
  /** File de renvoi des e-mails (absente quand le transport ne peut pas échouer). */
  mailQueue: ReliableMailer | null;
  box: SecretBox;
  scanner: FileScanner;
  push: PushGateway;
}

/**
 * Construit les intégrations à partir de la configuration. `overrides` remplace l'une
 * d'elles (tests : stockage en mémoire, boîte d'envoi, push simulé).
 */
export function createIntegrations(
  env: Env,
  db: PrismaClient,
  log: Logger & { child?: unknown },
  overrides: Partial<Omit<Integrations, 'mailQueue'>> = {},
): Integrations {
  const box =
    overrides.box ?? SecretBox.fromConfig(env.DATA_ENCRYPTION_KEYS, env.JWT_ACCESS_SECRET);

  let mailer: Mailer;
  let mailQueue: ReliableMailer | null = null;
  if (overrides.mailer) {
    mailer = overrides.mailer;
  } else if (env.MAIL_TRANSPORT === 'memory') {
    mailer = new MemoryMailer();
  } else if (env.MAIL_TRANSPORT === 'brevo') {
    mailQueue = new ReliableMailer(
      db,
      new BrevoMailer(env.BREVO_API_KEY!, env.MAIL_FROM),
      box,
      log,
    );
    mailer = mailQueue;
  } else {
    mailer = new LogMailer(log as never, env.NODE_ENV !== 'production');
  }

  return {
    storage: overrides.storage ?? createS3Storage(env),
    mailer,
    mailQueue,
    box,
    scanner:
      overrides.scanner ??
      (env.CLAMAV_HOST ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT) : noScanner),
    push:
      overrides.push ??
      new PushRouter(
        new ExpoPushGateway(env.EXPO_ACCESS_TOKEN),
        env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
          ? new WebPushGateway(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT)
          : null,
      ),
  };
}
