import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import type { MenuStore, StallSummary } from './menu-store.js';

const chickenRice: StallSummary = {
  id: '6f1c2a4e-0000-4000-8000-000000000001',
  name: 'Ah Kow Hainanese Chicken Rice',
  stallNumber: '#01-05',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Chinese',
  isOpen: true,
  avgPrepMinutes: 6,
};

const laksa: StallSummary = {
  id: '6f1c2a4e-0000-4000-8000-000000000002',
  name: 'Katong Corner Laksa',
  stallNumber: '#01-42',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Peranakan',
  isOpen: false,
  avgPrepMinutes: 9,
};

// An in-memory stand-in for Postgres: same interface, fixed data.
function fakeStore(stalls: StallSummary[]): MenuStore {
  return { listStalls: async () => stalls };
}

describe('GET /health', () => {
  const app = buildApp({ store: fakeStore([]) });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'menu-service' });
  });
});

describe('GET /stalls', () => {
  it('returns every stall from the store', async () => {
    const app = buildApp({ store: fakeStore([chickenRice, laksa]) });

    const res = await app.inject({ method: 'GET', url: '/stalls' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ stalls: [chickenRice, laksa] });
    await app.close();
  });

  it('returns an empty list when there are no stalls', async () => {
    const app = buildApp({ store: fakeStore([]) });

    const res = await app.inject({ method: 'GET', url: '/stalls' });

    expect(res.json()).toEqual({ stalls: [] });
    await app.close();
  });
});
