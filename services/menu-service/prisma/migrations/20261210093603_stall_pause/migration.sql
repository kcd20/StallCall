-- A stall that is too busy can pause new orders for a while.

-- AlterTable
ALTER TABLE "stalls" ADD COLUMN     "paused_until" TIMESTAMPTZ(3);
