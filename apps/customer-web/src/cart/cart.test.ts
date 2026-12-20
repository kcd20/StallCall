import { describe, expect, it } from 'vitest';
import type { Dish } from '../api.ts';
import {
  byStall,
  canAddFrom,
  cartReducer,
  emptyCart,
  itemCount,
  MAX_QUANTITY,
  MAX_STALLS,
  quantityOf,
  totalCents,
  unavailableItems,
  type Cart,
} from './cart.ts';

const STALL = 'stall-1';
const OTHER_STALL = 'stall-2';

function makeDish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: 'dish-rice',
    name: 'Chicken Rice',
    description: '',
    priceCents: 450,
    isAvailable: true,
    imageUrl: null,
    isFeatured: false,
    ...overrides,
  };
}

const rice = makeDish();
const kailan = makeDish({ id: 'dish-kailan', name: 'Kailan', priceCents: 500 });

function add(cart: Cart, dish: Dish, stallId = STALL): Cart {
  return cartReducer(cart, { type: 'add', stallId, dish });
}

describe('cart', () => {
  it('adds a dish with its name and price', () => {
    const cart = add(emptyCart, rice);

    expect(cart).toEqual({
      items: [
        {
          stallId: STALL,
          dishId: 'dish-rice',
          dishName: 'Chicken Rice',
          unitPriceCents: 450,
          quantity: 1,
        },
      ],
    });
  });

  it('counts up when the same dish is added again', () => {
    const cart = add(add(emptyCart, rice), rice);

    expect(cart.items).toHaveLength(1);
    expect(quantityOf(cart, 'dish-rice')).toBe(2);
  });

  it('adds up items and the total across dishes', () => {
    const cart = add(add(add(emptyCart, rice), rice), kailan);

    expect(itemCount(cart)).toBe(3);
    expect(totalCents(cart.items)).toBe(1400); // 2 × 450 + 500
  });

  it('keeps dishes from several stalls, grouped by stall', () => {
    const laksa = makeDish({ id: 'dish-laksa', name: 'Laksa', priceCents: 650 });
    const cart = add(add(add(emptyCart, rice), laksa, OTHER_STALL), kailan);

    expect(itemCount(cart)).toBe(3);
    expect(totalCents(cart.items)).toBe(1600);
    expect(byStall(cart).map((g) => [g.stallId, g.items.map((i) => i.dishId)])).toEqual([
      [STALL, ['dish-rice', 'dish-kailan']],
      [OTHER_STALL, ['dish-laksa']],
    ]);
  });

  it(`takes dishes from at most ${MAX_STALLS} stalls`, () => {
    let cart = emptyCart;
    for (let i = 0; i < MAX_STALLS; i++) {
      cart = add(cart, makeDish({ id: `dish-${i}` }), `stall-${i}`);
    }

    expect(canAddFrom(cart, 'stall-new')).toBe(false);
    expect(add(cart, makeDish({ id: 'dish-new' }), 'stall-new')).toBe(cart);
    // A stall already in the cart can still take more dishes.
    expect(canAddFrom(cart, 'stall-0')).toBe(true);
  });

  it(`stops at ${MAX_QUANTITY} of one dish`, () => {
    let cart = emptyCart;
    for (let i = 0; i < MAX_QUANTITY + 3; i++) cart = add(cart, rice);

    expect(quantityOf(cart, 'dish-rice')).toBe(MAX_QUANTITY);
  });

  it('does not change the cart it was given', () => {
    const before = add(emptyCart, rice);
    const snapshot = structuredClone(before);

    add(before, rice);

    expect(before).toEqual(snapshot);
  });

  it('steps a quantity up and down', () => {
    let cart = add(add(emptyCart, rice), kailan);

    cart = cartReducer(cart, { type: 'increase', dishId: 'dish-rice' });
    cart = cartReducer(cart, { type: 'decrease', dishId: 'dish-kailan' });

    expect(cart.items).toEqual([expect.objectContaining({ dishId: 'dish-rice', quantity: 2 })]);
  });

  it('empties the cart when the last dish goes down to 0', () => {
    const cart = cartReducer(add(emptyCart, rice), { type: 'decrease', dishId: 'dish-rice' });

    expect(cart).toEqual(emptyCart);
  });

  it(`does not step past ${MAX_QUANTITY}`, () => {
    let cart = add(emptyCart, rice);
    for (let i = 0; i < MAX_QUANTITY + 3; i++) {
      cart = cartReducer(cart, { type: 'increase', dishId: 'dish-rice' });
    }

    expect(quantityOf(cart, 'dish-rice')).toBe(MAX_QUANTITY);
  });

  it('clears everything', () => {
    expect(cartReducer(add(emptyCart, rice), { type: 'clear' })).toEqual(emptyCart);
  });

  it('is empty to begin with', () => {
    expect(itemCount(emptyCart)).toBe(0);
    expect(totalCents(emptyCart.items)).toBe(0);
    expect(quantityOf(emptyCart, 'dish-rice')).toBe(0);
  });

  describe('reprice', () => {
    it('takes the name and price each dish has now', () => {
      const cart = add(add(emptyCart, rice), kailan);

      const repriced = cartReducer(cart, {
        type: 'reprice',
        dishes: [{ id: 'dish-rice', name: 'Steamed Chicken Rice', priceCents: 480 }],
      });

      expect(repriced.items[0]).toMatchObject({
        dishName: 'Steamed Chicken Rice',
        unitPriceCents: 480,
        quantity: 1,
      });
      // Not on the menus given: unchanged.
      expect(repriced.items[1]).toEqual(cart.items[1]);
    });

    it('returns the same cart when nothing changed', () => {
      const cart = add(emptyCart, rice);

      const same = cartReducer(cart, {
        type: 'reprice',
        dishes: [{ id: 'dish-rice', name: 'Chicken Rice', priceCents: 450 }],
      });

      expect(same).toBe(cart);
    });
  });

  describe('unavailableItems', () => {
    const cart = add(add(add(emptyCart, rice), kailan), makeDish({ id: 'dish-teh' }), OTHER_STALL);

    it('finds dishes that are sold out or gone from their menu', () => {
      const menus = [{ id: STALL, dishes: [{ id: 'dish-rice', isAvailable: false }] }];

      expect(unavailableItems(cart, menus).map((item) => item.dishId)).toEqual([
        'dish-rice', // sold out
        'dish-kailan', // no longer on the menu
      ]);
    });

    it("trusts the cart for stalls whose menu isn't loaded", () => {
      expect(unavailableItems(cart, [])).toEqual([]);
    });
  });
});
