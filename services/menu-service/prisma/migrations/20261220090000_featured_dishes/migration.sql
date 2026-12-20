-- A stall picks up to 3 dishes to show first on the customers' stall list.
ALTER TABLE "menu"."dishes" ADD COLUMN "is_featured" BOOLEAN NOT NULL DEFAULT false;

-- Feature the demo stalls' signature dishes where they already exist (the seed
-- sets them on a fresh database). Matched by stall and dish name, so ids stay
-- the same.
UPDATE "menu"."dishes" AS d
SET "is_featured" = true
FROM "menu"."stalls" AS s, (VALUES
  ('#01-05', 'Steamed Chicken Rice'),
  ('#01-05', 'Roasted Chicken Rice'),
  ('#01-17', 'Char Kway Teow (Small)'),
  ('#01-17', 'Fried Carrot Cake (Black)'),
  ('#01-42', 'Laksa'),
  ('#01-42', 'Mee Siam'),
  ('#01-88', 'Kopi'),
  ('#01-88', 'Fresh Sugarcane Juice')
) AS f(stall_number, dish_name)
WHERE d."stall_id" = s."id"
  AND s."hawker_centre" = 'Maxwell Food Centre'
  AND s."stall_number" = f.stall_number
  AND d."name" = f.dish_name;
