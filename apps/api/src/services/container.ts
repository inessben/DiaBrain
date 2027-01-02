import type { PrismaClient } from '@prisma/client';
import type { Env } from '../config/env.js';
import type { Integrations } from '../integrations.js';
import { silentLogger, type Logger } from '../lib/logger.js';
import { AccountService } from '../modules/account/service.js';
import { AuthService, type SignAccessToken } from '../modules/auth/service.js';
import { BagService } from '../modules/bags/service.js';
import { BeneficiaryService } from '../modules/beneficiaries/service.js';
import { SubscriptionService } from '../modules/billing/service.js';
import { BrainService } from '../modules/brain/service.js';
import { CatalogService } from '../modules/catalog/service.js';
import { CircleService } from '../modules/circle/service.js';
import { DeviceService } from '../modules/devices/service.js';
import { EmergencyService } from '../modules/emergency/service.js';
import { NotificationService } from '../modules/notifications/service.js';
import { PrivacyService } from '../modules/privacy/service.js';
import { ProfileService } from '../modules/profiles/service.js';
import { RelationService } from '../modules/relations/service.js';
import { ReminderService } from '../modules/reminders/service.js';
import { ScanService } from '../modules/scan/service.js';
import { SupplyService } from '../modules/supplies/service.js';
import { SyncService } from '../modules/sync/service.js';
import { TimelineService } from '../modules/timeline/service.js';
import { TripService } from '../modules/trips/service.js';
import { VaultService } from '../modules/vault/service.js';
import { AccessService } from './access.js';
import { AuditService } from './audit.js';
import { AutoReminderPolicy } from './auto-reminders.js';
import { DocumentProcessor } from './document-processing.js';
import { EventBus } from './events.js';
import { InactiveAccounts } from './inactive-accounts.js';
import { NotificationDispatcher } from './notification-dispatch.js';
import { NotificationPolicy } from './notification-policy.js';
import { QuotaService } from './quota.js';
import { ReminderNotifier } from './reminder-notifier.js';
import { TimelineProjector } from './timeline.js';

export interface ServiceDeps {
  db: PrismaClient;
  env: Env;
  integrations: Integrations;
  signAccessToken: SignAccessToken;
  log?: Logger;
}

/**
 * Composition des services (injection manuelle) : chaque service reçoit explicitement
 * ses dépendances, ce qui permet de les tester sans HTTP et de remplacer le stockage.
 */
export function createServices({
  db,
  env,
  integrations,
  signAccessToken,
  log = silentLogger,
}: ServiceDeps) {
  const { storage, mailer, box, scanner, push } = integrations;
  const audit = new AuditService(db);
  const access = new AccessService(db, audit);
  const quotas = new QuotaService(db);
  const notifications = new NotificationService(db, box);
  const privacy = new PrivacyService(db, audit);

  // Interconnexion des modules : chaque événement métier, enregistré dans l'outbox, alimente
  // la Timeline, les rappels automatiques et les notifications ; un abonné en échec est
  // relancé par le worker. Ajouter un abonné ici suffit pour brancher un nouveau parcours.
  // Les noms sont enregistrés avec les événements en attente : ne pas les renommer.
  const events = new EventBus(db, log);
  events.subscribe('timeline', new TimelineProjector(db).handle);
  events.subscribe('auto-reminders', new AutoReminderPolicy(db).handle);
  events.subscribe('notifications', new NotificationPolicy(db, notifications).handle);

  const account = new AccountService(db, storage, audit, privacy);
  const relations = new RelationService(db, env, audit, events, mailer);

  return {
    audit,
    access,
    quotas,
    events,
    mailer,
    mailQueue: integrations.mailQueue,
    notifications,
    documents: new DocumentProcessor(db, storage, scanner, events, audit, log),
    pushDispatcher: new NotificationDispatcher(db, push, box, log),
    reminderNotifier: new ReminderNotifier(
      db,
      notifications,
      env.REMINDER_CATCHUP_MINUTES * 60_000,
    ),
    sync: new SyncService(db, access, env.SYNC_RETENTION_DAYS),
    auth: new AuthService(db, env, audit, mailer, signAccessToken),
    privacy,
    account,
    inactiveAccounts: new InactiveAccounts(db, account, mailer, env.APP_URL, log),
    subscriptions: new SubscriptionService(db, env, audit, quotas),
    profiles: new ProfileService(db, access, audit, storage, events, quotas),
    beneficiaries: new BeneficiaryService(db, env, access, audit, events, quotas, mailer),
    relations,
    emergency: new EmergencyService(db, access, audit, events),
    supplies: new SupplyService(db, access, audit, events),
    bags: new BagService(db, access, audit, events, quotas),
    reminders: new ReminderService(db, access, audit, quotas),
    trips: new TripService(db, access, audit, events),
    vault: new VaultService(db, access, audit, events, storage, quotas),
    scan: new ScanService(db, access, audit, events, quotas),
    timeline: new TimelineService(db, access),
    circle: new CircleService(db, env, access, audit, events, quotas, relations, mailer),
    brain: new BrainService(db, access),
    catalog: new CatalogService(db),
    devices: new DeviceService(db, access, audit, events),
  };
}

export type Services = ReturnType<typeof createServices>;
