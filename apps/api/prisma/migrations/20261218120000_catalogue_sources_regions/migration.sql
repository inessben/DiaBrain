-- Catalogue sourcé : une compatibilité sans source n'a pas le droit d'exister.
-- Les compatibilités antérieures (données fictives du seed, sans source) sont supprimées ;
-- le catalogue réel est importé depuis apps/api/catalog/catalog.json (pnpm catalog:import).
-- Les appareils existants restent en place, marqués UNVERIFIED (jamais exposés).
DELETE FROM "CatalogCompatibility";

-- CreateEnum
CREATE TYPE "DeviceKind" AS ENUM ('CGM_SENSOR', 'BG_METER', 'CGM_READER', 'INSULIN_PUMP', 'PATCH_PUMP', 'SMART_PEN', 'PEN_CAP', 'AID_ALGORITHM', 'APP', 'ACCESSORY', 'CONSUMABLE');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('UNVERIFIED', 'DRAFT', 'REVIEWED');

-- CreateEnum
CREATE TYPE "SourceKind" AS ENUM ('MANUFACTURER', 'REGULATOR', 'HEALTH_AUTHORITY', 'CLINICAL', 'OTHER');

-- CreateEnum
CREATE TYPE "AvailabilityStatus" AS ENUM ('AVAILABLE', 'NOT_AVAILABLE', 'ANNOUNCED', 'DISCONTINUED');

-- CreateEnum
CREATE TYPE "CompatibilityStatus" AS ENUM ('COMPATIBLE', 'INCOMPATIBLE');

-- CreateEnum
CREATE TYPE "VersionType" AS ENUM ('HARDWARE', 'FIRMWARE', 'SOFTWARE', 'APP');

-- DropForeignKey
ALTER TABLE "CatalogCompatibility" DROP CONSTRAINT "CatalogCompatibility_sourceId_fkey";

-- DropForeignKey
ALTER TABLE "CatalogCompatibility" DROP CONSTRAINT "CatalogCompatibility_targetId_fkey";

-- DropIndex
DROP INDEX "CatalogCompatibility_sourceId_targetId_key";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "country" CHAR(2);

-- AlterTable
ALTER TABLE "CatalogItem" ADD COLUMN     "discontinuedAt" TIMESTAMP(3),
ADD COLUMN     "kind" "DeviceKind" NOT NULL DEFAULT 'ACCESSORY',
ADD COLUMN     "manufacturer" TEXT,
ADD COLUMN     "reviewStatus" "ReviewStatus" NOT NULL DEFAULT 'UNVERIFIED',
ADD COLUMN     "sourceId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "CatalogCompatibility" DROP COLUMN "sourceRef",
DROP COLUMN "targetId",
DROP COLUMN "verifiedAt",
ADD COLUMN     "countries" TEXT[],
ADD COLUMN     "itemAId" TEXT NOT NULL,
ADD COLUMN     "itemBId" TEXT NOT NULL,
ADD COLUMN     "minVersionA" TEXT,
ADD COLUMN     "minVersionB" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "regionalVariations" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reviewStatus" "ReviewStatus" NOT NULL,
ADD COLUMN     "status" "CompatibilityStatus" NOT NULL,
ADD COLUMN     "validFrom" TIMESTAMP(3),
ADD COLUMN     "validUntil" TIMESTAMP(3),
ADD COLUMN     "viaId" TEXT;

-- CreateTable
CREATE TABLE "CatalogSource" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "kind" "SourceKind" NOT NULL,
    "publishedAt" TIMESTAMP(3),
    "accessedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogSpec" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "sourceId" TEXT NOT NULL,

    CONSTRAINT "CatalogSpec_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogVersion" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "type" "VersionType" NOT NULL,
    "version" TEXT NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "notes" TEXT,
    "sourceId" TEXT NOT NULL,

    CONSTRAINT "CatalogVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogAvailability" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "country" CHAR(2) NOT NULL,
    "status" "AvailabilityStatus" NOT NULL,
    "notes" TEXT,
    "sourceId" TEXT NOT NULL,

    CONSTRAINT "CatalogAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfileDevice" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "catalogItemId" TEXT,
    "kind" "DeviceKind" NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "custom" BOOLEAN NOT NULL DEFAULT false,
    "softwareVersion" TEXT,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfileDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CatalogSpec_itemId_key_key" ON "CatalogSpec"("itemId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogVersion_itemId_type_version_key" ON "CatalogVersion"("itemId", "type", "version");

-- CreateIndex
CREATE INDEX "CatalogAvailability_country_status_idx" ON "CatalogAvailability"("country", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogAvailability_itemId_country_key" ON "CatalogAvailability"("itemId", "country");

-- CreateIndex
CREATE INDEX "ProfileDevice_profileId_idx" ON "ProfileDevice"("profileId");

-- CreateIndex
CREATE INDEX "CatalogItem_kind_reviewStatus_idx" ON "CatalogItem"("kind", "reviewStatus");

-- CreateIndex
CREATE INDEX "CatalogCompatibility_itemAId_idx" ON "CatalogCompatibility"("itemAId");

-- CreateIndex
CREATE INDEX "CatalogCompatibility_itemBId_idx" ON "CatalogCompatibility"("itemBId");

-- AddForeignKey
ALTER TABLE "CatalogItem" ADD CONSTRAINT "CatalogItem_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogSpec" ADD CONSTRAINT "CatalogSpec_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogSpec" ADD CONSTRAINT "CatalogSpec_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogVersion" ADD CONSTRAINT "CatalogVersion_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogVersion" ADD CONSTRAINT "CatalogVersion_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogAvailability" ADD CONSTRAINT "CatalogAvailability_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogAvailability" ADD CONSTRAINT "CatalogAvailability_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogCompatibility" ADD CONSTRAINT "CatalogCompatibility_itemAId_fkey" FOREIGN KEY ("itemAId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogCompatibility" ADD CONSTRAINT "CatalogCompatibility_itemBId_fkey" FOREIGN KEY ("itemBId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogCompatibility" ADD CONSTRAINT "CatalogCompatibility_viaId_fkey" FOREIGN KEY ("viaId") REFERENCES "CatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogCompatibility" ADD CONSTRAINT "CatalogCompatibility_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileDevice" ADD CONSTRAINT "ProfileDevice_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileDevice" ADD CONSTRAINT "ProfileDevice_catalogItemId_fkey" FOREIGN KEY ("catalogItemId") REFERENCES "CatalogItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

