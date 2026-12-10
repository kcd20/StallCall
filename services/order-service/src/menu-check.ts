import { calculateTotalCents } from './pricing.js';
import type { CreateCheckoutBody, MenuServiceStall } from './schemas.js';

// Turns what the customer asked for into priced orders, using the menu as
// menu-service has it right now: its names and prices, never the client's.
// Pure (the caller fetches the stalls), so every rule can be unit-tested.

export interface PricedItem {
  dishId: string;
  dishName: string; // copied now, so later menu changes never alter this order
  unitPriceCents: number;
  quantity: number;
  notes: string;
}

export interface PricedOrder {
  stallId: string;
  items: PricedItem[];
  totalCents: number;
}

export type MenuCheck =
  | { ok: true; orders: PricedOrder[] }
  // Something changed since the customer loaded the menu.
  | { ok: false; message: string };

export function priceOrders(
  orders: CreateCheckoutBody['orders'],
  // Each stall in the checkout, as menu-service returned it (null: not found).
  stalls: ReadonlyMap<string, MenuServiceStall | null>,
  now = Date.now(),
): MenuCheck {
  const priced: PricedOrder[] = [];
  for (const order of orders) {
    const stall = stalls.get(order.stallId);
    if (!stall) return { ok: false, message: 'A stall in this order no longer exists' };
    if (!stall.isOpen) return { ok: false, message: `${stall.name} is closed` };
    // Too busy for now: the stall paused new orders from its tablet.
    if (stall.pausedUntil && Date.parse(stall.pausedUntil) > now) {
      return { ok: false, message: `${stall.name} has paused new orders for a few minutes` };
    }

    const items: PricedItem[] = [];
    for (const { dishId, quantity, notes } of order.items) {
      const dish = stall.dishes.find((d) => d.id === dishId);
      if (!dish) {
        return { ok: false, message: `A dish from ${stall.name} is no longer on the menu` };
      }
      if (!dish.isAvailable) return { ok: false, message: `${dish.name} is no longer available` };
      items.push({ dishId, dishName: dish.name, unitPriceCents: dish.priceCents, quantity, notes });
    }
    priced.push({ stallId: order.stallId, items, totalCents: calculateTotalCents(items) });
  }
  return { ok: true, orders: priced };
}
