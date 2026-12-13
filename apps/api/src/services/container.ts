import type { PrismaClient } from '@prisma/client';
import type { Env } from '../config/env.js';
import type { ObjectStorage } from '../lib/storage/types.js';
import { AccountService } from '../modules/account/service.js';
import { AuthService, type SignAccessToken } from '../modules/auth/service.js';
import { BagService } from '../modules/bags/service.js';
import { CatalogService } from '../modules/catalog/service.js';
import { CircleService } from '../modules/circle/service.js';
import { ProfileService } from '../modules/profiles/service.js';
import { ReminderService } from '../modules/reminders/service.js';
import { SupplyService } from '../modules/supplies/service.js';
import { TimelineService } from '../modules/timeline/service.js';
import { TripService } from '../modules/trips/service.js';
import { VaultService } from '../modules/vault/service.js';
import { AccessService } from './access.js';
import { AuditService } from './audit.js';
import { TimelineWriter } from './timeline.js';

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
  const timelineWriter = new TimelineWriter(db);

  return {
    audit,
    access,
    auth: new AuthService(db, env, audit, signAccessToken),
    account: new AccountService(db, storage, audit),
    profiles: new ProfileService(db, access, audit, storage),
    supplies: new SupplyService(db, access, audit, timelineWriter),
    bags: new BagService(db, access, audit, timelineWriter),
    reminders: new ReminderService(db, access, audit),
    trips: new TripService(db, access, audit, timelineWriter),
    vault: new VaultService(db, access, audit, timelineWriter, storage),
    timeline: new TimelineService(db, access),
    circle: new CircleService(db, access, audit),
    catalog: new CatalogService(db),
  };
}

export type Services = ReturnType<typeof createServices>;
