import { describe, expect, it } from 'vitest';
import type { Dish } from '../api.ts';
import {
  cartReducer,
  emptyCart,
  itemCount,
  MAX_QUANTITY,
  quantityOf,
  totalCents,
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
      stallId: STALL,
      items: [{ dishId: 'dish-rice', dishName: 'Chicken Rice', unitPriceCents: 450, quantity: 1 }],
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
    expect(totalCents(cart)).toBe(1400); // 2 × 450 + 500
  });

  it('starts a new cart when a dish comes from another stall', () => {
    const cart = add(add(emptyCart, rice), kailan, OTHER_STALL);

    expect(cart.stallId).toBe(OTHER_STALL);
    expect(cart.items.map((item) => item.dishId)).toEqual(['dish-kailan']);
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
    expect(totalCents(emptyCart)).toBe(0);
    expect(quantityOf(emptyCart, 'dish-rice')).toBe(0);
  });
});
