-- A photo of the stall front, like dishes have.
ALTER TABLE "menu"."stalls" ADD COLUMN "image_url" TEXT;

-- Give the demo stalls their photos where they already exist (the seed sets
-- them on a fresh database). Matched by hawker centre and stall number, so
-- stall ids, and every order and tablet that refers to them, stay the same.
UPDATE "menu"."stalls" AS s
SET "image_url" = p.image_url
FROM (VALUES
  ('#01-05', '/images/stalls/ah-kow-chicken-rice.jpg'),
  ('#01-17', '/images/stalls/lim-brothers-char-kway-teow.jpg'),
  ('#01-42', '/images/stalls/katong-corner-laksa.jpg'),
  ('#01-88', '/images/stalls/kopi-kaki-drinks.jpg')
) AS p(stall_number, image_url)
WHERE s."hawker_centre" = 'Maxwell Food Centre'
  AND s."stall_number" = p.stall_number
  AND s."image_url" IS NULL;
