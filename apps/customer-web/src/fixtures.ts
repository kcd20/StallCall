// Sample data for tests, shaped like real API responses.
import type { Dish, Order, StallDetail } from './api.ts';
import type { Cart } from './cart/cart.ts';

export const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
export const ORDER_ID = '6f1c2a4e-0000-4000-8000-0000000000f1';

export function makeDish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: crypto.randomUUID(),
    name: 'Steamed Chicken Rice',
    description: 'Poached chicken, fragrant rice, chilli and ginger',
    priceCents: 450,
    isAvailable: true,
    imageUrl: null,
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
    dishes: [
      makeDish({ name: 'Steamed Chicken Rice', priceCents: 450 }),
      makeDish({ name: 'Oyster Sauce Kailan', description: '', priceCents: 500 }),
    ],
    ...overrides,
  };
}

// 2 × Steamed Chicken Rice (S$4.50) + 1 × Oyster Sauce Kailan (S$5.00) = S$14.00
export function makeCart(): Cart {
  return {
    stallId: STALL_ID,
    items: [
      { dishId: 'dish-rice', dishName: 'Steamed Chicken Rice', unitPriceCents: 450, quantity: 2 },
      { dishId: 'dish-kailan', dishName: 'Oyster Sauce Kailan', unitPriceCents: 500, quantity: 1 },
    ],
  };
}

export function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    orderNumber: 'A001',
    stallId: STALL_ID,
    customerName: 'Mei Ling',
    status: 'RECEIVED',
    totalCents: 1400,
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
