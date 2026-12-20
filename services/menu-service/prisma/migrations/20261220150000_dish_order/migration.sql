-- A stall arranges its menu: each dish's place on it, 0 first.
ALTER TABLE "menu"."dishes" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

-- Existing menus keep the order customers already see: by name.
UPDATE "menu"."dishes" AS d
SET "position" = ranked.position
FROM (
  SELECT "id", (ROW_NUMBER() OVER (PARTITION BY "stall_id" ORDER BY "name") - 1)::INTEGER AS position
  FROM "menu"."dishes"
) AS ranked
WHERE d."id" = ranked."id";
