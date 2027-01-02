-- CreateEnum
CREATE TYPE "StockMovementReason" AS ENUM ('USE', 'RESTOCK', 'ADJUST', 'PACK', 'UNPACK', 'SCAN');

-- AlterTable
ALTER TABLE "Reminder" ADD COLUMN     "sourceId" TEXT,
ADD COLUMN     "sourceType" TEXT;

-- AlterTable
ALTER TABLE "SupplyItem" ADD COLUMN     "daysPerUnit" INTEGER;

-- AlterTable
ALTER TABLE "TimelineEvent" ADD COLUMN     "actorId" TEXT;

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "bagId" TEXT,
ADD COLUMN     "spareUnits" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "EmergencyShare" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "lastAccessAt" TIMESTAMP(3),

    CONSTRAINT "EmergencyShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "supplyItemId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "quantityAfter" INTEGER NOT NULL,
    "reason" "StockMovementReason" NOT NULL,
    "note" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmergencyShare_tokenHash_key" ON "EmergencyShare"("tokenHash");

-- CreateIndex
CREATE INDEX "EmergencyShare_profileId_idx" ON "EmergencyShare"("profileId");

-- CreateIndex
CREATE INDEX "StockMovement_supplyItemId_createdAt_idx" ON "StockMovement"("supplyItemId", "createdAt");

-- CreateIndex
CREATE INDEX "StockMovement_profileId_createdAt_idx" ON "StockMovement"("profileId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Reminder_profileId_sourceType_sourceId_kind_key" ON "Reminder"("profileId", "sourceType", "sourceId", "kind");

-- CreateIndex
CREATE INDEX "TimelineEvent_profileId_feature_occurredAt_idx" ON "TimelineEvent"("profileId", "feature", "occurredAt");

-- AddForeignKey
ALTER TABLE "EmergencyShare" ADD CONSTRAINT "EmergencyShare_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_supplyItemId_fkey" FOREIGN KEY ("supplyItemId") REFERENCES "SupplyItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_bagId_fkey" FOREIGN KEY ("bagId") REFERENCES "Bag"("id") ON DELETE SET NULL ON UPDATE CASCADE;

