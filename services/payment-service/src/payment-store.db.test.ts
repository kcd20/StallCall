import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from './db.js';
import { createPrismaPaymentStore, type NewPayment, type PaymentStore } from './payment-store.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// These run the real Prisma store against Postgres (see test-db.ts), to check
// what the in-memory fake in app.test.ts can't: the hand-written "one active
// payment per checkout" index.

const CHECKOUT = '22222222-2222-4222-8222-222222222222';
const DEADLINE = new Date('2026-12-08T04:45:00.000Z');

function newPayment(overrides: Partial<NewPayment> = {}): NewPayment {
  return {
    checkoutId: CHECKOUT,
    provider: 'mock',
    providerPaymentId: `mock_${crypto.randomUUID()}`,
    amountCents: 2050,
    expiresAt: DEADLINE,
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
      expiresAt: '2026-12-08T04:45:00.000Z',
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

  describe('complete', () => {
    it('records the result and saves its event to the outbox in one go', async () => {
      const payment = await store.create(newPayment());

      const paid = await store.complete(payment!.id, { status: 'SUCCEEDED' });

      expect(paid).toMatchObject({ id: payment!.id, status: 'SUCCEEDED', failureReason: null });
      const outbox = await db.outboxEvent.findMany();
      expect(outbox).toHaveLength(1);
      expect(outbox[0]).toMatchObject({ type: 'PaymentSucceeded', publishedAt: null, attempts: 0 });
      // The saved event is the whole message, ready to send as-is.
      expect(outbox[0]!.payload).toEqual({
        type: 'PaymentSucceeded',
        eventId: outbox[0]!.id,
        occurredAt: paid!.updatedAt,
        checkoutId: CHECKOUT,
        paymentId: payment!.id,
        amountCents: 2050,
        currency: 'SGD',
      });
    });

    it('records a decline with its reason', async () => {
      const payment = await store.create(newPayment());

      const declined = await store.complete(payment!.id, {
        status: 'FAILED',
        reason: 'Card declined',
      });

      expect(declined).toMatchObject({ status: 'FAILED', failureReason: 'Card declined' });
      const [event] = await db.outboxEvent.findMany();
      expect(event?.payload).toMatchObject({ type: 'PaymentFailed', reason: 'Card declined' });
      // A declined payment no longer blocks a new attempt.
      expect(await store.findActive(CHECKOUT)).toBeNull();
    });

    it('finishes a payment only once, even when asked twice at the same moment', async () => {
      const payment = await store.create(newPayment());

      const results = await Promise.all([
        store.complete(payment!.id, { status: 'SUCCEEDED' }),
        store.complete(payment!.id, { status: 'FAILED', reason: 'Card declined' }),
      ]);

      expect(results.filter((r) => r !== null)).toHaveLength(1);
      expect(await db.outboxEvent.count()).toBe(1);
    });

    it('returns null for a payment that does not exist', async () => {
      expect(await store.complete(crypto.randomUUID(), { status: 'SUCCEEDED' })).toBeNull();
      expect(await db.outboxEvent.count()).toBe(0);
    });

    it('saves neither the result nor the event when saving the event fails', async () => {
      const payment = await store.create(newPayment());
      // An event with this id is already in the outbox, so inserting the new
      // one fails part-way through the transaction.
      const clash = crypto.randomUUID();
      await db.outboxEvent.create({ data: { id: clash, type: 'PaymentSucceeded', payload: {} } });
      const randomUUID = vi.spyOn(crypto, 'randomUUID').mockReturnValue(clash);

      await expect(store.complete(payment!.id, { status: 'SUCCEEDED' })).rejects.toThrow();
      randomUUID.mockRestore();

      expect((await store.get(payment!.id))?.status).toBe('PENDING');
      expect(await db.outboxEvent.count()).toBe(1);
    });
  });
});
