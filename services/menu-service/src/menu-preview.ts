import type { StallListItem } from './schemas.js';

// The stall list's taste of a menu, from the dishes that can be ordered now,
// already sorted by name.
export function menuPreview(
  dishes: { name: string; imageUrl: string | null; priceCents: number }[],
): Pick<StallListItem, 'previewDishes' | 'fromPriceCents'> {
  return {
    previewDishes: dishes.slice(0, 3).map(({ name, imageUrl }) => ({ name, imageUrl })),
    fromPriceCents: dishes.length ? Math.min(...dishes.map((dish) => dish.priceCents)) : null,
  };
}
