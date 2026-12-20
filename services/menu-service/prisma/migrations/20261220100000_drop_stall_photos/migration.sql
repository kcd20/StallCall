-- Stalls no longer have a storefront photo: the apps show their dishes' photos instead.
ALTER TABLE "menu"."stalls" DROP COLUMN "image_url";
