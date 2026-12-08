-- Checkouts must be paid for by a deadline, or their orders are cancelled.

ALTER TABLE "checkouts" ADD COLUMN "expired_at" TIMESTAMPTZ(3),
ADD COLUMN "expires_at" TIMESTAMPTZ(3);

-- Existing checkouts get the default deadline: 15 minutes after they were
-- placed. Unpaid ones from long ago are expired on the job's first round.
UPDATE "checkouts" SET "expires_at" = "created_at" + INTERVAL '15 minutes';

ALTER TABLE "checkouts" ALTER COLUMN "expires_at" SET NOT NULL;

-- CreateIndex
CREATE INDEX "checkouts_expires_at_idx" ON "checkouts"("expires_at");
