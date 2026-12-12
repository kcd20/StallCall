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
  // Brings names and prices up to date with the menu as it is now.
  | { type: 'reprice'; dishes: readonly CurrentDish[] }
  | { type: 'clear' };

// A dish as menu-service has it now, for 'reprice'.
export type CurrentDish = Pick<Dish, 'id' | 'name' | 'priceCents'>;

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

    case 'reprice':
      return reprice(cart, action.dishes);

    case 'clear':
      return emptyCart;
  }
}

// Each item takes the name and price its dish has now. Dishes not in `dishes`
// keep what they had. The same cart comes back when nothing changed, so
// nothing re-renders or is saved again.
function reprice(cart: Cart, dishes: readonly CurrentDish[]): Cart {
  const current = new Map(dishes.map((dish) => [dish.id, dish]));
  let changed = false;
  const items = cart.items.map((item) => {
    const dish = current.get(item.dishId);
    if (!dish || (dish.name === item.dishName && dish.priceCents === item.unitPriceCents)) {
      return item;
    }
    changed = true;
    return { ...item, dishName: dish.name, unitPriceCents: dish.priceCents };
  });
  return changed ? { items } : cart;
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

// The cart's dishes that their stall's menu no longer offers: removed, or
// not available right now. A stall missing from `menus` (not loaded yet)
// is taken to offer everything still.
export function unavailableItems(
  cart: Cart,
  menus: readonly { id: string; dishes: readonly Pick<Dish, 'id' | 'isAvailable'>[] }[],
): CartItem[] {
  const menuOf = new Map(menus.map((menu) => [menu.id, menu.dishes]));
  return cart.items.filter((item) => {
    const dishes = menuOf.get(item.stallId);
    if (!dishes) return false;
    return !dishes.find((dish) => dish.id === item.dishId)?.isAvailable;
  });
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
