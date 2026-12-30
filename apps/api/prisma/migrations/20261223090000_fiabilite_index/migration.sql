-- Inscription push reliée à sa session : déconnecter un appareil à distance (téléphone perdu,
-- mot de passe changé) arrête aussi ses notifications. Vide pour les inscriptions antérieures.
ALTER TABLE "PushDevice" ADD COLUMN "sessionId" TEXT;
CREATE INDEX "PushDevice_sessionId_idx" ON "PushDevice"("sessionId");

-- Clés étrangères sans index : chaque suppression ou lecture liée parcourait toute la table.
CREATE INDEX "EmergencyContact_cardId_idx" ON "EmergencyContact"("cardId");
CREATE INDEX "BagItem_supplyItemId_idx" ON "BagItem"("supplyItemId");
CREATE INDEX "Trip_bagId_idx" ON "Trip"("bagId");
CREATE INDEX "NotificationDelivery_deviceId_idx" ON "NotificationDelivery"("deviceId");
CREATE INDEX "Notification_profileId_idx" ON "Notification"("profileId");
CREATE INDEX "ProfileTransfer_fromUserId_idx" ON "ProfileTransfer"("fromUserId");
CREATE INDEX "ProfileTransfer_toUserId_idx" ON "ProfileTransfer"("toUserId");

-- Rappels à notifier : lus chaque minute par le worker, tous comptes confondus.
CREATE INDEX "Reminder_active_firstAt_idx" ON "Reminder"("active", "firstAt");
