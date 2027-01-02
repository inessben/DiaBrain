-- Comptes inactifs : le délai part de cette migration pour les comptes existants.
ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "inactivityNoticeAt" TIMESTAMP(3);
CREATE INDEX "User_lastActiveAt_idx" ON "User"("lastActiveAt");

-- Purge des traces d'accès par ancienneté.
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");
