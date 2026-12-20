// Sample data for tests, shaped like real API responses.
import type { Dish, Order, StallDetail } from './api.ts';

export const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
export const LAKSA_STALL_ID = '6f1c2a4e-0000-4000-8000-000000000002';

export function makeDish(overrides: Partial<Dish> = {}): Dish {
  return {
    id: crypto.randomUUID(),
    name: 'Steamed Chicken Rice',
    description: '',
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
    dishes: [],
    ...overrides,
  };
}

export const laksaStall = () =>
  makeStall({ id: LAKSA_STALL_ID, name: 'Katong Laksa', stallNumber: '#01-42', cuisine: 'Laksa' });

export function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: crypto.randomUUID(),
    checkoutId: null,
    orderNumber: 'A001',
    stallId: STALL_ID,
    customerName: 'Mei Ling',
    status: 'RECEIVED',
    totalCents: 1400,
    refund: null,
    createdAt: '2026-12-07T04:10:00.000Z',
    updatedAt: '2026-12-07T04:10:00.000Z',
    items: [
      {
        id: crypto.randomUUID(),
        dishId: 'dish-rice',
        dishName: 'Steamed Chicken Rice',
        unitPriceCents: 450,
        quantity: 2,
        notes: 'less rice',
      },
      {
        id: crypto.randomUUID(),
        dishId: 'dish-kailan',
        dishName: 'Oyster Sauce Kailan',
        unitPriceCents: 500,
        quantity: 1,
        notes: '',
      },
    ],
    ...overrides,
  };
}
