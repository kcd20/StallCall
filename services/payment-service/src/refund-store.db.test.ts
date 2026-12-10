import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './db.js';
import { createPrismaPaymentStore, type PaymentStore } from './payment-store.js';
import { createPrismaRefundStore, type RefundStore } from './refund-store.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// The real refund store against Postgres: once per order, never more than was
// paid (even when two refunds race), and the event saved with the result.

const CHECKOUT = '22222222-2222-4222-8222-222222222222';

describe.skipIf(!hasTestDb)('Prisma refund store (Postgres)', () => {
  let db: Db;
  let payments: PaymentStore;
  let refunds: RefundStore;

  beforeAll(() => {
    db = createTestDb();
    payments = createPrismaPaymentStore(db);
    refunds = createPrismaRefundStore(db);
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  // A successful S$20.50 payment for CHECKOUT (two orders: S$14.00 and S$6.50).
  async function paid() {
    const payment = await payments.create({
      checkoutId: CHECKOUT,
      provider: 'mock',
      providerPaymentId: `mock_${crypto.randomUUID()}`,
      amountCents: 2050,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    await payments.complete(payment!.id, { status: 'SUCCEEDED' });
    return payment!;
  }

  const request = (orderId: string, amountCents = 650) => ({
    orderId,
    checkoutId: CHECKOUT,
    amountCents,
    reason: 'Cancelled by the stall',
  });

  const outbox = async () =>
    (await db.outboxEvent.findMany({ where: { type: 'RefundSucceeded' } })).map((r) => r.payload);

  it('records a pending refund against the checkout’s payment', async () => {
    const payment = await paid();

    const result = await refunds.start(request('order-1'));

    expect(result).toEqual({
      outcome: 'started',
      refund: expect.objectContaining({
        paymentId: payment.id,
        orderId: 'order-1',
        checkoutId: CHECKOUT,
        amountCents: 650,
        status: 'PENDING',
        providerPaymentId: expect.stringMatching(/^mock_/),
      }),
    });
  });

  it('returns the same refund when the same order is asked for again', async () => {
    await paid();
    const first = await refunds.start(request('order-1'));
    const again = await refunds.start(request('order-1'));

    expect(again).toEqual(first);
    expect(await db.refund.count()).toBe(1);
  });

  it('refuses when nothing was paid', async () => {
    const pending = await payments.create({
      checkoutId: CHECKOUT,
      provider: 'mock',
      providerPaymentId: 'mock_unpaid',
      amountCents: 2050,
      expiresAt: new Date(Date.now() + 15 * 60_000),
    });
    expect(pending?.status).toBe('PENDING');

    expect(await refunds.start(request('order-1'))).toEqual({ outcome: 'no-payment' });
    expect(await db.refund.count()).toBe(0);
  });

  it('never gives back more than was paid', async () => {
    await paid();
    await refunds.start(request('order-1', 1400));

    // S$14.00 is already going back: S$6.50 more fits exactly, S$7.00 doesn't.
    expect(await refunds.start(request('order-2', 700))).toEqual({
      outcome: 'too-much',
      paidCents: 2050,
      alreadyRefundedCents: 1400,
    });
    expect(await refunds.start(request('order-3', 650))).toMatchObject({ outcome: 'started' });
  });

  it('waits for a refund being recorded at the same moment before checking the total', async () => {
    const payment = await paid();
    await refunds.start(request('order-1', 1400));
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    // Another refund of S$6.50 is half-way through being recorded: it holds
    // the payment's lock and hasn't committed yet.
    let finishOther!: () => void;
    const otherMayFinish = new Promise<void>((resolve) => (finishOther = resolve));
    const other = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments.payments WHERE id = ${payment.id}::uuid FOR UPDATE`;
      await tx.refund.create({
        data: { paymentId: payment.id, orderId: 'order-2', amountCents: 650, reason: 'x' },
      });
      await otherMayFinish;
    });
    await sleep(100);

    // S$6.50 would fit if the other weren't there. It must wait, then see it.
    const racing = refunds.start(request('order-3', 650));
    await sleep(100);
    finishOther();
    await other;

    expect(await racing).toMatchObject({ outcome: 'too-much', alreadyRefundedCents: 2050 });
  });

  it('completes a refund once, saving its RefundSucceeded event with it', async () => {
    const payment = await paid();
    const started = await refunds.start(request('order-1'));
    const id = started.outcome === 'started' ? started.refund.id : '';

    const done = await refunds.complete(id, 'mock_refund_1');

    expect(done?.status).toBe('SUCCEEDED');
    expect(await outbox()).toEqual([
      expect.objectContaining({
        type: 'RefundSucceeded',
        refundId: id,
        orderId: 'order-1',
        checkoutId: CHECKOUT,
        paymentId: payment.id,
        amountCents: 650,
      }),
    ]);
    // Again (a repeated message): nothing more.
    expect(await refunds.complete(id, 'mock_refund_1')).toBeNull();
    expect(await outbox()).toHaveLength(1);
    // A finished refund comes back as such when asked for again.
    expect(await refunds.start(request('order-1'))).toMatchObject({
      refund: { status: 'SUCCEEDED' },
    });
  });
});
