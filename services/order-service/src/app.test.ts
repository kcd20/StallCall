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
    listStallOrders: async (stallId, status) =>
      orders
        .filter((order) => order.stallId === stallId && (!status || order.status === status))
        .reverse(), // newest first: later orders were pushed later
    updateStatus: async (id, from, to) => {
      const order = orders.find((o) => o.id === id);
      if (!order || order.status !== from) return null; // same rule as the real store
      order.status = to;
      return { ...order };
    },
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

// Helpers for the status tests below.
type App = ReturnType<typeof buildApp>;

async function placeOrder(app: App, overrides: Partial<typeof validOrder> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/orders',
    payload: { ...validOrder, ...overrides },
  });
  return res.json() as Order;
}

function setStatus(app: App, id: string, status: string) {
  return app.inject({ method: 'PATCH', url: `/orders/${id}/status`, payload: { status } });
}

describe('GET /stalls/:stallId/orders', () => {
  const OTHER_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it("lists only that stall's orders, newest first", async () => {
    const first = await placeOrder(app);
    await placeOrder(app, { stallId: OTHER_STALL });
    const second = await placeOrder(app);

    const res = await app.inject({ method: 'GET', url: `/stalls/${STALL_ID}/orders` });

    expect(res.statusCode).toBe(200);
    expect(res.json().orders.map((o: Order) => o.id)).toEqual([second.id, first.id]);
  });

  it('filters by status', async () => {
    const received = await placeOrder(app);
    await setStatus(app, received.id, 'RECEIVED');

    const res = await app.inject({
      method: 'GET',
      url: `/stalls/${STALL_ID}/orders?status=RECEIVED`,
    });

    expect(res.json().orders.map((o: Order) => o.id)).toEqual([received.id]);
  });

  it('returns 400 for a status that does not exist', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/stalls/${STALL_ID}/orders?status=COOKING`,
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('PATCH /orders/:id/status', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('walks an order through its whole happy path', async () => {
    const order = await placeOrder(app);

    for (const status of ['RECEIVED', 'PREPARING', 'READY', 'COLLECTED']) {
      const res = await setStatus(app, order.id, status);
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe(status);
    }
  });

  it('returns 409 with a clear message for a jump the state machine forbids', async () => {
    const order = await placeOrder(app);
    await setStatus(app, order.id, 'RECEIVED');

    const res = await setStatus(app, order.id, 'READY'); // skips PREPARING

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      statusCode: 409,
      error: 'Conflict',
      message: 'Cannot move an order from RECEIVED to READY; allowed next: PREPARING, CANCELLED',
    });
  });

  it('leaves the order unchanged after a 409', async () => {
    const order = await placeOrder(app);

    await setStatus(app, order.id, 'COLLECTED');

    const after = await app.inject({ method: 'GET', url: `/orders/${order.id}` });
    expect(after.json().status).toBe('PENDING_PAYMENT');
  });

  it('returns 404 for an unknown order', async () => {
    const res = await setStatus(app, UNKNOWN_ID, 'RECEIVED');

    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['a status that does not exist', { status: 'COOKING' }],
    ['no status', {}],
  ])('returns 400 for %s', async (_label, payload) => {
    const order = await placeOrder(app);

    const res = await app.inject({
      method: 'PATCH',
      url: `/orders/${order.id}/status`,
      payload,
    });

    expect(res.statusCode).toBe(400);
  });

  it('returns 409 when someone else changed the status first', async () => {
    // A store where another request always "wins" between our read and our
    // write: getOrder still says RECEIVED, but the conditional update fails.
    const store = fakeStore();
    const racingApp = buildApp({
      store: { ...store, updateStatus: async () => null },
    });
    const order = await placeOrder(racingApp);

    const res = await setStatus(racingApp, order.id, 'RECEIVED');

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/changed while updating/);
    await racingApp.close();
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
