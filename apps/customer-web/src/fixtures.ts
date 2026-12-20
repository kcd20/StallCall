// Sample data for tests, shaped like real API responses.
import type { Checkout, Dish, Order, Payment, StallDetail } from './api.ts';
import type { Cart } from './cart/cart.ts';

export const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
export const ORDER_ID = '6f1c2a4e-0000-4000-8000-0000000000f1';
export const LAKSA_STALL_ID = '6f1c2a4e-0000-4000-8000-000000000002';
export const CHECKOUT_ID = '6f1c2a4e-0000-4000-8000-0000000000c1';
// A pay-by time far in the future: 5:42 pm, Singapore time.
export const PAY_BY = '2099-01-01T09:42:00.000Z';
export const PAYMENT_ID = '6f1c2a4e-0000-4000-8000-0000000000a1';

export function makeDish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: crypto.randomUUID(),
    name: 'Steamed Chicken Rice',
    description: 'Poached chicken, fragrant rice, chilli and ginger',
    priceCents: 450,
    isAvailable: true,
    imageUrl: null,
    isFeatured: false,
    ...overrides,
  };
}

export function makeStall(overrides: Partial<StallDetail> = {}): StallDetail {
  return {
    id: STALL_ID,
    name: 'Ah Kow Chicken Rice',
    stallNumber: '#01-05',
    hawkerCentre: 'Maxwell Food Centre',
    cuisine: 'Chicken Rice',
    isOpen: true,
    avgPrepMinutes: 5,
    pausedUntil: null,
    photoDishId: null,
    dishes: [
      makeDish({ name: 'Steamed Chicken Rice', priceCents: 450 }),
      makeDish({ name: 'Oyster Sauce Kailan', description: '', priceCents: 500 }),
    ],
    ...overrides,
  };
}

// Two stalls: chicken rice (2 × S$4.50 + 1 × S$5.00 = S$14.00)
// and laksa (1 × S$6.50), S$20.50 in all.
export function makeCart(): Cart {
  return {
    items: [
      {
        stallId: STALL_ID,
        dishId: 'dish-rice',
        dishName: 'Steamed Chicken Rice',
        unitPriceCents: 450,
        quantity: 2,
      },
      {
        stallId: LAKSA_STALL_ID,
        dishId: 'dish-laksa',
        dishName: 'Katong Laksa',
        unitPriceCents: 650,
        quantity: 1,
      },
      {
        stallId: STALL_ID,
        dishId: 'dish-kailan',
        dishName: 'Oyster Sauce Kailan',
        unitPriceCents: 500,
        quantity: 1,
      },
    ],
  };
}

export function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    checkoutId: null,
    orderNumber: 'A001',
    stallId: STALL_ID,
    customerName: 'Mei Ling',
    status: 'RECEIVED',
    totalCents: 1400,
    refund: null,
    createdAt: '2026-12-07T04:12:00.000Z',
    updatedAt: '2026-12-07T04:12:00.000Z',
    items: [
      {
        id: crypto.randomUUID(),
        dishId: 'dish-kailan',
        dishName: 'Oyster Sauce Kailan',
        unitPriceCents: 500,
        quantity: 1,
        notes: '',
      },
      {
        id: crypto.randomUUID(),
        dishId: 'dish-rice',
        dishName: 'Steamed Chicken Rice',
        unitPriceCents: 450,
        quantity: 2,
        notes: '',
      },
    ],
    ...overrides,
  };
}

// Two stalls in one checkout: chicken rice (S$14.00) + laksa (S$6.50) = S$20.50.
export function makeCheckout(
  statuses: [Order['status'], Order['status']] = ['RECEIVED', 'RECEIVED'],
): Checkout {
  const rice = makeOrder({ checkoutId: CHECKOUT_ID, status: statuses[0] });
  const laksa = makeOrder({
    id: '6f1c2a4e-0000-4000-8000-0000000000f2',
    checkoutId: CHECKOUT_ID,
    orderNumber: 'A002',
    stallId: LAKSA_STALL_ID,
    status: statuses[1],
    totalCents: 650,
    items: [
      {
        id: crypto.randomUUID(),
        dishId: 'dish-laksa',
        dishName: 'Katong Laksa',
        unitPriceCents: 650,
        quantity: 1,
        notes: '',
      },
    ],
  });
  return {
    id: CHECKOUT_ID,
    totalCents: 2050,
    createdAt: '2026-12-07T04:12:00.000Z',
    expiresAt: PAY_BY,
    expiredAt: null,
    orders: [rice, laksa],
  };
}

// A payment for makeCheckout()'s S$20.50.
export function makePayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: PAYMENT_ID,
    checkoutId: CHECKOUT_ID,
    provider: 'mock',
    amountCents: 2050,
    currency: 'SGD',
    status: 'PENDING',
    failureReason: null,
    expiresAt: PAY_BY,
    createdAt: '2026-12-07T04:12:01.000Z',
    updatedAt: '2026-12-07T04:12:01.000Z',
    ...overrides,
  };
}
