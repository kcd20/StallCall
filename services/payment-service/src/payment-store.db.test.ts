import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './db.js';
import { createPrismaPaymentStore, type NewPayment, type PaymentStore } from './payment-store.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// These run the real Prisma store against Postgres (see test-db.ts), to check
// what the in-memory fake in app.test.ts can't: the hand-written "one active
// payment per checkout" index.

const CHECKOUT = '22222222-2222-4222-8222-222222222222';

function newPayment(overrides: Partial<NewPayment> = {}): NewPayment {
  return {
    checkoutId: CHECKOUT,
    provider: 'mock',
    providerPaymentId: `mock_${crypto.randomUUID()}`,
    amountCents: 2050,
    ...overrides,
  };
}

describe.skipIf(!hasTestDb)('Prisma payment store (Postgres)', () => {
  let db: Db;
  let store: PaymentStore;

  beforeAll(() => {
    db = createTestDb();
    store = createPrismaPaymentStore(db);
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  it('saves a pending payment and returns it in API shape', async () => {
    const payment = await store.create(newPayment());

    expect(payment).toEqual({
      id: expect.any(String),
      checkoutId: CHECKOUT,
      provider: 'mock',
      amountCents: 2050,
      currency: 'SGD',
      status: 'PENDING',
      failureReason: null,
      createdAt: expect.stringMatching(/Z$/),
      updatedAt: expect.stringMatching(/Z$/),
    });
    expect(await store.get(payment!.id)).toEqual(payment);
    expect(await store.findActive(CHECKOUT)).toEqual(payment);
  });

  it('refuses a second active payment for the same checkout', async () => {
    await store.create(newPayment());

    expect(await store.create(newPayment())).toBeNull();
    expect(await db.payment.count()).toBe(1);
  });

  it('lets only one of two simultaneous payments in', async () => {
    const results = await Promise.all([store.create(newPayment()), store.create(newPayment())]);

    expect(results.filter((r) => r !== null)).toHaveLength(1);
    expect(await db.payment.count()).toBe(1);
  });

  it('allows a new payment after a failed one', async () => {
    const first = await store.create(newPayment());
    await db.payment.update({
      where: { id: first!.id },
      data: { status: 'FAILED', failureReason: 'Card declined' },
    });

    const retry = await store.create(newPayment());

    expect(retry?.status).toBe('PENDING');
    expect((await store.findActive(CHECKOUT))?.id).toBe(retry!.id);
  });

  it('counts a succeeded payment as active, so the checkout cannot be paid twice', async () => {
    const paid = await store.create(newPayment());
    await db.payment.update({ where: { id: paid!.id }, data: { status: 'SUCCEEDED' } });

    expect((await store.findActive(CHECKOUT))?.status).toBe('SUCCEEDED');
    expect(await store.create(newPayment())).toBeNull();
  });

  it('keeps payments for different checkouts apart', async () => {
    await store.create(newPayment());
    const other = await store.create(newPayment({ checkoutId: crypto.randomUUID() }));

    expect(other).not.toBeNull();
    expect(await store.findActive(crypto.randomUUID())).toBeNull();
    expect(await store.get(crypto.randomUUID())).toBeNull();
  });
});
