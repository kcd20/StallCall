import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import type { MenuStore } from './menu-store.js';
import type { StallDetail } from './schemas.js';

const chickenRice: StallDetail = {
  id: '6f1c2a4e-0000-4000-8000-000000000001',
  name: 'Ah Kow Hainanese Chicken Rice',
  stallNumber: '#01-05',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Chicken Rice',
  isOpen: true,
  avgPrepMinutes: 5,
  dishes: [
    {
      id: '6f1c2a4e-0000-4000-8000-0000000000a1',
      name: 'Steamed Chicken Rice',
      description: 'Poached chicken on fragrant rice',
      priceCents: 450,
      isAvailable: true,
      imageUrl: null,
    },
  ],
};

const laksa: StallDetail = {
  id: '6f1c2a4e-0000-4000-8000-000000000002',
  name: 'Katong Corner Laksa',
  stallNumber: '#01-42',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Laksa',
  isOpen: false,
  avgPrepMinutes: 7,
  dishes: [],
};

// An in-memory stand-in for Postgres: same interface, fixed data.
function fakeStore(stalls: StallDetail[]): MenuStore {
  return {
    // The list endpoint returns stalls without their dishes.
    listStalls: async () => stalls.map(({ dishes, ...summary }) => summary),
    getStall: async (id) => stalls.find((stall) => stall.id === id) ?? null,
  };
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
  it('returns every stall from the store, without dishes', async () => {
    const app = buildApp({ store: fakeStore([chickenRice, laksa]) });

    const res = await app.inject({ method: 'GET', url: '/stalls' });

    expect(res.statusCode).toBe(200);
    const { stalls } = res.json();
    expect(stalls.map((s: { name: string }) => s.name)).toEqual([chickenRice.name, laksa.name]);
    expect(stalls[0]).not.toHaveProperty('dishes');
    await app.close();
  });

  it('returns an empty list when there are no stalls', async () => {
    const app = buildApp({ store: fakeStore([]) });

    const res = await app.inject({ method: 'GET', url: '/stalls' });

    expect(res.json()).toEqual({ stalls: [] });
    await app.close();
  });
});

describe('GET /stalls/:id', () => {
  const app = buildApp({ store: fakeStore([chickenRice, laksa]) });
  afterAll(() => app.close());

  it('returns the stall with its dishes', async () => {
    const res = await app.inject({ method: 'GET', url: `/stalls/${chickenRice.id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(chickenRice);
  });

  it('returns 404 for an unknown stall', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/stalls/6f1c2a4e-0000-4000-8000-000000000999',
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Not Found', message: 'Stall not found' });
  });

  it('returns 400 when the id is not a UUID', async () => {
    const res = await app.inject({ method: 'GET', url: '/stalls/not-a-uuid' });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'Bad Request' });
  });
});

describe('API docs', () => {
  const app = buildApp({ store: fakeStore([]) });
  afterAll(() => app.close());

  it('serves an OpenAPI description of every route', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/health', '/stalls', '/stalls/{id}']),
    );
  });

  it('serves the interactive docs page', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs' });

    expect(res.statusCode).toBeLessThan(400);
  });
});
