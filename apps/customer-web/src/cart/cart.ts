import type { Dish } from '../api.ts';

// What the customer is about to order. An order goes to one stall, so the
// cart holds dishes from one stall at a time.
export interface CartItem {
  dishId: string;
  dishName: string;
  unitPriceCents: number;
  quantity: number;
}

export interface Cart {
  stallId: string | null; // null while the cart is empty
  items: CartItem[];
}

export const emptyCart: Cart = { stallId: null, items: [] };

// order-service refuses more than 20 of one dish in an order.
export const MAX_QUANTITY = 20;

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
      // A dish from a different stall starts a new cart.
      // TODO: ask the customer before throwing their other cart away.
      const items = cart.stallId === stallId ? cart.items : [];
      const existing = items.find((item) => item.dishId === dish.id);

      if (existing) {
        if (existing.quantity >= MAX_QUANTITY) return cart;
        return {
          stallId,
          items: items.map((item) =>
            item === existing ? { ...item, quantity: item.quantity + 1 } : item,
          ),
        };
      }
      const added: CartItem = {
        dishId: dish.id,
        dishName: dish.name,
        unitPriceCents: dish.priceCents,
        quantity: 1,
      };
      return { stallId, items: [...items, added] };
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
  return items.length > 0 ? { ...cart, items } : emptyCart;
}

export function itemCount(cart: Cart): number {
  return cart.items.reduce((sum, item) => sum + item.quantity, 0);
}

// The cart's own estimate for display. order-service works out the real
// total when the order is placed.
export function totalCents(cart: Cart): number {
  return cart.items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
}

export function quantityOf(cart: Cart, dishId: string): number {
  return cart.items.find((item) => item.dishId === dishId)?.quantity ?? 0;
}
