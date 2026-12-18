import type { PrismaClient } from '@prisma/client';
import type { Env } from '../config/env.js';
import type { ObjectStorage } from '../lib/storage/types.js';
import { AccountService } from '../modules/account/service.js';
import { AuthService, type SignAccessToken } from '../modules/auth/service.js';
import { BagService } from '../modules/bags/service.js';
import { BrainService } from '../modules/brain/service.js';
import { CatalogService } from '../modules/catalog/service.js';
import { CircleService } from '../modules/circle/service.js';
import { DeviceService } from '../modules/devices/service.js';
import { EmergencyService } from '../modules/emergency/service.js';
import { ProfileService } from '../modules/profiles/service.js';
import { ReminderService } from '../modules/reminders/service.js';
import { ScanService } from '../modules/scan/service.js';
import { SupplyService } from '../modules/supplies/service.js';
import { TimelineService } from '../modules/timeline/service.js';
import { TripService } from '../modules/trips/service.js';
import { VaultService } from '../modules/vault/service.js';
import { AccessService } from './access.js';
import { AuditService } from './audit.js';
import { AutoReminderPolicy } from './auto-reminders.js';
import { EventBus } from './events.js';
import { TimelineProjector } from './timeline.js';

export interface ServiceDeps {
  db: PrismaClient;
  env: Env;
  storage: ObjectStorage;
  signAccessToken: SignAccessToken;
}

/**
 * Composition des services (injection manuelle) : chaque service reçoit explicitement
 * ses dépendances, ce qui permet de les tester sans HTTP et de remplacer le stockage.
 */
export function createServices({ db, env, storage, signAccessToken }: ServiceDeps) {
  const audit = new AuditService(db);
  const access = new AccessService(db, audit);

  // Interconnexion des modules : chaque événement métier alimente la Timeline et les
  // rappels automatiques. Ajouter un abonné ici suffit pour brancher un nouveau parcours.
  const events = new EventBus();
  events.subscribe(new TimelineProjector(db).handle);
  events.subscribe(new AutoReminderPolicy(db).handle);

  return {
    audit,
    access,
    events,
    auth: new AuthService(db, env, audit, signAccessToken),
    account: new AccountService(db, storage, audit),
    profiles: new ProfileService(db, access, audit, storage, events),
    emergency: new EmergencyService(db, access, audit, events),
    supplies: new SupplyService(db, access, audit, events),
    bags: new BagService(db, access, audit, events),
    reminders: new ReminderService(db, access, audit),
    trips: new TripService(db, access, audit, events),
    vault: new VaultService(db, access, audit, events, storage),
    scan: new ScanService(db, access, audit, events),
    timeline: new TimelineService(db, access),
    circle: new CircleService(db, access, audit, events),
    brain: new BrainService(db, access),
    catalog: new CatalogService(db),
    devices: new DeviceService(db, access, audit, events),
  };
}

export type Services = ReturnType<typeof createServices>;
