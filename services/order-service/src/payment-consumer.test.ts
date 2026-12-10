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
    refund: null,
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
      // Only screen updates are published directly; refund requests go
      // through the outbox.
      if (event.type !== 'OrderStatusChanged') throw new Error(`Unexpected ${event.type}`);
      published.push(event);
    },
  };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const outbox = { nudge: vi.fn() };
  const markRefunded = vi.fn(async () => true);
  const handle = (body: unknown) =>
    handlePaymentMessage(body, {
      store: { markCheckoutPaid, markRefunded },
      events,
      log,
      outbox,
      retryDelayMs: 0,
    });
  return { handle, markCheckoutPaid, markRefunded, published, log, outbox };
}

describe('handlePaymentMessage', () => {
  it("sends a paid checkout's orders to the stalls and announces each one", async () => {
    const orders = [receivedOrder('A001'), receivedOrder('A002')];
    const { handle, markCheckoutPaid, published } = setup({
      outcome: 'paid',
      moved: orders,
      refunded: [],
    });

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
    const { handle, published } = setup({ outcome: 'paid', moved: [], refunded: [] });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(published).toEqual([]);
  });

  it('sends the refunds for a payment that arrived after its checkout expired', async () => {
    const { handle, published, log, outbox } = setup({
      outcome: 'expired',
      refunded: ['order-1', 'order-2'],
    });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(published).toEqual([]);
    // The store saved the requests; the relay is told to send them now.
    expect(outbox.nudge).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutId: CHECKOUT, orders: ['order-1', 'order-2'] }),
      'Payment arrived for cancelled orders; refunds requested',
    );
  });

  it('sends the refund for an order cancelled while the customer paid, and the rest on', async () => {
    const orders = [receivedOrder('A001')];
    const { handle, published, outbox } = setup({
      outcome: 'paid',
      moved: orders,
      refunded: ['order-2'],
    });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(published).toHaveLength(1);
    expect(outbox.nudge).toHaveBeenCalledOnce();
  });

  it('does not nudge the outbox when nothing is refunded', async () => {
    const { handle, outbox } = setup({ outcome: 'paid', moved: [], refunded: [] });

    await handle(paymentSucceeded);
    expect(outbox.nudge).not.toHaveBeenCalled();
  });

  it('acknowledges and logs a payment for a checkout that does not exist', async () => {
    const { handle, log } = setup({ outcome: 'not-found' });

    expect(await handle(paymentSucceeded)).toBe(ConsumerStatus.ACK);
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it('drops a message that breaks the contract, without touching the database', async () => {
    const { handle, markCheckoutPaid } = setup({ outcome: 'paid', moved: [], refunded: [] });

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

describe('handlePaymentMessage: RefundSucceeded', () => {
  const refundSucceeded = {
    type: 'RefundSucceeded',
    eventId: '6f1c2a4e-0000-4000-8000-0000000000e2',
    occurredAt: '2026-12-10T04:00:01.000Z',
    refundId: 'refund-1',
    orderId: 'order-1',
    checkoutId: CHECKOUT,
    paymentId: 'payment-1',
    amountCents: 650,
    currency: 'SGD',
  };

  it('marks the order refunded, and nothing else', async () => {
    const { handle, markRefunded, markCheckoutPaid, published } = setup({
      outcome: 'paid',
      moved: [],
      refunded: [],
    });

    expect(await handle(refundSucceeded)).toBe(ConsumerStatus.ACK);
    expect(markRefunded).toHaveBeenCalledWith('order-1');
    expect(markCheckoutPaid).not.toHaveBeenCalled();
    expect(published).toEqual([]);
  });

  it('acknowledges a refund that was already recorded', async () => {
    const { handle, markRefunded } = setup({ outcome: 'paid', moved: [], refunded: [] });
    markRefunded.mockResolvedValueOnce(false);

    expect(await handle(refundSucceeded)).toBe(ConsumerStatus.ACK);
  });

  it('hands the message back to try again when the database fails', async () => {
    const { handle, markRefunded } = setup({ outcome: 'paid', moved: [], refunded: [] });
    markRefunded.mockRejectedValueOnce(new Error('database is restarting'));

    expect(await handle(refundSucceeded)).toBe(ConsumerStatus.REQUEUE);
  });
});
