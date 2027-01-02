import type {
  BagActivity,
  BeneficiaryKind,
  CircleRole,
  DocumentKind,
  ExpiryStatus,
  FeatureId,
  Plan,
  REMINDER_KINDS,
  ReadyCheckResult,
  StockLevel,
  SupplyCategory,
  SyncEntity,
} from '@diabrain/core';

/** Entités telles que l'API les envoie : les dates sont des chaînes ISO 8601. */
export interface Profile {
  id: string;
  ownerId: string;
  firstName: string;
  lastName: string | null;
  birthDate: string | null;
  kind: BeneficiaryKind;
}

export interface Supply {
  id: string;
  profileId: string;
  name: string;
  category: SupplyCategory;
  quantity: number;
  lowStockThreshold: number;
  expiresAt: string | null;
  daysPerUnit: number | null;
  notes: string | null;
  level: StockLevel;
  expiry: ExpiryStatus;
}

export interface BagItem {
  id: string;
  label: string;
  requiredQuantity: number;
  packedQuantity: number;
  supplyItemId: string | null;
}

export interface Bag {
  id: string;
  profileId: string;
  name: string;
  activity: BagActivity;
  lastCheckAt: string | null;
  lastResetAt: string | null;
  items: BagItem[];
  readiness: ReadyCheckResult;
}

export type ReminderKind = (typeof REMINDER_KINDS)[number];

export interface Reminder {
  id: string;
  profileId: string;
  title: string;
  kind: ReminderKind;
  rrule: string | null;
  firstAt: string;
  active: boolean;
  notes: string | null;
  automatic: boolean;
  nextAt: string | null;
  updatedAt: string;
}

export interface Trip {
  id: string;
  profileId: string;
  destination: string;
  startDate: string;
  endDate: string;
  timezoneChange: boolean;
  spareUnits: number;
  bagId: string | null;
  notes: string | null;
  days: number;
}

export interface VaultDocument {
  id: string;
  profileId: string;
  title: string;
  kind: DocumentKind;
  issuedAt: string | null;
  expiresAt: string | null;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  processing: { status: 'pending' | 'ready' | 'rejected'; reason: string | null };
}

export interface EmergencyContact {
  name: string;
  relationship?: string | null;
  phone: string;
}

export interface EmergencyCard {
  profileId: string;
  displayName: string;
  condition: string;
  allergies: string[];
  equipment: string[];
  instructions: string | null;
  contacts: EmergencyContact[];
  updatedAt: string;
}

export interface Device {
  id: string;
  profileId: string;
}

export interface EntityTypes {
  profile: Profile;
  supply: Supply;
  bag: Bag;
  reminder: Reminder;
  trip: Trip;
  document: VaultDocument;
  device: Device;
  'emergency-card': EmergencyCard;
}

/** Copie locale : une table par type d'entité, indexée par identifiant. */
export type Tables = { [E in SyncEntity]: Record<string, EntityTypes[E]> };

export interface ProfileScope {
  profileId: string;
  firstName: string;
  role: 'owner' | CircleRole;
  readable: FeatureId[];
  writable: FeatureId[];
  /** Fuseau des rappels du profil (absent d'une copie reçue avant son ajout). */
  timeZone?: string;
}

export const timeZoneOf = (scope: readonly ProfileScope[], profileId: string) =>
  scope.find((s) => s.profileId === profileId)?.timeZone;

export interface AppNotification {
  id: string;
  profileId: string | null;
  category: string;
  kind: string;
  title: string;
  body: string | null;
  data: Record<string, string> | null;
  createdAt: string;
  readAt: string | null;
}

export interface Account {
  id: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  plan: Plan;
  planLabel: string;
  healthConsent: boolean;
}

export const emptyTables = (): Tables => ({
  profile: {},
  supply: {},
  bag: {},
  reminder: {},
  trip: {},
  document: {},
  device: {},
  'emergency-card': {},
});
