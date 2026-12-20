-- Rappels que le téléphone fait sonner lui-même : évite un push en double.
ALTER TABLE "PushDevice" ADD COLUMN "localReminders" JSONB, ADD COLUMN "localUntil" TIMESTAMP(3);
