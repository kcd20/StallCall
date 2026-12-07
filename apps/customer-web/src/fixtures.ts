// Sample data for tests, shaped like real API responses.
import type { Dish, StallDetail } from './api.ts';

export const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';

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
