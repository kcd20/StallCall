import { describe, expect, it } from 'vitest';
import { formatOrderNumber } from './order-number.js';
import { calculateTotalCents } from './pricing.js';

describe('formatOrderNumber', () => {
  it.each([
    [1, 'A001'],
    [42, 'A042'],
    [999, 'A999'],
    [1000, 'B001'], // next letter, and never "000"
    [1998, 'B999'],
    [25 * 999 + 1, 'Z001'],
    [26 * 999, 'Z999'],
    [26 * 999 + 1, 'A001'], // wraps around after Z999
  ])('turns %i into %s', (value, expected) => {
    expect(formatOrderNumber(value)).toBe(expected);
  });

  it.each([0, -1, 1.5])('rejects %s', (value) => {
    expect(() => formatOrderNumber(value)).toThrow(RangeError);
  });
});

describe('calculateTotalCents', () => {
  it('adds up price × quantity for every item', () => {
    const items = [
      { unitPriceCents: 450, quantity: 2 }, // 2 × S$4.50
      { unitPriceCents: 180, quantity: 1 }, // 1 × S$1.80
    ];

    expect(calculateTotalCents(items)).toBe(1080); // S$10.80
  });

  it('is 0 for no items', () => {
    expect(calculateTotalCents([])).toBe(0);
  });
});
