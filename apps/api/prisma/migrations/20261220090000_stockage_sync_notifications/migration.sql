-- CreateEnum
CREATE TYPE "DocumentProcessing" AS ENUM ('PENDING', 'READY', 'REJECTED');

-- CreateEnum
CREATE TYPE "PushPlatform" AS ENUM ('WEB', 'EXPO');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'DEAD');

-- AlterTable
ALTER TABLE "TimelineEvent" ADD COLUMN     "sourceEventId" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "notificationMuted" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "VaultDocument" ADD COLUMN     "duplicateOfId" TEXT,
ADD COLUMN     "processedAt" TIMESTAMP(3),
ADD COLUMN     "processingAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "processingError" TEXT,
ADD COLUMN     "processingNextAt" TIMESTAMP(3),
ADD COLUMN     "processingStatus" "DocumentProcessing" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "sha256" CHAR(64);

-- CreateTable
CREATE TABLE "OutboxEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "actorId" TEXT,
    "payload" JSONB NOT NULL,
    "pending" TEXT[],
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "deadAt" TIMESTAMP(3),

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncChange" (
    "seq" BIGSERIAL NOT NULL,
    "txid" xid8 NOT NULL DEFAULT pg_current_xact_id(),
    "profileId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncChange_pkey" PRIMARY KEY ("seq")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "statusCode" INTEGER,
    "response" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" "PushPlatform" NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "tokenSealed" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabledAt" TIMESTAMP(3),
    "failureCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "profileId" TEXT,
    "category" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "data" JSONB,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailQueue" (
    "id" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "sealed" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "deadAt" TIMESTAMP(3),

    CONSTRAINT "MailQueue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OutboxEvent_completedAt_deadAt_nextAttemptAt_idx" ON "OutboxEvent"("completedAt", "deadAt", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "OutboxEvent_profileId_createdAt_idx" ON "OutboxEvent"("profileId", "createdAt");

-- CreateIndex
CREATE INDEX "SyncChange_profileId_idx" ON "SyncChange"("profileId");

-- CreateIndex
CREATE INDEX "SyncChange_changedAt_idx" ON "SyncChange"("changedAt");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyRecord_userId_key_key" ON "IdempotencyRecord"("userId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "PushDevice_tokenHash_key" ON "PushDevice"("tokenHash");

-- CreateIndex
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_nextAttemptAt_idx" ON "NotificationDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_notificationId_deviceId_key" ON "NotificationDelivery"("notificationId", "deviceId");

-- CreateIndex
CREATE INDEX "MailQueue_sentAt_deadAt_nextAttemptAt_idx" ON "MailQueue"("sentAt", "deadAt", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "TimelineEvent_sourceEventId_key" ON "TimelineEvent"("sourceEventId");

-- CreateIndex
CREATE INDEX "VaultDocument_processingStatus_processingNextAt_idx" ON "VaultDocument"("processingStatus", "processingNextAt");

-- CreateIndex
CREATE INDEX "VaultDocument_profileId_sha256_idx" ON "VaultDocument"("profileId", "sha256");

-- AddForeignKey
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "PushDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Ordre de synchronisation : (txid, seq). Voir services/sync.ts.
CREATE INDEX "SyncChange_txid_seq_idx" ON "SyncChange"("txid", "seq");

-- Documents déjà envoyés avant le traitement : ils seront vérifiés par le worker.
UPDATE "VaultDocument" SET "processingNextAt" = CURRENT_TIMESTAMP WHERE "uploadedAt" IS NOT NULL;

-- ---------------------------------------------------------------------------------------
-- Capture des modifications pour la synchronisation des appareils.
-- Un déclencheur par table synchronisée : aucune écriture (ni cascade) ne peut être oubliée.
--   TG_ARGV[0] : entité exposée aux clients
--   TG_ARGV[1] : self (colonne profileId), profile (la ligne est le profil), card (une carte
--                par profil, identifiée par le profil), bag-item / card-contact (modification
--                du parent ; ignorée si le parent est supprimé dans la même opération)
-- ---------------------------------------------------------------------------------------
CREATE FUNCTION diabrain_sync_capture() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  rec record;
  pid text;
  eid text;
  is_delete boolean := TG_OP = 'DELETE';
BEGIN
  IF TG_OP = 'DELETE' THEN rec := OLD; ELSE rec := NEW; END IF;
  CASE TG_ARGV[1]
    WHEN 'profile' THEN pid := rec.id; eid := rec.id;
    WHEN 'self' THEN pid := rec."profileId"; eid := rec.id;
    WHEN 'card' THEN pid := rec."profileId"; eid := rec."profileId";
    WHEN 'bag-item' THEN
      SELECT b."profileId", b.id INTO pid, eid FROM "Bag" b WHERE b.id = rec."bagId";
      is_delete := false;
    WHEN 'card-contact' THEN
      SELECT c."profileId", c."profileId" INTO pid, eid FROM "EmergencyCard" c WHERE c.id = rec."cardId";
      is_delete := false;
  END CASE;
  IF pid IS NULL THEN RETURN NULL; END IF;
  INSERT INTO "SyncChange" ("profileId", "entity", "entityId", "deleted")
    VALUES (pid, TG_ARGV[0], eid, is_delete);
  RETURN NULL;
END $$;

CREATE TRIGGER sync_profile AFTER INSERT OR UPDATE OR DELETE ON "Profile"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('profile', 'profile');
CREATE TRIGGER sync_supply AFTER INSERT OR UPDATE OR DELETE ON "SupplyItem"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('supply', 'self');
CREATE TRIGGER sync_bag AFTER INSERT OR UPDATE OR DELETE ON "Bag"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('bag', 'self');
CREATE TRIGGER sync_bag_item AFTER INSERT OR UPDATE OR DELETE ON "BagItem"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('bag', 'bag-item');
CREATE TRIGGER sync_reminder AFTER INSERT OR UPDATE OR DELETE ON "Reminder"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('reminder', 'self');
CREATE TRIGGER sync_trip AFTER INSERT OR UPDATE OR DELETE ON "Trip"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('trip', 'self');
CREATE TRIGGER sync_document AFTER INSERT OR UPDATE OR DELETE ON "VaultDocument"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('document', 'self');
CREATE TRIGGER sync_device AFTER INSERT OR UPDATE OR DELETE ON "ProfileDevice"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('device', 'self');
CREATE TRIGGER sync_emergency_card AFTER INSERT OR UPDATE OR DELETE ON "EmergencyCard"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('emergency-card', 'card');
CREATE TRIGGER sync_emergency_contact AFTER INSERT OR UPDATE OR DELETE ON "EmergencyContact"
  FOR EACH ROW EXECUTE FUNCTION diabrain_sync_capture('emergency-card', 'card-contact');
