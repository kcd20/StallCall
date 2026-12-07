// Sample data for tests, shaped like real API responses.
import type { Stall } from './api.ts';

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
    ...overrides,
  };
}

export const laksaStall = () =>
  makeStall({ id: LAKSA_STALL_ID, name: 'Katong Laksa', stallNumber: '#01-42', cuisine: 'Laksa' });
