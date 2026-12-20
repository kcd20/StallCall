import { describe, expect, it } from 'vitest';
import { menuPreview } from './menu-preview.js';

const dish = (name: string, priceCents: number, imageUrl: string | null = null) => ({
  name,
  priceCents,
  imageUrl,
});

describe('menuPreview', () => {
  it('keeps the first 3 dishes, and the cheapest price of all of them', () => {
    const preview = menuPreview([
      dish('Half Chicken', 1800, '/images/dishes/half-chicken.jpg'),
      dish('Oyster Sauce Kailan', 500),
      dish('Roasted Chicken Rice', 550),
      dish('Steamed Chicken Rice', 450),
    ]);

    expect(preview).toEqual({
      previewDishes: [
        { name: 'Half Chicken', imageUrl: '/images/dishes/half-chicken.jpg' },
        { name: 'Oyster Sauce Kailan', imageUrl: null },
        { name: 'Roasted Chicken Rice', imageUrl: null },
      ],
      fromPriceCents: 450,
      // No photo picked: the first preview dish with one.
      photoUrl: '/images/dishes/half-chicken.jpg',
    });
  });

  it('is empty, with no price, when nothing can be ordered', () => {
    expect(menuPreview([])).toEqual({ previewDishes: [], fromPriceCents: null, photoUrl: null });
  });

  it("uses the stall's picked photo, even when nothing else has one", async () => {
    expect(menuPreview([], '/images/dishes/kopi.jpg').photoUrl).toBe('/images/dishes/kopi.jpg');
  });
});
