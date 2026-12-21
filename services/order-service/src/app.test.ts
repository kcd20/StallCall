import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { OrderStatusChangedSchema, type OrderStatusChanged } from '@stallcall/shared';
import { buildApp } from './app.js';
import type { EventPublisher } from './events.js';
import { formatOrderNumber } from './order-number.js';
import type { MenuClient } from './menu-client.js';
import { MenuServiceError } from './menu-client.js';
import type { NewStallOrder, OrderStore } from './order-store.js';
import type { Checkout, Order, MenuServiceStall } from './schemas.js';

// An in-memory stand-in for Postgres: same interface, rows in arrays.
function fakeStore(): OrderStore {
  const orders: Order[] = [];
  const checkouts: Omit<Checkout, 'orders'>[] = [];

  function addOrder(
    { items, ...order }: NewStallOrder & { customerName: string },
    checkoutId: string,
  ): Order {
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
      refund: null,
    };
    orders.push(created);
    return created;
  }

  function withOrders(checkout: Omit<Checkout, 'orders'>): Checkout {
    return { ...checkout, orders: orders.filter((o) => o.checkoutId === checkout.id) };
  }

  const waiting = (order: Order, since: Date) =>
    (order.status === 'RECEIVED' || order.status === 'PREPARING') &&
    Date.parse(order.createdAt) >= since.getTime();

  return {
    createCheckout: async ({ customerName, totalCents, expiresAt, orders: stallOrders }) => {
      const checkout = {
        id: crypto.randomUUID(),
        totalCents,
        createdAt: new Date().toISOString(),
        expiresAt: expiresAt.toISOString(),
        expiredAt: null,
      };
      checkouts.push(checkout);
      for (const order of stallOrders) addOrder({ ...order, customerName }, checkout.id);
      return withOrders(checkout);
    },
    getCheckout: async (id) => {
      const checkout = checkouts.find((c) => c.id === id);
      return checkout ? withOrders(checkout) : null;
    },
    getOrder: async (id) => orders.find((order) => order.id === id) ?? null,
    listStallOrders: async (stallId, statuses, since) =>
      orders
        .filter(
          (order) =>
            order.stallId === stallId &&
            (!statuses || statuses.includes(order.status)) &&
            (!since || Date.parse(order.createdAt) >= since.getTime()),
        )
        .reverse(), // newest first: later orders were pushed later
    updateStatus: async (id, from, to) => {
      const order = orders.find((o) => o.id === id);
      if (!order || order.status !== from) return null; // same rule as the real store
      order.status = to;
      // Same as the real store: cancelling a paid order owes a refund.
      if (to === 'CANCELLED' && from !== 'PENDING_PAYMENT') {
        order.refund = { status: 'PENDING', amountCents: order.totalCents, refundedAt: null };
      }
      return { ...order };
    },
    // The routes never call these (the payment consumer and the expiry job
    // do), so the fake keeps them simple.
    markCheckoutPaid: async () => ({ outcome: 'not-found' }),
    markRefunded: async () => false,
    // Same rules as the real store: received or preparing, since `since`.
    queueSizes: async (since) => {
      const counts = new Map<string, number>();
      for (const order of orders) {
        if (!waiting(order, since)) continue;
        counts.set(order.stallId, (counts.get(order.stallId) ?? 0) + 1);
      }
      return [...counts].map(([stallId, ordersInQueue]) => ({ stallId, ordersInQueue }));
    },
    ordersAhead: async (id, since) => {
      const order = orders.find((o) => o.id === id);
      if (!order) return null;
      return orders.filter(
        (o) =>
          o.stallId === order.stallId &&
          waiting(o, since) &&
          Date.parse(o.createdAt) < Date.parse(order.createdAt),
      ).length;
    },
    expireCheckouts: async () => [],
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
      // Only screen updates are published directly; refund requests go
      // through the outbox.
      if (event.type !== 'OrderStatusChanged') throw new Error(`Unexpected ${event.type}`);
      published.push(event);
    },
  };
}

// A stand-in for menu-service. Every stall id is a stall that's open, selling
// these dishes at these prices (the same as the orders below send), unless
// `changes` says otherwise for a stall.
const MENU_DISHES = [
  { id: '6f1c2a4e-0000-4000-8000-0000000000a1', name: 'Steamed Chicken Rice', priceCents: 450 },
  { id: '6f1c2a4e-0000-4000-8000-0000000000a2', name: 'Barley Water', priceCents: 180 },
  { id: '6f1c2a4e-0000-4000-8000-0000000000b1', name: 'Katong Laksa', priceCents: 650 },
];

function fakeMenu(
  changes: Record<string, Partial<MenuServiceStall> | null> = {},
): MenuClient & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    getStall: async (id) => {
      asked.push(id);
      if (changes[id] === null) return null;
      return {
        id,
        name: 'Ah Kow Chicken Rice',
        isOpen: true,
        pausedUntil: null,
        dishes: MENU_DISHES.map((d) => ({ ...d, isAvailable: true })),
        ...changes[id],
      };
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
  const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events: fakeEvents() });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'order-service' });
  });

  it('sends security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['strict-transport-security']).toBeDefined();
    // JSON, not HTML pages: no CSP (see @stallcall/shared/security-headers).
    expect(res.headers['content-security-policy']).toBeUndefined();
  });
});

describe("GET /wake (the apps' wake-up check)", () => {
  const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events: fakeEvents() });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/wake' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'order-service' });
  });
});

// Helpers for the tests below.
type App = ReturnType<typeof buildApp>;

// Places a one-stall checkout (the only way to order) and returns its order.
async function placeOrder(app: App, { stallId = STALL_ID } = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/checkouts',
    payload: {
      customerName: validOrder.customerName,
      orders: [{ stallId, items: validOrder.items }],
    },
  });
  return (res.json() as Checkout).orders[0]!;
}

function setStatus(app: App, id: string, status: string) {
  return app.inject({ method: 'PATCH', url: `/orders/${id}/status`, payload: { status } });
}

// Stands in for a successful payment, which moves an order to RECEIVED
// without going through the API (see payment-consumer.ts).
async function markPaid(store: OrderStore, id: string) {
  await store.updateStatus(id, 'PENDING_PAYMENT', 'RECEIVED');
}

describe('GET /orders/:id', () => {
  const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events: fakeEvents() });
  afterAll(() => app.close());

  it('returns an order that was placed', async () => {
    const placed = await placeOrder(app);

    const res = await app.inject({ method: 'GET', url: `/orders/${placed.id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(placed);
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

describe('GET /stalls/:stallId/orders', () => {
  const OTHER_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const apps: App[] = [];
  afterAll(() => Promise.all(apps.map((app) => app.close())));

  function setup() {
    const store = fakeStore();
    const app = buildApp({ menu: fakeMenu(), store, events: fakeEvents() });
    apps.push(app);
    const list = async (query = '') => {
      const res = await app.inject({ method: 'GET', url: `/stalls/${STALL_ID}/orders${query}` });
      expect(res.statusCode).toBe(200);
      return (res.json().orders as Order[]).map((o) => o.id);
    };
    // A paid order at `stallId`, moved along to `status` the way a stall would.
    async function orderAt(status: string, stallId = STALL_ID) {
      const order = await placeOrder(app, { stallId });
      if (status === 'PENDING_PAYMENT') return order;
      await markPaid(store, order.id);
      const path: Record<string, string[]> = {
        RECEIVED: [],
        PREPARING: ['PREPARING'],
        READY: ['PREPARING', 'READY'],
        COLLECTED: ['PREPARING', 'READY', 'COLLECTED'],
        CANCELLED: ['CANCELLED'],
      };
      for (const next of path[status]!) {
        expect((await setStatus(app, order.id, next)).statusCode).toBe(200);
      }
      return order;
    }
    return { list, orderAt };
  }

  it("lists only that stall's orders, newest first", async () => {
    const { list, orderAt } = setup();
    const first = await orderAt('RECEIVED');
    await orderAt('RECEIVED', OTHER_STALL);
    const second = await orderAt('RECEIVED');

    expect(await list()).toEqual([second.id, first.id]);
  });

  it('shows only active orders: paid, and not yet collected', async () => {
    const { list, orderAt } = setup();
    await orderAt('PENDING_PAYMENT');
    const received = await orderAt('RECEIVED');
    const preparing = await orderAt('PREPARING');
    const ready = await orderAt('READY');
    await orderAt('COLLECTED');
    await orderAt('CANCELLED');

    expect(await list()).toEqual([ready.id, preparing.id, received.id]);
  });

  it('filters by one status instead, including finished ones', async () => {
    const { list, orderAt } = setup();
    const received = await orderAt('RECEIVED');
    const collected = await orderAt('COLLECTED');
    const unpaid = await orderAt('PENDING_PAYMENT');

    expect(await list('?status=RECEIVED')).toEqual([received.id]);
    expect(await list('?status=COLLECTED')).toEqual([collected.id]);
    expect(await list('?status=PENDING_PAYMENT')).toEqual([unpaid.id]);
  });

  it('returns 400 for a status that does not exist', async () => {
    const store = fakeStore();
    const app = buildApp({ menu: fakeMenu(), store, events: fakeEvents() });
    apps.push(app);
    const res = await app.inject({
      method: 'GET',
      url: `/stalls/${STALL_ID}/orders?status=COOKING`,
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('PATCH /orders/:id/status', () => {
  const store = fakeStore();
  const app = buildApp({ menu: fakeMenu(), store, events: fakeEvents() });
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

  it('tells the outbox relay to send at once when an order is cancelled', async () => {
    // The store saves the refund request; the route makes sure it goes now.
    const outbox = { nudge: vi.fn() };
    const withOutbox = buildApp({ menu: fakeMenu(), store, events: fakeEvents(), outbox });
    const order = await placeOrder(withOutbox);
    await markPaid(store, order.id);

    await setStatus(withOutbox, order.id, 'PREPARING');
    expect(outbox.nudge).not.toHaveBeenCalled();

    const other = await placeOrder(withOutbox);
    await markPaid(store, other.id);
    await setStatus(withOutbox, other.id, 'CANCELLED');
    expect(outbox.nudge).toHaveBeenCalledOnce();
    await withOutbox.close();
  });

  it('shows the refund owed when a paid order is cancelled', async () => {
    const order = await placeOrder(app);
    expect(order.refund).toBeNull();
    await markPaid(store, order.id);

    const res = await setStatus(app, order.id, 'CANCELLED');

    expect(res.json().refund).toEqual({
      status: 'PENDING',
      amountCents: order.totalCents,
      refundedAt: null,
    });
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
      menu: fakeMenu(),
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
  const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events: fakeEvents() });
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
    const before = Date.now();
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
    // To be paid within 15 minutes; not expired yet.
    const payWithin = Date.parse(body.expiresAt) - before;
    expect(payWithin).toBeGreaterThanOrEqual(15 * 60_000);
    expect(payWithin).toBeLessThan(15 * 60_000 + 5_000);
    expect(body.expiredAt).toBeNull();
  });

  it('gives customers as long to pay as configured', async () => {
    const quick = buildApp({
      menu: fakeMenu(),
      store: fakeStore(),
      events: fakeEvents(),
      payWithinMinutes: 0.5,
    });
    const before = Date.now();

    const body = (
      await quick.inject({ method: 'POST', url: '/checkouts', payload: validCheckout })
    ).json() as Checkout;

    expect(Date.parse(body.expiresAt) - before).toBeGreaterThanOrEqual(30_000);
    expect(Date.parse(body.expiresAt) - before).toBeLessThan(35_000);
    await quick.close();
  });

  it("puts each order in its own stall's list, linked to the checkout", async () => {
    const body = (await checkout(validCheckout)).json() as Checkout;
    const laksaOrder = body.orders.find((o) => o.stallId === LAKSA_STALL)!;

    const list = await app.inject({
      method: 'GET',
      url: `/stalls/${LAKSA_STALL}/orders?status=PENDING_PAYMENT`,
    });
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

  it('ignores a status sent by the client', async () => {
    const res = await checkout({
      ...validCheckout,
      orders: validCheckout.orders.map((o) => ({ ...o, status: 'READY' })),
    });

    expect((res.json() as Checkout).orders.map((o) => o.status)).toEqual([
      'PENDING_PAYMENT',
      'PENDING_PAYMENT',
    ]);
  });

  it('fills in empty notes when none are given', async () => {
    const body = (await checkout(validCheckout)).json() as Checkout;

    const drink = body.orders[0]!.items.find((i) => i.dishName === 'Barley Water');
    expect(drink?.notes).toBe('');
    expect(body.orders[0]!.items.find((i) => i.dishName === 'Steamed Chicken Rice')?.notes).toBe(
      'less rice',
    );
  });

  // A one-stall checkout whose only item (or stall id) is changed.
  function withItem(change: object, stallId = STALL_ID) {
    const item = { ...validOrder.items[0]!, ...change };
    return { ...validCheckout, orders: [{ stallId, items: [item] }] };
  }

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
    ['a stallId that is not a UUID', withItem({}, 'stall-1')],
    ['a quantity of 0', withItem({ quantity: 0 })],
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
  const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events: fakeEvents() });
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
    const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events });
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
        checkoutId: order.checkoutId,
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
    expect((await app.inject({ method: 'POST', url: '/checkouts', payload: {} })).statusCode).toBe(
      400,
    );
    expect(published).toEqual([]);
    await app.close();
  });

  it('still saves the order when publishing fails, and logs the failure', async () => {
    const logs: string[] = [];
    const app = buildApp(
      {
        menu: fakeMenu(),
        store: fakeStore(),
        events: { publish: () => Promise.reject(new Error('RabbitMQ is down')) },
      },
      { logger: { level: 'error', stream: { write: (line: string) => logs.push(line) } } },
    );

    const order = await placeOrder(app);
    await new Promise((resolve) => setImmediate(resolve)); // let the failed publish settle

    expect((await app.inject({ method: 'GET', url: `/orders/${order.id}` })).statusCode).toBe(200);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toMatchObject({
      msg: 'Failed to publish event',
      orderId: order.id,
      err: { message: 'RabbitMQ is down' },
    });
    await app.close();
  });
});

describe('API docs', () => {
  const app = buildApp({ menu: fakeMenu(), store: fakeStore(), events: fakeEvents() });
  afterAll(() => app.close());

  it('serves an OpenAPI description of every route', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toEqual(
      expect.arrayContaining(['/health', '/orders/{id}', '/checkouts', '/checkouts/{id}']),
    );
    // Every order is placed through a checkout, so it can be paid for.
    expect(res.json().paths['/orders']).toBeUndefined();
  });
});

describe('CORS', () => {
  const APP = 'https://stallcall.pages.dev';
  const preflight = (app: { inject: ReturnType<typeof buildApp>['inject'] }, origin: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/orders/6f1c2a4e-0000-4000-8000-0000000000f1/status',
      headers: {
        origin,
        'access-control-request-method': 'PATCH',
        'access-control-request-headers': 'content-type',
      },
    });

  it('lets the configured apps call from a browser', async () => {
    const app = buildApp({
      menu: fakeMenu(),
      store: fakeStore(),
      events: fakeEvents(),
      corsOrigins: [APP],
    });

    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: APP } });
    expect(res.headers['access-control-allow-origin']).toBe(APP);
    // The browser's check before a JSON PATCH.
    const pre = await preflight(app, APP);
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(APP);
    expect(String(pre.headers['access-control-allow-methods'])).toContain('PATCH');
    await app.close();
  });

  it('does not let other sites call', async () => {
    const app = buildApp({
      menu: fakeMenu(),
      store: fakeStore(),
      events: fakeEvents(),
      corsOrigins: [APP],
    });

    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(
      (await preflight(app, 'https://evil.example')).headers['access-control-allow-origin'],
    ).toBeUndefined();
    await app.close();
  });

  it('adds no CORS headers when none are configured (dev, behind the proxy)', async () => {
    const app = buildApp({
      menu: fakeMenu(),
      store: fakeStore(),
      events: fakeEvents(),
      corsOrigins: [],
    });

    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: APP } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    await app.close();
  });
});

describe('POST /checkouts checks the menu', () => {
  const LAKSA_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const RICE = '6f1c2a4e-0000-4000-8000-0000000000a1';
  const DRINK = '6f1c2a4e-0000-4000-8000-0000000000a2';
  const LAKSA = '6f1c2a4e-0000-4000-8000-0000000000b1';
  const twoStalls = {
    customerName: 'Mei Ling',
    orders: [
      {
        stallId: STALL_ID,
        items: [
          { dishId: RICE, quantity: 2 },
          { dishId: DRINK, quantity: 1 },
        ],
      },
      { stallId: LAKSA_STALL, items: [{ dishId: LAKSA, quantity: 1 }] },
    ],
  };

  function setup(menu = fakeMenu()) {
    const store = fakeStore();
    const app = buildApp({ menu, store, events: fakeEvents() });
    const place = (payload: object) => app.inject({ method: 'POST', url: '/checkouts', payload });
    const savedOrders = async () =>
      // New orders are unpaid, so not on the board: ask for them by status.
      (
        await app.inject({
          method: 'GET',
          url: `/stalls/${STALL_ID}/orders?status=PENDING_PAYMENT`,
        })
      ).json().orders;
    return { app, menu, place, savedOrders };
  }

  it("prices every line from the menu, ignoring the client's names and prices", async () => {
    const { app, place } = setup();
    const tampered = {
      ...twoStalls,
      orders: twoStalls.orders.map((o) => ({
        ...o,
        items: o.items.map((i) => ({ ...i, dishName: 'Free Chicken', unitPriceCents: 1 })),
      })),
    };

    const res = await place(tampered);

    expect(res.statusCode).toBe(201);
    const body = res.json() as Checkout;
    expect(body.totalCents).toBe(1730); // 2 × 450 + 180, plus 650
    expect(body.orders[0]!.items.map((i) => [i.dishName, i.unitPriceCents]).sort()).toEqual([
      ['Barley Water', 180],
      ['Steamed Chicken Rice', 450],
    ]);
    await app.close();
  });

  it('takes orders again once a pause has ended', async () => {
    const { app, place } = setup(
      fakeMenu({ [LAKSA_STALL]: { pausedUntil: new Date(Date.now() - 60_000).toISOString() } }),
    );

    expect((await place(twoStalls)).statusCode).toBe(201);
    await app.close();
  });

  it('asks menu-service about every stall in the checkout', async () => {
    const { app, menu, place } = setup();

    await place(twoStalls);

    expect(menu.asked.sort()).toEqual([STALL_ID, LAKSA_STALL].sort());
    await app.close();
  });

  it.each<[string, Record<string, Partial<MenuServiceStall> | null>, string]>([
    [
      'a closed stall',
      { [LAKSA_STALL]: { name: 'Katong Corner Laksa', isOpen: false } },
      'Katong Corner Laksa is closed',
    ],
    [
      'a stall that paused new orders',
      {
        [LAKSA_STALL]: {
          name: 'Katong Corner Laksa',
          pausedUntil: new Date(Date.now() + 10 * 60_000).toISOString(),
        },
      },
      'Katong Corner Laksa has paused new orders for a few minutes',
    ],
    [
      'an unavailable dish',
      {
        [STALL_ID]: {
          dishes: [
            { id: RICE, name: 'Steamed Chicken Rice', priceCents: 450, isAvailable: true },
            { id: DRINK, name: 'Barley Water', priceCents: 180, isAvailable: false },
          ],
        },
      },
      'Barley Water is no longer available',
    ],
    [
      'a dish no longer on the menu',
      { [STALL_ID]: { name: 'Ah Kow Chicken Rice', dishes: [] } },
      'A dish from Ah Kow Chicken Rice is no longer on the menu',
    ],
    [
      'a stall that no longer exists',
      { [LAKSA_STALL]: null },
      'A stall in this order no longer exists',
    ],
  ])('refuses %s with 409, and saves nothing', async (_label, changes, message) => {
    const { app, place, savedOrders } = setup(fakeMenu(changes));

    const res = await place(twoStalls);

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe(message);
    expect(await savedOrders()).toEqual([]);
    await app.close();
  });

  it('answers 503, and saves nothing, when menu-service cannot be reached', async () => {
    const down: MenuClient = {
      getStall: () => Promise.reject(new MenuServiceError("Couldn't reach menu-service")),
    };
    const { app, place, savedOrders } = setup(down as ReturnType<typeof fakeMenu>);

    const res = await place(twoStalls);

    expect(res.statusCode).toBe(503);
    expect(res.json().message).toMatch(/try again shortly/);
    expect(await savedOrders()).toEqual([]);
    await app.close();
  });
});

describe("a stall's board shows recent orders only", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // A paid order placed `hoursAgo` hours in the past, by moving only the clock.
  async function paidHoursAgo(app: App, store: OrderStore, hoursAgo: number) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - hoursAgo * 60 * 60_000);
    const order = await placeOrder(app);
    vi.useRealTimers();
    await markPaid(store, order.id);
    return order;
  }

  const board = async (app: App) =>
    (await app.inject({ method: 'GET', url: `/stalls/${STALL_ID}/orders` })).json()
      .orders as Order[];

  it('leaves out orders placed more than 3 hours ago, but keeps them', async () => {
    const store = fakeStore();
    const app = buildApp({ menu: fakeMenu(), store, events: fakeEvents() });
    const yesterday = await paidHoursAgo(app, store, 20);
    const earlier = await paidHoursAgo(app, store, 2);
    const now = await paidHoursAgo(app, store, 0);

    expect((await board(app)).map((o) => o.id)).toEqual([now.id, earlier.id]);
    // Only off the board: the order itself still exists.
    const old = await app.inject({ method: 'GET', url: `/orders/${yesterday.id}` });
    expect(old.statusCode).toBe(200);
    await app.close();
  });

  it('looks back as far as configured', async () => {
    const store = fakeStore();
    const app = buildApp({ menu: fakeMenu(), store, events: fakeEvents(), boardWindowHours: 1 });
    await paidHoursAgo(app, store, 2);
    const now = await paidHoursAgo(app, store, 0);

    expect((await board(app)).map((o) => o.id)).toEqual([now.id]);
    await app.close();
  });
});

describe('queues', () => {
  const LAKSA_STALL = '6f1c2a4e-0000-4000-8000-000000000002';
  const store = fakeStore();
  const app = buildApp({ menu: fakeMenu(), store, events: fakeEvents() });
  afterAll(() => app.close());

  // An order placed `minutesAgo` minutes ago (by moving the clock), then paid.
  async function paidOrder(stallId: string, minutesAgo = 0) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - minutesAgo * 60_000);
    const order = await placeOrder(app, { stallId });
    vi.useRealTimers();
    await markPaid(store, order.id);
    return order;
  }

  it("counts each stall's waiting orders, leaving out finished and unpaid ones", async () => {
    const first = await paidOrder(STALL_ID, 3);
    await paidOrder(STALL_ID, 2);
    await paidOrder(LAKSA_STALL, 1);
    await placeOrder(app); // not paid: not in the queue yet
    const done = await paidOrder(STALL_ID);
    for (const status of ['PREPARING', 'READY']) await setStatus(app, done.id, status);
    await setStatus(app, first.id, 'PREPARING'); // still waiting for the stall

    const res = await app.inject({ method: 'GET', url: '/queues' });

    expect(res.statusCode).toBe(200);
    expect(
      (res.json().queues as { stallId: string; ordersInQueue: number }[]).sort((a, b) =>
        a.stallId.localeCompare(b.stallId),
      ),
    ).toEqual(
      [
        { stallId: STALL_ID, ordersInQueue: 2 },
        { stallId: LAKSA_STALL, ordersInQueue: 1 },
      ].sort((a, b) => a.stallId.localeCompare(b.stallId)),
    );
  });

  it('says how many orders are ahead of one', async () => {
    const latest = await paidOrder(STALL_ID);

    const res = await app.inject({ method: 'GET', url: `/orders/${latest.id}/queue` });

    // The two still waiting from the test above.
    expect(res.json()).toEqual({ ordersAhead: 2 });
    const unknown = await app.inject({ method: 'GET', url: `/orders/${UNKNOWN_ID}/queue` });
    expect(unknown.statusCode).toBe(404);
  });
});
