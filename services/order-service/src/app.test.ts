import { afterAll, describe, expect, it } from 'vitest';
import { OrderStatusChangedSchema, type OrderStatusChanged } from '@stallcall/shared';
import { buildApp } from './app.js';
import type { EventPublisher } from './events.js';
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
    markCheckoutPaid: async (checkoutId) => {
      if (!checkouts.some((c) => c.id === checkoutId)) return null;
      const moved = orders.filter(
        (o) => o.checkoutId === checkoutId && o.status === 'PENDING_PAYMENT',
      );
      for (const order of moved) order.status = 'RECEIVED';
      return moved.map((order) => ({ ...order }));
    },
  };
}

const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
const UNKNOWN_ID = '6f1c2a4e-0000-4000-8000-000000000999';

// Records published events instead of sending them to RabbitMQ.
function fakeEvents(): EventPublisher & { published: OrderStatusChanged[] } {
  const published: OrderStatusChanged[] = [];
  return {
    published,
    publish: async (event) => {
      published.push(event);
    },
  };
}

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
  const app = buildApp({ store: fakeStore(), events: fakeEvents() });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'order-service' });
  });
});

describe('POST /orders', () => {
  const app = buildApp({ store: fakeStore(), events: fakeEvents() });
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
  const app = buildApp({ store: fakeStore(), events: fakeEvents() });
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

// Stands in for a successful payment, which moves an order to RECEIVED
// without going through the API (see payment-consumer.ts).
async function markPaid(store: OrderStore, id: string) {
  await store.updateStatus(id, 'PENDING_PAYMENT', 'RECEIVED');
}

describe('GET /stalls/:stallId/orders', () => {
  const OTHER_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const store = fakeStore();
  const app = buildApp({ store, events: fakeEvents() });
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
    await markPaid(store, received.id);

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
  const store = fakeStore();
  const app = buildApp({ store, events: fakeEvents() });
  afterAll(() => app.close());

  it('walks a paid order through the kitchen to collection', async () => {
    const order = await placeOrder(app);
    await markPaid(store, order.id);

    for (const status of ['PREPARING', 'READY', 'COLLECTED']) {
      const res = await setStatus(app, order.id, status);
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe(status);
    }
  });

  it('refuses to accept an unpaid order by hand', async () => {
    const order = await placeOrder(app);

    const res = await setStatus(app, order.id, 'RECEIVED');

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe(
      'This order is not paid yet; it is received once it is paid for',
    );
    const after = await app.inject({ method: 'GET', url: `/orders/${order.id}` });
    expect(after.json().status).toBe('PENDING_PAYMENT');
  });

  it('still lets an unpaid order be cancelled', async () => {
    const order = await placeOrder(app);

    expect((await setStatus(app, order.id, 'CANCELLED')).json().status).toBe('CANCELLED');
  });

  it('returns 409 with a clear message for a jump the state machine forbids', async () => {
    const order = await placeOrder(app);
    await markPaid(store, order.id);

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
    const res = await setStatus(app, UNKNOWN_ID, 'PREPARING');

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
    // write: getOrder still says PENDING_PAYMENT, but the conditional update fails.
    const store = fakeStore();
    const racingApp = buildApp({
      store: { ...store, updateStatus: async () => null },
      events: fakeEvents(),
    });
    const order = await placeOrder(racingApp);

    const res = await setStatus(racingApp, order.id, 'CANCELLED');

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/changed while updating/);
    await racingApp.close();
  });
});

describe('POST /checkouts', () => {
  const LAKSA_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const app = buildApp({ store: fakeStore(), events: fakeEvents() });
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
  const app = buildApp({ store: fakeStore(), events: fakeEvents() });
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
    await setStatus(app, orderId, 'CANCELLED');

    const res = await app.inject({ method: 'GET', url: `/checkouts/${created.json().id}` });

    expect(res.json().orders[0].status).toBe('CANCELLED');
  });

  it('returns 404 for an unknown checkout', async () => {
    const res = await app.inject({ method: 'GET', url: `/checkouts/${UNKNOWN_ID}` });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ message: 'Checkout not found' });
  });
});

describe('events', () => {
  function setup() {
    const events = fakeEvents();
    const app = buildApp({ store: fakeStore(), events });
    return { app, published: events.published };
  }

  it('announces a placed order as new, valid under the shared schema', async () => {
    const { app, published } = setup();
    const order = await placeOrder(app);

    expect(published).toEqual([
      {
        type: 'OrderStatusChanged',
        eventId: expect.any(String),
        occurredAt: order.updatedAt,
        orderId: order.id,
        stallId: STALL_ID,
        checkoutId: null,
        previousStatus: null,
        newStatus: 'PENDING_PAYMENT',
      },
    ]);
    expect(OrderStatusChangedSchema.safeParse(published[0]).success).toBe(true);
    await app.close();
  });

  it('announces every order in a checkout, each linked to the checkout', async () => {
    const { app, published } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/checkouts',
      payload: {
        customerName: 'Mei Ling',
        orders: [
          { stallId: STALL_ID, items: validOrder.items },
          { stallId: '6f1c2a4e-0000-4000-8000-000000000002', items: validOrder.items },
        ],
      },
    });
    const checkout = res.json() as Checkout;

    expect(published.map((e) => [e.orderId, e.checkoutId, e.previousStatus])).toEqual(
      checkout.orders.map((o) => [o.id, checkout.id, null]),
    );
    await app.close();
  });

  it('announces a status change with where the order came from', async () => {
    const { app, published } = setup();
    const order = await placeOrder(app);
    const res = await setStatus(app, order.id, 'CANCELLED');

    expect(published).toHaveLength(2);
    expect(published[1]).toMatchObject({
      orderId: order.id,
      previousStatus: 'PENDING_PAYMENT',
      newStatus: 'CANCELLED',
      occurredAt: (res.json() as Order).updatedAt,
    });
    // Each event has its own id, so consumers can skip duplicates.
    expect(published[1]!.eventId).not.toBe(published[0]!.eventId);
    await app.close();
  });

  it('announces nothing when a change is refused or the order is missing', async () => {
    const { app, published } = setup();
    const order = await placeOrder(app);
    published.length = 0;

    expect((await setStatus(app, order.id, 'READY')).statusCode).toBe(409);
    expect((await setStatus(app, order.id, 'RECEIVED')).statusCode).toBe(409);
    expect((await setStatus(app, crypto.randomUUID(), 'PREPARING')).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/orders', payload: {} })).statusCode).toBe(
      400,
    );
    expect(published).toEqual([]);
    await app.close();
  });

  it('still saves the order when publishing fails, and logs the failure', async () => {
    const logs: string[] = [];
    const app = buildApp(
      {
        store: fakeStore(),
        events: { publish: () => Promise.reject(new Error('RabbitMQ is down')) },
      },
      { logger: { level: 'error', stream: { write: (line: string) => logs.push(line) } } },
    );

    const res = await app.inject({ method: 'POST', url: '/orders', payload: validOrder });
    await new Promise((resolve) => setImmediate(resolve)); // let the failed publish settle

    expect(res.statusCode).toBe(201);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toMatchObject({
      msg: 'Failed to publish event',
      orderId: (res.json() as Order).id,
      err: { message: 'RabbitMQ is down' },
    });
    await app.close();
  });
});

describe('API docs', () => {
  const app = buildApp({ store: fakeStore(), events: fakeEvents() });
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
