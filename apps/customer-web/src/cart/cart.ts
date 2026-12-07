import type { Dish } from '../api.ts';

// What the customer is about to order. It can hold dishes from several
// stalls: checkout turns it into one order per stall, paid for together.
export interface CartItem {
  stallId: string;
  dishId: string;
  dishName: string;
  unitPriceCents: number;
  quantity: number;
}

export interface Cart {
  items: CartItem[]; // in the order they were first added
}

export const emptyCart: Cart = { items: [] };

// order-service refuses more than 20 of one dish in an order.
export const MAX_QUANTITY = 20;

// order-service refuses a checkout with more than 10 stalls.
export const MAX_STALLS = 10;

export type CartAction =
  | { type: 'add'; stallId: string; dish: Dish }
  | { type: 'increase'; dishId: string }
  | { type: 'decrease'; dishId: string } // removes the dish at 0
  | { type: 'clear' };

// Works out the next cart from the current one; never changes `cart` itself.
export function cartReducer(cart: Cart, action: CartAction): Cart {
  switch (action.type) {
    case 'add': {
      const { stallId, dish } = action;
      if (quantityOf(cart, dish.id) > 0) return changeQuantity(cart, dish.id, +1);
      if (!canAddFrom(cart, stallId)) return cart;
      const added: CartItem = {
        stallId,
        dishId: dish.id,
        dishName: dish.name,
        unitPriceCents: dish.priceCents,
        quantity: 1,
      };
      return { items: [...cart.items, added] };
    }

    case 'increase':
      return changeQuantity(cart, action.dishId, +1);

    case 'decrease':
      return changeQuantity(cart, action.dishId, -1);

    case 'clear':
      return emptyCart;
  }
}

function changeQuantity(cart: Cart, dishId: string, by: number): Cart {
  const items = cart.items
    .map((item) =>
      item.dishId === dishId
        ? { ...item, quantity: Math.min(item.quantity + by, MAX_QUANTITY) }
        : item,
    )
    .filter((item) => item.quantity > 0);
  return { items };
}

// False once the cart already has MAX_STALLS other stalls in it.
export function canAddFrom(cart: Cart, stallId: string): boolean {
  const stalls = stallIds(cart);
  return stalls.includes(stallId) || stalls.length < MAX_STALLS;
}

export function itemCount(cart: Cart): number {
  return cart.items.reduce((sum, item) => sum + item.quantity, 0);
}

// The cart's own estimate for display. order-service works out the real
// totals when the checkout is placed.
export function totalCents(items: readonly CartItem[]): number {
  return items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
}

export function quantityOf(cart: Cart, dishId: string): number {
  return cart.items.find((item) => item.dishId === dishId)?.quantity ?? 0;
}

// Each stall in the cart once, in the order they were first added to.
export function stallIds(cart: Cart): string[] {
  return [...new Set(cart.items.map((item) => item.stallId))];
}

// The cart split into one group per stall: what each stall's order will hold.
export function byStall(cart: Cart): { stallId: string; items: CartItem[] }[] {
  return stallIds(cart).map((stallId) => ({
    stallId,
    items: cart.items.filter((item) => item.stallId === stallId),
  }));
}
