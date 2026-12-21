import type { OrderStatus } from '@stallcall/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';
import { paymentEvent, type PaymentEvent } from './events.js';
import { OrderServiceError, type OrderClient } from './order-client.js';
import type { NewPayment, PaymentStore } from './payment-store.js';
import { getPaymentProvider } from './providers/index.js';
import type { OrderServiceCheckout, Payment, PaymentStatus } from './schemas.js';

const CHECKOUT = '22222222-2222-4222-8222-222222222222';

// An in-memory stand-in for Postgres, with the same "one active payment per
// checkout" rule as the real index. `outbox` collects the events that
// complete() saves for sending.
function fakeStore() {
  const payments: Payment[] = [];
  const outbox: PaymentEvent[] = [];
  const isActive = (p: Payment) => p.status === 'PENDING' || p.status === 'SUCCEEDED';

  const store: PaymentStore & {
    outbox: PaymentEvent[];
    setStatus(id: string, status: PaymentStatus): void;
  } = {
    outbox,
    findActive: async (checkoutId) =>
      payments.find((p) => p.checkoutId === checkoutId && isActive(p)) ?? null,
    create: async ({ providerPaymentId: _, expiresAt, ...payment }: NewPayment) => {
      if (payments.some((p) => p.checkoutId === payment.checkoutId && isActive(p))) return null;
      const now = new Date().toISOString();
      const created: Payment = {
        ...payment,
        expiresAt: expiresAt.toISOString(),
        id: crypto.randomUUID(),
        currency: 'SGD',
        status: 'PENDING',
        failureReason: null,
        createdAt: now,
        updatedAt: now,
      };
      payments.push(created);
      return created;
    },
    get: async (id) => payments.find((p) => p.id === id) ?? null,
    complete: async (id, result) => {
      const payment = payments.find((p) => p.id === id && p.status === 'PENDING');
      if (!payment) return null;
      payment.status = result.status;
      payment.failureReason = result.status === 'FAILED' ? result.reason : null;
      payment.updatedAt = new Date().toISOString();
      outbox.push(paymentEvent(payment));
      return { ...payment };
    },
    setStatus(id, status) {
      payments.find((p) => p.id === id)!.status = status;
    },
  };
  return store;
}

// order-service's answer for CHECKOUT: S$20.50 over two stalls, unpaid, to be
// paid within the next 15 minutes (unless `expiresAt` says otherwise).
function fakeOrders(
  statuses: OrderStatus[] = ['PENDING_PAYMENT', 'PENDING_PAYMENT'],
  expiresAt = new Date(Date.now() + 15 * 60_000).toISOString(),
): OrderClient {
  const checkout: OrderServiceCheckout = {
    id: CHECKOUT,
    totalCents: 2050,
    expiresAt,
    orders: statuses.map((status) => ({ status })),
  };
  return { getCheckout: async (id) => (id === CHECKOUT ? checkout : null) };
}

function setup(deps: { store?: PaymentStore; orders?: OrderClient } = {}) {
  const store = deps.store ?? fakeStore();
  const outbox = { nudge: vi.fn() };
  const app = buildApp({
    store,
    orders: deps.orders ?? fakeOrders(),
    provider: getPaymentProvider('mock'),
    outbox,
  });
  const pay = (payload: object = { checkoutId: CHECKOUT }) =>
    app.inject({ method: 'POST', url: '/payments', payload });
  return { app, store, outbox, pay };
}

// Moves the clock `minutes` ahead, e.g. past a checkout's deadline. Only Date
// is faked, so Fastify's own timers carry on as normal.
function minutesLater(minutes: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + minutes * 60_000);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /health', () => {
  it('returns ok with the service name', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'payment-service' });
    await app.close();
  });

  it('sends security headers', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['strict-transport-security']).toBeDefined();
    // JSON, not HTML pages: no CSP (see @stallcall/shared/security-headers).
    expect(res.headers['content-security-policy']).toBeUndefined();
    await app.close();
  });
});

describe("GET /wake (the apps' wake-up check)", () => {
  it('returns ok with the service name', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/wake' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'payment-service' });
    await app.close();
  });
});

describe('POST /payments', () => {
  it("creates a pending payment for the checkout's total from order-service", async () => {
    const { app, pay } = setup();

    const res = await pay();

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      checkoutId: CHECKOUT,
      provider: 'mock',
      amountCents: 2050,
      currency: 'SGD',
      status: 'PENDING',
      failureReason: null,
    });
    await app.close();
  });

  it("saves the checkout's pay-by time on the payment", async () => {
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const { app, pay } = setup({ orders: fakeOrders(undefined, expiresAt) });

    expect((await pay()).json().expiresAt).toBe(expiresAt);
    await app.close();
  });

  it('refuses to start paying once the checkout has expired', async () => {
    const { app, pay } = setup({
      orders: fakeOrders(undefined, new Date(Date.now() - 1000).toISOString()),
    });

    const res = await pay();

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('This checkout has expired; place the order again');
    await app.close();
  });

  it('does not hand back a pending payment once the deadline has passed', async () => {
    const { app, pay } = setup();
    await pay();
    minutesLater(16);

    const res = await pay();

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toMatch(/expired/);
    await app.close();
  });

  it('still says "already paid" for a paid checkout after its deadline', async () => {
    const { app, store, pay } = setup();
    const payment = (await pay()).json() as Payment;
    (store as ReturnType<typeof fakeStore>).setStatus(payment.id, 'SUCCEEDED');
    minutesLater(16);

    expect((await pay()).json().message).toBe('This checkout is already paid');
    await app.close();
  });

  it('ignores any amount the browser sends', async () => {
    const { app, pay } = setup();

    const res = await pay({ checkoutId: CHECKOUT, amountCents: 1 });

    expect(res.json().amountCents).toBe(2050);
    await app.close();
  });

  it('returns the same payment when asked twice (a double tap or a second tab)', async () => {
    const { app, pay } = setup();
    const first = (await pay()).json() as Payment;

    const again = await pay();

    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.id);
    await app.close();
  });

  it('returns the other payment when one was created at the same moment', async () => {
    const real = fakeStore();
    // Our check finds nothing, but by the time we insert, another request has.
    let checked = false;
    const racing: PaymentStore = {
      ...real,
      findActive: async (id) => (checked ? real.findActive(id) : ((checked = true), null)),
    };
    const winner = await real.create({
      checkoutId: CHECKOUT,
      provider: 'mock',
      providerPaymentId: 'mock_winner',
      amountCents: 2050,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    const { app, pay } = setup({ store: racing });

    const res = await pay();

    expect(res.statusCode).toBe(200);
    expect(res.json().id).toBe(winner!.id);
    await app.close();
  });

  it('refuses to charge a checkout that is already paid', async () => {
    const { app, store, pay } = setup();
    const payment = (await pay()).json() as Payment;
    (store as ReturnType<typeof fakeStore>).setStatus(payment.id, 'SUCCEEDED');

    const res = await pay();

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('This checkout is already paid');
    await app.close();
  });

  it('starts a new payment after a declined one', async () => {
    const { app, store, pay } = setup();
    const declined = (await pay()).json() as Payment;
    (store as ReturnType<typeof fakeStore>).setStatus(declined.id, 'FAILED');

    const retry = await pay();

    expect(retry.statusCode).toBe(201);
    expect(retry.json().id).not.toBe(declined.id);
    await app.close();
  });

  it('refuses when an order in the checkout is no longer awaiting payment', async () => {
    const { app, pay } = setup({ orders: fakeOrders(['PENDING_PAYMENT', 'CANCELLED']) });

    const res = await pay();

    expect(res.statusCode).toBe(409);
    expect(res.json().message).toBe('These orders can no longer be paid for');
    await app.close();
  });

  it('returns 404 for a checkout order-service does not know', async () => {
    const { app, pay } = setup();

    const res = await pay({ checkoutId: crypto.randomUUID() });

    expect(res.statusCode).toBe(404);
    expect(res.json().message).toBe('Checkout not found');
    await app.close();
  });

  it('returns 400 for a checkout id that is not a UUID', async () => {
    const { app, pay } = setup();

    expect((await pay({ checkoutId: 'abc' })).statusCode).toBe(400);
    expect((await pay({})).statusCode).toBe(400);
    await app.close();
  });

  it('returns 503 when order-service cannot be reached', async () => {
    const { app, pay } = setup({
      orders: {
        getCheckout: () => Promise.reject(new OrderServiceError("Couldn't reach order-service")),
      },
    });

    const res = await pay();

    expect(res.statusCode).toBe(503);
    expect(res.json().message).toMatch(/try again shortly/);
    await app.close();
  });
});

describe('GET /payments/:id', () => {
  it('returns the payment', async () => {
    const { app, pay } = setup();
    const payment = (await pay()).json() as Payment;

    const res = await app.inject({ method: 'GET', url: `/payments/${payment.id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(payment);
    await app.close();
  });

  it('returns 404 for an unknown payment', async () => {
    const { app } = setup();

    const res = await app.inject({ method: 'GET', url: `/payments/${crypto.randomUUID()}` });

    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('POST /payments/:id/mock-result', () => {
  async function started() {
    const { app, store, outbox, pay } = setup();
    const payment = (await pay()).json() as Payment;
    const finish = (outcome: string, id = payment.id) =>
      app.inject({ method: 'POST', url: `/payments/${id}/mock-result`, payload: { outcome } });
    return { app, store: store as ReturnType<typeof fakeStore>, outbox, payment, finish };
  }

  it('marks the payment paid and queues PaymentSucceeded for sending', async () => {
    const { app, store, outbox, payment, finish } = await started();

    const res = await finish('pay');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: payment.id, status: 'SUCCEEDED', failureReason: null });
    expect(store.outbox).toEqual([
      expect.objectContaining({
        type: 'PaymentSucceeded',
        checkoutId: CHECKOUT,
        paymentId: payment.id,
        amountCents: 2050,
        currency: 'SGD',
      }),
    ]);
    // The relay is told to send it now, not on its next round.
    expect(outbox.nudge).toHaveBeenCalledOnce();
    await app.close();
  });

  it('declines the payment with a reason and queues PaymentFailed', async () => {
    const { app, store, finish } = await started();

    const res = await finish('decline');

    expect(res.json()).toMatchObject({ status: 'FAILED', failureReason: 'Card declined' });
    expect(store.outbox).toEqual([
      expect.objectContaining({ type: 'PaymentFailed', reason: 'Card declined' }),
    ]);
    await app.close();
  });

  it('fails a payment finished after the deadline, whatever the customer chose', async () => {
    const { app, store, outbox, payment, finish } = await started();
    minutesLater(16);

    const res = await finish('pay');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: payment.id,
      status: 'FAILED',
      failureReason: 'Checkout expired',
    });
    // Announced like any failed payment: the orders stay unpaid.
    expect(store.outbox).toEqual([
      expect.objectContaining({ type: 'PaymentFailed', reason: 'Checkout expired' }),
    ]);
    expect(outbox.nudge).toHaveBeenCalledOnce();
    await app.close();
  });

  it('still succeeds a moment before the deadline', async () => {
    const { app, finish } = await started();
    minutesLater(14.9);

    expect((await finish('pay')).json().status).toBe('SUCCEEDED');
    await app.close();
  });

  it('refuses to finish a payment twice, and queues nothing more', async () => {
    const { app, store, outbox, finish } = await started();
    await finish('pay');

    const again = await finish('decline');

    expect(again.statusCode).toBe(409);
    expect(again.json().message).toBe('This payment has already succeeded');
    expect(store.outbox).toHaveLength(1);
    expect(outbox.nudge).toHaveBeenCalledOnce();
    await app.close();
  });

  it('returns 404 for an unknown payment and 400 for an unknown outcome', async () => {
    const { app, finish } = await started();

    expect((await finish('pay', crypto.randomUUID())).statusCode).toBe(404);
    expect((await finish('refund')).statusCode).toBe(400);
    await app.close();
  });

  it('does not exist unless the mock provider is in use', async () => {
    const app = buildApp({
      store: fakeStore(),
      orders: fakeOrders(),
      provider: getPaymentProvider('stripe'),
      outbox: { nudge: vi.fn() },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/payments/${crypto.randomUUID()}/mock-result`,
      payload: { outcome: 'pay' },
    });

    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('API docs', () => {
  it('lists the payment routes', async () => {
    const { app } = setup();
    await app.ready();

    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(Object.keys(res.json().paths)).toEqual(
      expect.arrayContaining(['/payments', '/payments/{id}']),
    );
    await app.close();
  });
});

describe('getPaymentProvider', () => {
  it('defaults to mock', () => {
    expect(getPaymentProvider(undefined).name).toBe('mock');
  });

  it('selects stripe, which is not implemented yet', async () => {
    const stripe = getPaymentProvider('stripe');
    expect(stripe.name).toBe('stripe');
    await expect(
      stripe.createPayment({ checkoutId: 'c1', amountCents: 500, currency: 'SGD' }),
    ).rejects.toThrow('not implemented');
  });

  it('rejects unknown providers', () => {
    expect(() => getPaymentProvider('paypal')).toThrow();
  });
});

describe('CORS', () => {
  const APP = 'https://stallcall.pages.dev';
  const preflight = (app: { inject: ReturnType<typeof buildApp>['inject'] }, origin: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/payments',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });

  it('lets the configured apps call from a browser', async () => {
    const app = buildApp({
      store: fakeStore(),
      orders: fakeOrders(),
      provider: getPaymentProvider('mock'),
      outbox: { nudge: vi.fn() },
      corsOrigins: [APP],
    });

    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: APP } });
    expect(res.headers['access-control-allow-origin']).toBe(APP);
    // The browser's check before a JSON POST.
    const pre = await preflight(app, APP);
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(APP);
    expect(String(pre.headers['access-control-allow-methods'])).toContain('POST');
    await app.close();
  });

  it('does not let other sites call', async () => {
    const app = buildApp({
      store: fakeStore(),
      orders: fakeOrders(),
      provider: getPaymentProvider('mock'),
      outbox: { nudge: vi.fn() },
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
      store: fakeStore(),
      orders: fakeOrders(),
      provider: getPaymentProvider('mock'),
      outbox: { nudge: vi.fn() },
      corsOrigins: [],
    });

    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: APP } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    await app.close();
  });
});
