import type { StallListItem } from './schemas.js';

// The stall list's taste of a menu, from the dishes that can be ordered now,
// already in preview order (featured first). pickedPhoto: the photo of the
// dish the stall picked as its photo, if any; shown even while that dish is
// sold out, as it stands for the stall.
export function menuPreview(
  dishes: { name: string; imageUrl: string | null; priceCents: number }[],
  pickedPhoto: string | null = null,
): Pick<StallListItem, 'previewDishes' | 'fromPriceCents' | 'photoUrl'> {
  const previewDishes = dishes.slice(0, 3).map(({ name, imageUrl }) => ({ name, imageUrl }));
  return {
    previewDishes,
    fromPriceCents: dishes.length ? Math.min(...dishes.map((dish) => dish.priceCents)) : null,
    photoUrl: pickedPhoto ?? previewDishes.find((dish) => dish.imageUrl)?.imageUrl ?? null,
  };
}
