-- A payment must be finished by its checkout's pay-by time.

ALTER TABLE "payments" ADD COLUMN "expires_at" TIMESTAMPTZ(3);

-- Existing payments get the default deadline: 15 minutes after their checkout
-- was placed, which was moments before the payment started.
UPDATE "payments" SET "expires_at" = "created_at" + INTERVAL '15 minutes';

ALTER TABLE "payments" ALTER COLUMN "expires_at" SET NOT NULL;
