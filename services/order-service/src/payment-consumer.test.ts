import { OrderStatusChangedSchema, type OrderStatusChanged } from '@stallcall/shared';
import { ConsumerStatus } from 'rabbitmq-client';
import { describe, expect, it, vi } from 'vitest';
import type { EventPublisher } from './events.js';
import { handlePaymentMessage } from './payment-consumer.js';
import type { MarkPaidResult } from './order-store.js';
import type { Order } from './schemas.js';

const CHECKOUT = '22222222-2222-4222-8222-222222222222';

const paymentSucceeded = {
  type: 'PaymentSucceeded',
  eventId: crypto.randomUUID(),
  occurredAt: '2026-12-08T09:00:00.000Z',
  checkoutId: CHECKOUT,
  paymentId: crypto.randomUUID(),
  amountCents: 900,
  currency: 'SGD',
};

function receivedOrder(orderNumber: string): Order {
  return {
    id: crypto.randomUUID(),
    checkoutId: CHECKOUT,
    orderNumber,
    stallId: crypto.randomUUID(),
    customerName: 'Mei Ling',
    status: 'RECEIVED',
    totalCents: 450,
    createdAt: '2026-12-08T08:59:00.000Z',
    updatedAt: '2026-12-08T09:00:00.100Z',
    items: [],
  };
}

// The store answers `markCheckoutPaid` with `answer` (or throws it).
function setup(answer: MarkPaidResult | Error) {
  const markCheckoutPaid = vi.fn(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const published: OrderStatusChanged[] = [];
  const events: EventPublisher = {
    publish: async (event) => {
      published.push(event);
    },
  };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const handle = (body: unknown) =>
    handlePaymentMessage(body, { store: { markCheckoutPaid }, events, log, retryDelayMs: 0 });
  return { handle, markCheckoutPaid, published, log };
}

describe('handlePaymentMessage', () => {
  it("sends a paid checkout's orders to the stalls and announces each one", async () => {
    const orders = [receivedOrder('A001'), receivedOrder('A002')];
    const { handle, markCheckoutPaid, published } = setup({ outcome: 'paid', moved: orders });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);

    expect(markCheckoutPaid).toHaveBeenCalledWith(CHECKOUT);
    expect(published).toHaveLength(2);
    expect(published[0]).toMatchObject({
      orderId: orders[0]!.id,
      checkoutId: CHECKOUT,
      previousStatus: 'PENDING_PAYMENT',
      newStatus: 'RECEIVED',
    });
    // Valid under the shared contract, so notification-service accepts them.
    for (const event of published) OrderStatusChangedSchema.parse(event);
  });

  it('acknowledges a duplicate without announcing anything again', async () => {
    const { handle, published } = setup({ outcome: 'paid', moved: [] });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(published).toEqual([]);
  });

  it('flags a payment that arrived after its checkout expired, for a refund', async () => {
    const { handle, published, log } = setup({ outcome: 'expired' });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(published).toEqual([]);
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutId: CHECKOUT, amountCents: 900 }),
      'Payment arrived for an expired checkout; it needs a refund',
    );
  });

  it('acknowledges and logs a payment for a checkout that does not exist', async () => {
    const { handle, log } = setup({ outcome: 'not-found' });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it('drops a message that breaks the contract, without touching the database', async () => {
    const { handle, markCheckoutPaid } = setup({ outcome: 'paid', moved: [] });

    expect(await handle({ ...paymentSucceeded, checkoutId: undefined })).toBe(ConsumerStatus.DROP);
    expect(await handle({ ...paymentSucceeded, type: 'PaymentFailed' })).toBe(ConsumerStatus.DROP);
    expect(markCheckoutPaid).not.toHaveBeenCalled();
  });

  it('hands the message back to try again when the database fails', async () => {
    const { handle, published, log } = setup(new Error('database is restarting'));

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.REQUEUE);
    expect(published).toEqual([]);
    expect(log.error).toHaveBeenCalledOnce();
  });
});
