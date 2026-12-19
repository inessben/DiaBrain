-- CreateTable
CREATE TABLE "ConsentRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConsentRecord_userId_purpose_createdAt_idx" ON "ConsentRecord"("userId", "purpose", "createdAt");

-- AddForeignKey
ALTER TABLE "ConsentRecord" ADD CONSTRAINT "ConsentRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reprise : le consentement donné à l'inscription devient le premier enregistrement du journal.
INSERT INTO "ConsentRecord" ("id", "userId", "purpose", "granted", "version", "createdAt")
SELECT gen_random_uuid()::text, "id", 'health-data', true, "termsVersion", "termsAcceptedAt"
FROM "User"
WHERE "termsAcceptedAt" IS NOT NULL AND "termsVersion" IS NOT NULL;
