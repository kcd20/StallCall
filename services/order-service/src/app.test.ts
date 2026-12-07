import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { formatOrderNumber } from './order-number.js';
import type { NewOrder, OrderStore } from './order-store.js';
import type { Checkout, Order } from './schemas.js';

// An in-memory stand-in for Postgres: same interface, rows in arrays.
function fakeStore(): OrderStore {
  const orders: Order[] = [];
  const checkouts: Omit<Checkout, 'orders'>[] = [];

  function addOrder({ items, ...order }: NewOrder, checkoutId: string | null): Order {
    const now = new Date().toISOString();
    const created: Order = {
      ...order,
      id: crypto.randomUUID(),
      checkoutId,
      orderNumber: formatOrderNumber(orders.length + 1),
      status: 'PENDING_PAYMENT',
      createdAt: now,
      updatedAt: now,
      items: items.map((item) => ({ id: crypto.randomUUID(), ...item })),
    };
    orders.push(created);
    return created;
  }

  function withOrders(checkout: Omit<Checkout, 'orders'>): Checkout {
    return { ...checkout, orders: orders.filter((o) => o.checkoutId === checkout.id) };
  }

  return {
    createOrder: async (order) => addOrder(order, null),
    createCheckout: async ({ customerName, totalCents, orders: stallOrders }) => {
      const checkout = { id: crypto.randomUUID(), totalCents, createdAt: new Date().toISOString() };
      checkouts.push(checkout);
      for (const order of stallOrders) addOrder({ ...order, customerName }, checkout.id);
      return withOrders(checkout);
    },
    getCheckout: async (id) => {
      const checkout = checkouts.find((c) => c.id === id);
      return checkout ? withOrders(checkout) : null;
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

describe('POST /checkouts', () => {
  const LAKSA_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  // Chicken rice stall: 2 × 450 + 1 × 180 = 1080. Laksa stall: 1 × 650 = 650.
  const validCheckout = {
    customerName: 'Mei Ling',
    orders: [
      { stallId: STALL_ID, items: validOrder.items },
      {
        stallId: LAKSA_STALL,
        items: [
          {
            dishId: '6f1c2a4e-0000-4000-8000-0000000000b1',
            dishName: 'Katong Laksa',
            unitPriceCents: 650,
            quantity: 1,
          },
        ],
      },
    ],
  };

  function checkout(payload: object) {
    return app.inject({ method: 'POST', url: '/checkouts', payload });
  }

  it('creates one PENDING_PAYMENT order per stall and a grand total', async () => {
    const res = await checkout(validCheckout);

    expect(res.statusCode).toBe(201);
    const body = res.json() as Checkout;
    expect(body.totalCents).toBe(1730);
    expect(body.orders).toHaveLength(2);
    expect(body.orders.map((o) => [o.stallId, o.totalCents, o.status])).toEqual([
      [STALL_ID, 1080, 'PENDING_PAYMENT'],
      [LAKSA_STALL, 650, 'PENDING_PAYMENT'],
    ]);
    expect(body.orders.every((o) => o.checkoutId === body.id)).toBe(true);
    expect(body.orders.every((o) => o.customerName === 'Mei Ling')).toBe(true);
    expect(new Set(body.orders.map((o) => o.orderNumber)).size).toBe(2);
  });

  it("puts each order in its own stall's list, linked to the checkout", async () => {
    const body = (await checkout(validCheckout)).json() as Checkout;
    const laksaOrder = body.orders.find((o) => o.stallId === LAKSA_STALL)!;

    const list = await app.inject({ method: 'GET', url: `/stalls/${LAKSA_STALL}/orders` });
    const one = await app.inject({ method: 'GET', url: `/orders/${laksaOrder.id}` });

    expect(list.json().orders.map((o: Order) => o.id)).toContain(laksaOrder.id);
    expect(list.json().orders.every((o: Order) => o.stallId === LAKSA_STALL)).toBe(true);
    expect(one.json().checkoutId).toBe(body.id);
  });

  it('ignores totals sent by the client', async () => {
    const res = await checkout({
      ...validCheckout,
      totalCents: 1,
      orders: validCheckout.orders.map((o) => ({ ...o, totalCents: 1 })),
    });

    expect(res.json().totalCents).toBe(1730);
  });

  const tooManyStalls = Array.from({ length: 11 }, (_, i) => ({
    stallId: `6f1c2a4e-0000-4000-8000-${String(i).padStart(12, '0')}`,
    items: validOrder.items,
  }));

  it.each([
    ['no orders', { ...validCheckout, orders: [] }],
    [
      'the same stall twice',
      { ...validCheckout, orders: [validCheckout.orders[0], validCheckout.orders[0]] },
    ],
    ['a stall with no items', { ...validCheckout, orders: [{ stallId: STALL_ID, items: [] }] }],
    ['more than 10 stalls', { ...validCheckout, orders: tooManyStalls }],
    ['a blank customer name', { ...validCheckout, customerName: ' ' }],
  ])('returns 400 for %s', async (_label, payload) => {
    const res = await checkout(payload);

    expect(res.statusCode).toBe(400);
  });

  it('explains why a stall cannot appear twice', async () => {
    const res = await checkout({
      ...validCheckout,
      orders: [validCheckout.orders[0], validCheckout.orders[0]],
    });

    expect(res.json().message).toMatch(/Each stall may appear only once/);
  });
});

describe('GET /checkouts/:id', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('returns a checkout that was created, with its orders', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/checkouts',
      payload: {
        customerName: 'Mei Ling',
        orders: [{ stallId: STALL_ID, items: validOrder.items }],
      },
    });

    const res = await app.inject({ method: 'GET', url: `/checkouts/${created.json().id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(created.json());
  });

  it('shows status changes made to its orders', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/checkouts',
      payload: {
        customerName: 'Mei Ling',
        orders: [{ stallId: STALL_ID, items: validOrder.items }],
      },
    });
    const orderId = created.json().orders[0].id;
    await setStatus(app, orderId, 'RECEIVED');

    const res = await app.inject({ method: 'GET', url: `/checkouts/${created.json().id}` });

    expect(res.json().orders[0].status).toBe('RECEIVED');
  });

  it('returns 404 for an unknown checkout', async () => {
    const res = await app.inject({ method: 'GET', url: `/checkouts/${UNKNOWN_ID}` });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ message: 'Checkout not found' });
  });
});

describe('API docs', () => {
  const app = buildApp({ store: fakeStore() });
  afterAll(() => app.close());

  it('serves an OpenAPI description of every route', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toEqual(
      expect.arrayContaining([
        '/health',
        '/orders',
        '/orders/{id}',
        '/checkouts',
        '/checkouts/{id}',
      ]),
    );
  });
});
