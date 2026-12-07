import { describe, expect, it } from 'vitest';
import { formatPrice } from './money.ts';

describe('formatPrice', () => {
  it.each([
    [450, 'S$4.50'],
    [500, 'S$5.00'],
    [80, 'S$0.80'],
    [0, 'S$0.00'],
    [123456, 'S$1234.56'],
  ])('shows %i cents as %s', (cents, expected) => {
    expect(formatPrice(cents)).toBe(expected);
  });
});
