import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { formatOrderNumber } from './order-number.js';
import type { OrderStore } from './order-store.js';
import type { Order } from './schemas.js';

// An in-memory stand-in for Postgres: same interface, orders in an array.
function fakeStore(): OrderStore {
  const orders: Order[] = [];

  return {
    createOrder: async ({ items, ...order }) => {
      const now = new Date().toISOString();
      const created: Order = {
        ...order,
        id: crypto.randomUUID(),
        orderNumber: formatOrderNumber(orders.length + 1),
        status: 'PENDING_PAYMENT',
        createdAt: now,
        updatedAt: now,
        items: items.map((item) => ({ id: crypto.randomUUID(), ...item })),
      };
      orders.push(created);
      return created;
    },
    getOrder: async (id) => orders.find((order) => order.id === id) ?? null,
  };
}

const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
const UNKNOWN_ID = '6f1c2a4e-0000-4000-8000-000000000999';

const validOrder = {
  stallId: STALL_ID,
  customerName: 'Mei Ling',
  items: [
    {
      dishId: '6f1c2a4e-0000-4000-8000-0000000000a1',
      dishName: 'Steamed Chicken Rice',
      unitPriceCents: 450,
      quantity: 2,
      notes: 'less rice',
    },
    {
      dishId: '6f1c2a4e-0000-4000-8000-0000000000a2',
      dishName: 'Barley Water',
      unitPriceCents: 180,
      quantity: 1,
    },
  ],
};

describe('GET /health', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'order-service' });
  });
});

describe('POST /orders', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('creates a PENDING_PAYMENT order with a server-calculated total', async () => {
    const res = await app.inject({ method: 'POST', url: '/orders', payload: validOrder });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      orderNumber: 'A001',
      stallId: STALL_ID,
      customerName: 'Mei Ling',
      status: 'PENDING_PAYMENT',
      totalCents: 1080, // 2 × 450 + 1 × 180
    });
    expect(res.json().items).toHaveLength(2);
  });

  it('fills in empty notes when none are given', async () => {
    const res = await app.inject({ method: 'POST', url: '/orders', payload: validOrder });

    const drink = res.json().items.find((i: { dishName: string }) => i.dishName === 'Barley Water');
    expect(drink.notes).toBe('');
  });

  it('ignores a total sent by the client', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: { ...validOrder, totalCents: 1 },
    });

    expect(res.json().totalCents).toBe(1080);
  });

  it('ignores a status sent by the client', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: { ...validOrder, status: 'READY' },
    });

    expect(res.json().status).toBe('PENDING_PAYMENT');
  });

  const item = validOrder.items[0]!;
  it.each([
    ['no items', { ...validOrder, items: [] }],
    ['a blank customer name', { ...validOrder, customerName: '  ' }],
    ['a stallId that is not a UUID', { ...validOrder, stallId: 'stall-1' }],
    ['a quantity of 0', { ...validOrder, items: [{ ...item, quantity: 0 }] }],
    ['a price in dollars', { ...validOrder, items: [{ ...item, unitPriceCents: 4.5 }] }],
    ['a negative price', { ...validOrder, items: [{ ...item, unitPriceCents: -450 }] }],
  ])('returns 400 for %s', async (_label, payload) => {
    const res = await app.inject({ method: 'POST', url: '/orders', payload });

    expect(res.statusCode).toBe(400);
  });
});

describe('GET /orders/:id', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('returns an order that was created', async () => {
    const created = await app.inject({ method: 'POST', url: '/orders', payload: validOrder });

    const res = await app.inject({ method: 'GET', url: `/orders/${created.json().id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(created.json());
  });

  it('returns 404 for an unknown order', async () => {
    const res = await app.inject({ method: 'GET', url: `/orders/${UNKNOWN_ID}` });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ message: 'Order not found' });
  });

  it('returns 400 when the id is not a UUID', async () => {
    const res = await app.inject({ method: 'GET', url: '/orders/A001' });

    expect(res.statusCode).toBe(400);
  });
});

describe('API docs', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('serves an OpenAPI description of every route', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toEqual(
      expect.arrayContaining(['/health', '/orders', '/orders/{id}']),
    );
  });
});
