import { canAddFrom, emptyCart, MAX_QUANTITY, type Cart, type CartItem } from './cart.ts';

// The cart, saved on the device so closing the app halfway through choosing
// dishes doesn't empty it. Kept in localStorage for a few hours: an older
// cart would carry old prices, so it starts empty instead.

const STORAGE_KEY = 'stallcall.cart';
export const KEEP_CART_FOR_MS = 3 * 60 * 60_000;

interface SavedCart {
  savedAt: number; // ms since 1970, this device's clock
  items: unknown;
}

// The saved cart, or an empty one if there is none, it's too old, or it
// doesn't look right.
export function loadCart(now = Date.now()): Cart {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as SavedCart | null;
    if (!saved || typeof saved.savedAt !== 'number' || now - saved.savedAt >= KEEP_CART_FOR_MS) {
      return emptyCart;
    }
    if (!Array.isArray(saved.items)) return emptyCart;
    // Keep only items that make sense, within the same limits as adding them.
    let cart: Cart = emptyCart;
    for (const item of saved.items) {
      if (isCartItem(item) && canAddFrom(cart, item.stallId)) {
        cart = { items: [...cart.items, item] };
      }
    }
    return cart;
  } catch {
    return emptyCart;
  }
}

export function saveCart(cart: Cart, now = Date.now()): void {
  try {
    if (cart.items.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify({ savedAt: now, items: cart.items }));
  } catch {
    // Storage is full or blocked: the cart just isn't kept between visits.
  }
}

function isCartItem(value: unknown): value is CartItem {
  const item = value as Partial<CartItem> | null;
  return (
    typeof item?.stallId === 'string' &&
    typeof item.dishId === 'string' &&
    typeof item.dishName === 'string' &&
    Number.isInteger(item.unitPriceCents) &&
    item.unitPriceCents! > 0 &&
    Number.isInteger(item.quantity) &&
    item.quantity! >= 1 &&
    item.quantity! <= MAX_QUANTITY
  );
}
