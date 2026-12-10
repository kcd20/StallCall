// Sample data for tests, shaped like real API responses.
import type { Order, Stall } from './api.ts';

export const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
export const LAKSA_STALL_ID = '6f1c2a4e-0000-4000-8000-000000000002';

export function makeStall(overrides: Partial<Stall> = {}): Stall {
  return {
    id: STALL_ID,
    name: 'Ah Kow Chicken Rice',
    stallNumber: '#01-05',
    hawkerCentre: 'Maxwell Food Centre',
    cuisine: 'Chicken Rice',
    isOpen: true,
    avgPrepMinutes: 5,
    imageUrl: null,
    pausedUntil: null,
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
