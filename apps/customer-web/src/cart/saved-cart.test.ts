import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Cart, CartItem } from './cart.ts';
import { KEEP_CART_FOR_MS, loadCart, saveCart } from './saved-cart.ts';

const T = Date.parse('2026-12-08T04:00:00.000Z');

function item(overrides: Partial<CartItem> = {}): CartItem {
  return {
    stallId: 'stall-1',
    dishId: 'dish-rice',
    dishName: 'Steamed Chicken Rice',
    unitPriceCents: 450,
    quantity: 2,
    ...overrides,
  };
}

const cart: Cart = { items: [item(), item({ stallId: 'stall-2', dishId: 'dish-laksa' })] };
const store = (value: unknown) =>
  localStorage.setItem('stallcall.cart', typeof value === 'string' ? value : JSON.stringify(value));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('saved cart', () => {
  it('gives back the cart it saved', () => {
    saveCart(cart, T);

    expect(loadCart(T + 60_000)).toEqual(cart);
  });

  it('starts empty when nothing was saved', () => {
    expect(loadCart(T)).toEqual({ items: [] });
  });

  it('forgets an emptied cart', () => {
    saveCart(cart, T);
    saveCart({ items: [] }, T);

    expect(localStorage.getItem('stallcall.cart')).toBeNull();
  });

  it('drops a cart saved 3 hours ago or more: its prices may be out of date', () => {
    saveCart(cart, T);

    expect(loadCart(T + KEEP_CART_FOR_MS - 1)).toEqual(cart);
    expect(loadCart(T + KEEP_CART_FOR_MS)).toEqual({ items: [] });
  });

  it('keeps only items that make sense', () => {
    store({
      savedAt: T,
      items: [
        item(),
        item({ quantity: 0 }),
        item({ quantity: 21 }),
        item({ unitPriceCents: 4.5 }),
        { dishId: 'no-stall' },
        'junk',
      ],
    });

    expect(loadCart(T)).toEqual({ items: [item()] });
  });

  it('keeps no more stalls than an order allows', () => {
    const items = Array.from({ length: 12 }, (_, i) =>
      item({ stallId: `stall-${i}`, dishId: `dish-${i}` }),
    );
    store({ savedAt: T, items });

    expect(loadCart(T).items).toHaveLength(10);
  });

  it('starts empty, rather than breaking, when storage holds something odd', () => {
    for (const odd of ['{not json', '[]', '{"savedAt":"yesterday","items":[]}', '{"savedAt":1}']) {
      store(odd);
      expect(loadCart(T)).toEqual({ items: [] });
    }
  });

  it('carries on when storage refuses to save (e.g. private browsing)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });

    expect(() => saveCart(cart, T)).not.toThrow();
  });
});
