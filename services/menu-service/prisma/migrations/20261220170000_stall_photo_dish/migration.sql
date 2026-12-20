-- A stall picks one of its dishes' photos as its photo on the customers' stall list.
ALTER TABLE "menu"."stalls" ADD COLUMN "photo_dish_id" UUID;

-- One stall photo per dish, and the photo clears when its dish goes.
CREATE UNIQUE INDEX "stalls_photo_dish_id_key" ON "menu"."stalls"("photo_dish_id");

ALTER TABLE "menu"."stalls" ADD CONSTRAINT "stalls_photo_dish_id_fkey" FOREIGN KEY ("photo_dish_id") REFERENCES "menu"."dishes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Give the demo stalls their signature dish's photo where they already exist
-- (the seed sets it on a fresh database).
UPDATE "menu"."stalls" AS s
SET "photo_dish_id" = d."id"
FROM "menu"."dishes" AS d, (VALUES
  ('#01-05', 'Steamed Chicken Rice'),
  ('#01-17', 'Char Kway Teow (Small)'),
  ('#01-42', 'Laksa'),
  ('#01-88', 'Kopi')
) AS p(stall_number, dish_name)
WHERE d."stall_id" = s."id"
  AND s."hawker_centre" = 'Maxwell Food Centre'
  AND s."stall_number" = p.stall_number
  AND d."name" = p.dish_name;
